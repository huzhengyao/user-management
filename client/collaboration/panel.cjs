/** Reusable right-hand dialog and controls; no collaboration business rules. */
module.exports = function createPanelComponents(React, portals, ensureStyles) {
  const { createElement: h, useEffect, useRef } = React

  function Button({ children, onClick, disabled = false, autoFocus = false }) {
    return h('button', {
      className: 'um-collab-button', type: 'button', onClick, disabled, autoFocus,
    }, children)
  }

  function Panel({ title, close, children }) {
    const panelRef = useRef(null)
    useEffect(() => {
      ensureStyles()
      const previousFocus = document.activeElement
      function handleKey(event) {
        if (event.key === 'Escape') close()
        if (event.key !== 'Tab') return
        const controls = panelRef.current.querySelectorAll(
          'button:not(:disabled),textarea:not(:disabled),select:not(:disabled),input:not(:disabled)',
        )
        const first = controls[0]
        const last = controls[controls.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
      document.addEventListener('keydown', handleKey)
      return () => {
        document.removeEventListener('keydown', handleKey)
        previousFocus?.focus?.()
      }
    }, [])

    const content = h('div', {
      className: 'um-collab-backdrop',
      onClick: event => {
        if (event.target === event.currentTarget) close()
      },
    }, h('section', {
      ref: panelRef, className: 'um-collab-panel',
      role: 'dialog', 'aria-modal': true, 'aria-label': title,
    },
    h('div', { className: 'um-collab-row', style: { justifyContent: 'space-between' } },
      h('h2', null, title),
      h(Button, { onClick: close, autoFocus: true }, '关闭'),
    ),
    children))
    return portals?.createPortal ? portals.createPortal(content, document.body) : content
  }

  return { Panel, Button }
}
