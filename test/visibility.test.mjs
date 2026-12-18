import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createVisibilityRegistry } = require('../client/collaboration/visibility.cjs')

test('many message controls share one observer and one scheduled view scan', () => {
  const observers = [], scheduled = []
  let scans = 0
  class Observer {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this) }
    observe() {}
    disconnect() { this.disconnected = true }
  }
  const attributes = new Map([['data-chat-node-key', 'user-row']])
  const row = {
    getAttribute: name => attributes.get(name),
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  }
  const view = { querySelectorAll() { scans++; return [row] } }
  const anchor = { closest: () => ({ closest: () => view }) }
  const nodes = new Map([['user-row', { kind: 'user', data: { messageId: 'message-1' } }]])
  const registry = createVisibilityRegistry({ Observer, schedule: callback => scheduled.push(callback) })
  const bindings = Array.from({ length: 50 }, () => registry.attach(anchor, nodes, { 'message-1': {} }))
  assert.equal(observers.length, 1)
  assert.equal(scheduled.length, 1)
  scheduled.shift()()
  assert.equal(scans, 1)
  assert.equal(attributes.get('data-um-message-hidden'), 'true')

  // A metadata poll returns fresh objects with the same hidden IDs: no DOM scan is needed.
  bindings.forEach(binding => binding.update({ 'message-1': { time: Date.now() } }))
  assert.equal(scheduled.length, 0)
  observers[0].callback()
  observers[0].callback()
  assert.equal(scheduled.length, 1)
  scheduled.shift()()
  assert.equal(scans, 2)

  bindings.slice(0, -1).forEach(binding => binding.dispose())
  assert.equal(observers[0].disconnected, false)
  bindings.at(-1).dispose()
  assert.equal(observers[0].disconnected, true)
  assert.equal(attributes.has('data-um-message-hidden'), false)
})

test('recycled rows lose hidden marks when they point at a visible message', () => {
  const scheduled = [], attributes = new Map([['data-chat-node-key', 'row']])
  let notify
  class Observer { constructor(callback) { notify = callback } observe() {} disconnect() {} }
  const row = {
    getAttribute: name => attributes.get(name),
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  }
  const view = { querySelectorAll: () => [row] }
  const nodes = new Map([['row', { kind: 'assistant-step', data: { finalNode: { messageId: 'hidden' } } }]])
  const registry = createVisibilityRegistry({ Observer, schedule: callback => scheduled.push(callback) })
  const binding = registry.attach({ closest: () => ({ closest: () => view }) }, nodes, { hidden: {} })
  scheduled.shift()()
  assert.equal(attributes.get('data-um-message-hidden'), 'true')
  nodes.set('row', { kind: 'user', data: { messageId: 'visible' } })
  notify()
  scheduled.shift()()
  assert.equal(attributes.has('data-um-message-hidden'), false)
  binding.dispose()
})
