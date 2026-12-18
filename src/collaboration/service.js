/** Collaboration rules. Dependencies are explicit: metadata store, message queries, users. */
import { randomUUID } from 'node:crypto'
import { normalizeText, rejectOperation, requireId } from './model.js'

function canParticipate(document, user) {
  return document.mode === 'public'
    || document.owner?.id === user.id
    || document.members.includes(user.id)
}

function assertOwner(document, user) {
  if (document.owner?.id !== user.id) rejectOperation(403, '仅会话所有者可以操作')
}

function assertVersion(document, expectedVersion) {
  if (expectedVersion !== document.version) {
    rejectOperation(409, '内容已更新，请刷新后重试')
  }
}

function recordAudit(document, user, action, target) {
  document.audit.push({
    id: randomUUID(),
    userId: user.id,
    username: user.username,
    action,
    target,
    time: Date.now(),
  })
}

export function createCollaborationService({ store, history, listUsers }) {
  async function requireMessage(sessionId, messageId) {
    const message = await history.findMessage(requireId(sessionId), requireId(messageId))
    if (!message || !['user', 'assistant'].includes(message.kind)) {
      rejectOperation(404, '消息不存在或不是可操作的用户消息、Agent 回复')
    }
    return message
  }

  async function getView(sessionId, user) {
    // A metadata read checks existence in one bounded page; it never walks the log.
    await history.assertSessionExists(requireId(sessionId))
    const document = await store.read(sessionId)
    return {
      ...document,
      audit: user.role === 'admin' ? document.audit : [],
      viewer: { id: user.id, username: user.username, role: user.role },
      canParticipate: canParticipate(document, user),
      users: listUsers().map(({ id, username, disabled }) => ({ id, username, disabled })),
    }
  }

  async function recordSessionCreator(sessionId, user) {
    return store.update(sessionId, document => {
      if (document.owner) return
      document.owner = { id: user.id, username: user.username }
      recordAudit(document, user, 'created', sessionId)
    })
  }

  async function assertCanParticipate(sessionId, user) {
    const document = await store.read(sessionId)
    if (!canParticipate(document, user)) {
      rejectOperation(403, '当前会话仅允许所有者及指定成员参与')
    }
  }

  function updateParticipation(document, user, changes) {
    const assignsLegacyOwner = !document.owner && user.role === 'admin' && changes.ownerId
    if (assignsLegacyOwner) {
      const owner = listUsers().find(candidate => candidate.id === changes.ownerId && !candidate.disabled)
      if (!owner) rejectOperation(400, '所有者不存在或已禁用')
      document.owner = { id: owner.id, username: owner.username }
    } else {
      assertOwner(document, user)
    }
    if ('mode' in changes) {
      if (!['public', 'private'].includes(changes.mode)) rejectOperation(400, '参与方式无效')
      document.mode = changes.mode
    }
    if ('members' in changes) {
      if (!Array.isArray(changes.members) || changes.members.length > 500) {
        rejectOperation(400, '成员列表无效')
      }
      const activeIds = new Set(listUsers().filter(candidate => !candidate.disabled).map(candidate => candidate.id))
      if (changes.members.some(memberId => !activeIds.has(memberId))) {
        rejectOperation(400, '参与成员不存在或已禁用')
      }
      document.members = [...new Set(changes.members)]
    }
    if (changes.ownerId && document.owner.id !== changes.ownerId) {
      rejectOperation(400, '暂不支持所有权转让')
    }
  }

  function updateAnnouncement(document, user, content) {
    // As before, a combined settings request uses the resulting participation mode.
    if (document.mode === 'private') assertOwner(document, user)
    const normalized = normalizeText(content, 10000)
    document.announcements.push({
      content: normalized,
      userId: user.id,
      username: user.username,
      time: Date.now(),
    })
    document.announcement = normalized
  }

  async function updateSettings(sessionId, user, changes) {
    await history.assertSessionExists(requireId(sessionId))
    return store.update(sessionId, document => {
      assertVersion(document, changes.version)
      if (['mode', 'members', 'ownerId'].some(key => key in changes)) {
        updateParticipation(document, user, changes)
      }
      if ('announcement' in changes) updateAnnouncement(document, user, changes.announcement)
      recordAudit(document, user, 'settings', sessionId)
    })
  }

  async function addComment(sessionId, messageId, user, content) {
    const message = await requireMessage(sessionId, messageId)
    if (message.kind !== 'user') rejectOperation(400, '仅用户消息支持评论')
    return store.update(sessionId, document => {
      if (!canParticipate(document, user)) rejectOperation(403, '没有参与权限')
      if (document.hidden[messageId]) rejectOperation(409, '消息已删除，不能继续评论')
      const normalized = normalizeText(content, 4000)
      if (!normalized) rejectOperation(400, '评论不能为空')
      if (document.comments.length >= 10000) rejectOperation(409, '评论数量已达上限')
      document.comments.push({
        id: randomUUID(), messageId,
        userId: user.id, username: user.username,
        content: normalized, time: Date.now(), status: 'pending',
      })
      recordAudit(document, user, 'comment', messageId)
    })
  }

  async function decideComment(sessionId, commentId, user, status) {
    const document = await store.read(sessionId)
    const comment = document.comments.find(candidate => candidate.id === commentId)
    if (!comment) rejectOperation(404, '评论不存在')
    const original = await requireMessage(sessionId, comment.messageId)
    if (original.authorId !== user.id) rejectOperation(403, '仅原消息发送人可以处理建议')
    return store.update(sessionId, current => {
      if (!canParticipate(current, user)) rejectOperation(403, '没有参与权限')
      const entry = current.comments.find(candidate => candidate.id === commentId)
      if (current.hidden[entry.messageId]) rejectOperation(409, '消息已删除')
      if (!['draft', 'rejected'].includes(status)) rejectOperation(400, '评论状态无效')
      entry.status = status
      entry.decidedAt = Date.now()
      recordAudit(current, user, `comment-${status}`, commentId)
    })
  }

  async function markQuotedCommentsSent(sessionId, user, content) {
    const prompt = content.filter(part => part.type === 'text')
      .map(part => part.text).join('\n').replace(/^> ?/gm, '')
    const document = await store.read(sessionId)
    const matching = document.comments.filter(comment => comment.status === 'draft'
      && prompt.includes(`来自 ${comment.username} 的建议：\n${comment.content}`))
    if (!matching.length) return
    // One backward search for the requested IDs, stopping as soon as all are found.
    const originals = await history.findMessages(sessionId, matching.map(comment => comment.messageId))
    const ownedCommentIds = new Set(matching
      .filter(comment => originals.get(comment.messageId)?.authorId === user.id)
      .map(comment => comment.id))
    await store.update(sessionId, current => {
      for (const comment of current.comments) {
        if (comment.status !== 'draft' || !ownedCommentIds.has(comment.id)) continue
        comment.status = 'sent'
        comment.sentAt = Date.now()
        recordAudit(current, user, 'comment-sent', comment.id)
      }
    })
  }

  async function hideMessage(sessionId, messageId, user) {
    if (user.role !== 'admin') rejectOperation(403, '仅管理员可以删除消息')
    const message = await requireMessage(sessionId, messageId)
    return store.update(sessionId, document => {
      if (document.hidden[messageId]) return
      document.hidden[messageId] = {
        kind: message.kind, userId: user.id, username: user.username, time: Date.now(),
      }
      recordAudit(document, user, 'hide-message', messageId)
    })
  }

  return {
    getView, recordSessionCreator, assertCanParticipate, updateSettings,
    addComment, decideComment, markQuotedCommentsSent, hideMessage,
  }
}
