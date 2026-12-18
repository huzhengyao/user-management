/** One polling subscription per session, shared by the header and message controls. */
module.exports = function createCollaborationState(React, api) {
  const { useState, useEffect } = React
  const sessions = new Map()
  const endpoint = sessionId => '/collaboration/' + encodeURIComponent(sessionId)

  function getSession(sessionId) {
    if (!sessions.has(sessionId)) {
      sessions.set(sessionId, {
        value: null,
        error: '',
        listeners: new Set(),
        timer: null,
        loading: false,
      })
    }
    return sessions.get(sessionId)
  }

  function publish(state, value) {
    // A slower poll must never replace a newer successful edit.
    if (!state.value || value.version >= state.value.version) state.value = value
    state.error = ''
    state.listeners.forEach(notify => notify())
  }

  async function refresh(sessionId) {
    const state = getSession(sessionId)
    if (state.loading) return
    state.loading = true
    try {
      publish(state, await api(endpoint(sessionId)))
    } catch (error) {
      state.error = error.message
      state.listeners.forEach(notify => notify())
    } finally {
      state.loading = false
    }
  }

  function useCollaborationState(sessionId) {
    const [, rerender] = useState(0)
    useEffect(() => {
      if (!sessionId) return
      const state = getSession(sessionId)
      const notify = () => rerender(revision => revision + 1)
      state.listeners.add(notify)
      if (!state.timer) {
        refresh(sessionId)
        state.timer = setInterval(() => refresh(sessionId), 5000)
      }
      return () => {
        state.listeners.delete(notify)
        if (state.listeners.size) return
        clearInterval(state.timer)
        sessions.delete(sessionId)
      }
    }, [sessionId])
    return sessionId ? getSession(sessionId) : { value: null, error: '' }
  }

  async function save(sessionId, path, body = {}) {
    const value = await api(endpoint(sessionId) + path, { method: 'POST', body })
    publish(getSession(sessionId), value)
    return value
  }

  return { useCollaborationState, save }
}
