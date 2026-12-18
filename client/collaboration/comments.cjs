/** Human suggestions stay outside Agent context until the author sends the native draft. */
module.exports = function createCommentComponents({ React, Panel, Button, save }) {
  const { createElement: h, useState } = React
  const statusLabels = {
    pending: '待处理',
    draft: '已选择引用 · 请在输入框确认发送',
    rejected: '不采纳',
    sent: '建议原文已随消息发送给 Agent',
  }

  function CommentItem({ comment, canDecide, busy, onDecide }) {
    return h('article', { className: 'um-collab-comment' },
      h('div', { className: 'um-collab-muted' },
        comment.username, ' · ', new Date(comment.time).toLocaleString()),
      h('p', null, comment.content),
      canDecide && h('div', { className: 'um-collab-row' },
        h(Button, { onClick: () => onDecide(comment, 'draft'), disabled: busy }, '采纳到草稿'),
        h(Button, { onClick: () => onDecide(comment, 'rejected'), disabled: busy }, '不采纳'),
      ),
      h('footer', null, statusLabels[comment.status]),
    )
  }

  function Comments({ sessionId, messageId, collaborationState, authorId, inputActions, close }) {
    const [content, setContent] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const comments = collaborationState.comments.filter(comment => comment.messageId === messageId)
    const canParticipate = collaborationState.canParticipate
    const canDecide = authorId === collaborationState.viewer.id && canParticipate

    async function perform(operation) {
      setBusy(true)
      setError('')
      try {
        await operation()
      } catch (error) {
        setError(error.message)
      } finally {
        setBusy(false)
      }
    }

    async function decideComment(comment, status) {
      await save(sessionId, '/decisions/' + encodeURIComponent(comment.id), { status })
      if (status !== 'draft') return
      const quote = `来自 ${comment.username} 的建议：\n${comment.content}`
      if (!inputActions?.insertQuote(quote)) {
        throw new Error('当前输入框无法编辑。建议仍保留，请稍后重新加入草稿。')
      }
    }

    async function postComment() {
      await save(sessionId, '/comments/' + encodeURIComponent(messageId), { content })
      setContent('')
    }

    return h(Panel, { title: '消息评论', close },
      h('p', { className: 'um-collab-muted' },
        '评论不会发送给 Agent。原消息发送人可将建议加入草稿，编辑并明确发送后才进入对话。'),
      comments.map(comment => h(CommentItem, {
        key: comment.id, comment, canDecide, busy,
        onDecide: (comment, status) => perform(() => decideComment(comment, status)),
      })),
      !comments.length && h('p', null, '暂无评论'),
      h('h3', null, '发表评论'),
      h('textarea', {
        'aria-label': '评论内容', value: content, maxLength: 4000,
        disabled: !canParticipate || busy,
        onChange: event => setContent(event.target.value),
      }),
      h(Button, {
        onClick: () => perform(postComment),
        disabled: busy || !canParticipate || !content.trim(),
      }, '发表评论'),
      !canParticipate && h('p', null, '当前会话只读，请联系所有者加入。'),
      error && h('p', { className: 'um-collab-error', role: 'alert' }, error),
    )
  }

  return { Comments, CommentItem }
}
