/** Wire collaboration state, UI components and the dsh Chat display adapter. */
const createState = require('./state.cjs')
const createPanels = require('./panel.cjs')
const createSettings = require('./settings.cjs')
const createComments = require('./comments.cjs')
const ensureStyles = require('./styles.cjs')
const { createVisibilityRegistry } = require('./visibility.cjs')

module.exports = function createCollaborationUI(React, portals, api) {
  const { createElement: h, useState, useEffect, useRef } = React
  const { useCollaborationState, save } = createState(React, api)
  const { Panel, Button } = createPanels(React, portals, ensureStyles)
  const { Settings } = createSettings({ React, Panel, Button, save })
  const { Comments } = createComments({ React, Panel, Button, save })
  // Lazily constructed: Node contract tests do not provide a browser DOM.
  let visibility = null

  function useMessageVisibility(anchor, nodes, hidden, sessionId) {
    const binding = useRef(null)
    const hiddenKey = JSON.stringify(Object.keys(hidden).sort())
    useEffect(() => {
      if (!visibility) {
        visibility = createVisibilityRegistry({ Observer: MutationObserver, schedule: queueMicrotask })
      }
      const current = visibility.attach(anchor.current, nodes, hidden)
      binding.current = current
      return () => current.dispose()
    }, [sessionId, nodes])
    useEffect(() => {
      binding.current?.update(hidden)
    }, [sessionId, nodes, hiddenKey])
  }

  function Header({ sessionId, blocks }) {
    const state = useCollaborationState(sessionId)
    const [open, setOpen] = useState(false)
    const collaborationState = state.value
    useEffect(ensureStyles, [])
    useEffect(() => {
      if (!blocks || (collaborationState?.canParticipate && !state.error)) return
      const blockStore = blocks.storeFor(sessionId)
      if (blockStore.getSnapshot() !== undefined) return
      const block = { reason: state.error
        ? '无法确认参与权限，请刷新后重试'
        : !collaborationState ? '正在确认会话参与权限…' : '当前会话只读，请联系所有者加入' }
      blocks.set(sessionId, block)
      return () => {
        if (blockStore.getSnapshot() === block) blocks.set(sessionId, undefined)
      }
    }, [sessionId, collaborationState?.canParticipate, state.error, blocks])

    const label = !collaborationState ? '协作设置'
      : `${collaborationState.mode === 'public' ? '🌐 Public' : '🔒 Private'} · 公告/成员`
    return h('span', { className: 'um-collab-row' },
      h(Button, { onClick: () => setOpen(true) }, label),
      collaborationState?.announcement && h('button', {
        type: 'button', className: 'um-collab-announcement',
        title: collaborationState.announcement,
        'aria-label': '查看会话公告',
        onClick: () => setOpen(true),
      },
      h('span', { className: 'um-collab-announcement-label' }, '会话公告'),
      h('span', { className: 'um-collab-announcement-summary' }, collaborationState.announcement),
      h('span', { 'aria-hidden': true, className: 'um-collab-announcement-arrow' }, '›')),
      collaborationState && !collaborationState.canParticipate
        && h('span', { className: 'um-collab-muted' }, '只读 · 请联系所有者加入'),
      open && (collaborationState
        ? h(Settings, { key: sessionId, sessionId, collaborationState, close: () => setOpen(false) })
        : h(Panel, { title: '会话协作', close: () => setOpen(false) },
          h('p', { role: 'alert' }, state.error || '加载中…'))),
    )
  }

  function originalAuthor(chat, messageId) {
    for (const key of chat.order) {
      const node = chat.nodes.get(key)
      if (node?.kind !== 'user' || node.data.messageId !== messageId) continue
      const principal = node.data.source?.principal
      return principal?.kind === 'user-management' ? principal.userId : null
    }
    return null
  }

  function MessageActions({ sessionId, messageId, useChat, inputActions, kind }) {
    const { value: collaborationState } = useCollaborationState(sessionId)
    const [open, setOpen] = useState(false)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const anchor = useRef(null)
    const chat = useChat(snapshot => ({ nodes: snapshot.nodes, order: snapshot.order }))
    useEffect(ensureStyles, [])
    useMessageVisibility(anchor, chat.nodes, collaborationState?.hidden || {}, sessionId)

    async function hideMessage() {
      const confirmed = window.confirm(
        '删除这条消息的界面展示？所有成员的对话界面会隐藏它，模型上下文保持不变。',
      )
      if (!confirmed) return
      setBusy(true)
      setError('')
      try {
        await save(sessionId, '/hide/' + encodeURIComponent(messageId))
      } catch (error) {
        setError(error.message)
      } finally {
        setBusy(false)
      }
    }

    // Keep this anchor mounted while metadata loads so the view binding has a stable lifetime.
    const hidden = !!collaborationState?.hidden[messageId]
    const commentCount = collaborationState?.comments.filter(comment => comment.messageId === messageId).length
    return h('span', { ref: anchor, className: 'um-collab-row' },
      collaborationState && !hidden && kind === 'user'
        && h(Button, { onClick: () => setOpen(true) }, `评论 ${commentCount}`),
      collaborationState && !hidden && collaborationState.viewer.role === 'admin'
        && h(Button, { onClick: hideMessage, disabled: busy }, busy ? '删除中…' : '删除'),
      error && h('span', { className: 'um-collab-error', role: 'alert' }, error),
      open && !hidden && h(Comments, {
        sessionId, messageId, collaborationState, inputActions,
        authorId: originalAuthor(chat, messageId), close: () => setOpen(false),
      }),
    )
  }

  function register(ctx) {
    ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () =>
      ctx.slots.register({
        name: 'conversation.session.header.actions', id: 'um-collaboration', order: 90,
        inject: () => ({ blocks: typeof ctx.get === 'function' ? ctx.get('conversation')?.blocks : null }),
      }, Header)))
    for (const kind of ['user', 'assistant']) {
      ctx.effect(() => ctx.slots.inject(`conversation.chat.${kind}-actions`, () =>
        ctx.slots.register({
          name: `conversation.chat.${kind}-actions`, id: 'um-collaboration', order: 90,
        }, props => h(MessageActions, { ...props, kind }))))
    }
  }

  return { register }
}
