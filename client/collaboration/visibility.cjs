/** Display adapter: one observer per actual Chat view, regardless of message count. */
function messageIdOf(node) {
  switch (node?.kind) {
    case 'user': return node.data.messageId
    case 'assistant-step': return node.data.finalNode?.messageId
    case 'turn-tail': return node.data.closing?.finalNode?.messageId
    default: return null
  }
}

function createVisibilityRegistry({ Observer, schedule }) {
  const views = new WeakMap()

  function createController(view) {
    const markedRows = new Set()
    let references = 0
    let nodes = null
    let hiddenIds = new Set()
    let hiddenKey = ''
    let queued = false
    let disposed = false

    function apply() {
      queued = false
      if (disposed) return
      for (const row of view.querySelectorAll('[data-chat-node-key]')) {
        const node = nodes?.get(row.getAttribute('data-chat-node-key'))
        const messageId = messageIdOf(node)
        if (!messageId || !hiddenIds.has(messageId)) {
          if (markedRows.delete(row)) row.removeAttribute('data-um-message-hidden')
          continue
        }
        row.setAttribute('data-um-message-hidden', node.kind === 'turn-tail' ? 'tail' : 'true')
        markedRows.add(row)
      }
    }

    function requestApply() {
      if (queued || disposed) return
      queued = true
      schedule(apply)
    }

    const observer = new Observer(requestApply)
    observer.observe(view, { childList: true, subtree: true })

    return {
      retain(nextNodes) {
        references++
        if (nodes !== nextNodes) {
          nodes = nextNodes
          requestApply()
        }
      },
      update(hidden) {
        const key = JSON.stringify(Object.keys(hidden).filter(id => hidden[id]).sort())
        if (hiddenKey === key) return
        hiddenKey = key
        hiddenIds = new Set(Object.keys(hidden).filter(id => hidden[id]))
        requestApply()
      },
      release() {
        references--
        if (references) return
        disposed = true
        observer.disconnect()
        markedRows.forEach(row => row.removeAttribute('data-um-message-hidden'))
        views.delete(view)
      },
    }
  }

  function attach(anchor, nodes, hidden) {
    const seat = anchor?.closest('[data-chat-node-key]')
    const view = seat?.closest('[data-slot="conversation.view"]')
    if (!view) return { update() {}, dispose() {} }
    let controller = views.get(view)
    if (!controller) {
      controller = createController(view)
      views.set(view, controller)
    }
    controller.retain(nodes)
    controller.update(hidden)
    return { update: hidden => controller.update(hidden), dispose: () => controller.release() }
  }

  return { attach }
}

module.exports = { createVisibilityRegistry, messageIdOf }
