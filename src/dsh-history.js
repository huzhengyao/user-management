/** Cold-safe dsh queries. Callers choose existence checks or targeted message searches. */
import { rejectOperation, requireId } from './collaboration/model.js'

function messageFromEvent(event) {
  if (event?.type === 'user/message') {
    const principal = event.data.source?.principal
    return {
      id: event.data.id,
      kind: 'user',
      authorId: principal?.kind === 'user-management' ? principal.userId : null,
    }
  }
  if (event?.type === 'assistant/message') {
    return { id: event.data.message.id, kind: 'assistant' }
  }
  return null
}

/** Exposed separately so pagination cost and early termination can be tested without a host. */
export function createHistoryQueries(resolveController) {
  function controller() {
    const current = resolveController()
    if (!current) rejectOperation(503, '会话历史服务尚未就绪')
    return current
  }

  async function readPage(sessionId, maxMessages, signal, beforeSeq) {
    return controller().events({
      address: { kind: 'session', sessionId: requireId(sessionId) },
      maxMessages,
      ...(beforeSeq === undefined ? {} : { beforeSeq }),
    }, signal)
  }

  async function assertSessionExists(sessionId) {
    await readPage(sessionId, 1, AbortSignal.timeout(15000))
  }

  async function findMessages(sessionId, messageIds) {
    const pendingIds = new Set(messageIds.map(requireId))
    const found = new Map()
    const seenCursors = new Set()
    const signal = AbortSignal.timeout(15000)
    let beforeSeq
    for (let pageNumber = 0; pendingIds.size && pageNumber < 1000; pageNumber++) {
      const page = await readPage(sessionId, 100, signal, beforeSeq)
      const records = page.records || []
      for (const { event } of records) {
        const message = messageFromEvent(event)
        if (!message || !pendingIds.has(message.id)) continue
        found.set(message.id, message)
        pendingIds.delete(message.id)
      }
      if (!pendingIds.size || !page.hasMore) return found
      const nextCursor = Math.min(...records.map(record => record.event.seq))
      if (!Number.isFinite(nextCursor) || seenCursors.has(nextCursor)) {
        rejectOperation(503, '会话历史分页无进展')
      }
      seenCursors.add(nextCursor)
      beforeSeq = nextCursor
    }
    if (pendingIds.size) rejectOperation(413, '会话历史过长，请联系管理员')
    return found
  }

  async function findMessage(sessionId, messageId) {
    return (await findMessages(sessionId, [messageId])).get(messageId)
  }

  return { assertSessionExists, findMessage, findMessages }
}

export function createDshHistory(ctx) {
  let activeController = null
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessionController'], scope => {
      const current = scope.sessionController
      activeController = current
      scope.effect(() => () => {
        if (activeController === current) activeController = null
      })
    })
  }
  return createHistoryQueries(() => activeController)
}
