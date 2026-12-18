import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createSessionWriteHandler, sessionWritePolicy, createSessionCreationTracker } from '../src/session-gateway.js'

function envelope(id, extra = {}) {
  return {
    type: 'client-request', rpcId: id, method: 'session/prompt',
    payload: { args: { request: { sessionId: 'shared-session', requestId: id, mode: 'queue', content: [{ type: 'text', text: 'hello' }], ...extra } } },
  }
}

async function withServer(host, action) {
  const handler = createSessionWriteHandler(host)
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1)
    const session = name === 'anonymous' ? null : { user: { id: `u-${name}`, username: name } }
    req.url = '/api/session/prompt'
    void handler(req, res, session)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const post = (name, body, origin = `https://127.0.0.1:${port}`) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/${name}`, method: 'POST', headers: { origin } }, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
  try { await action(post) } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}

function mockHost(invoke) {
  let disposed = 0
  const host = {
    inject(_names, callback) { callback(this) },
    effect() {},
    remoteAccess: { registerPolicy(kind, policy) { assert.equal(kind, 'user-management'); assert.ok(policy.bindings) } },
    connection: { createPeer({ principal }) { return { principal, async dispose() { disposed++ } } } },
    typertGateway: { invoke },
  }
  return { host, disposed: () => disposed }
}

test('concurrent senders on one session get distinct server-owned durable principals', async () => {
  const persisted = []
  const fixture = mockHost(async request => {
    await new Promise(resolve => setTimeout(resolve, request.peer.principal.username === 'alice' ? 10 : 1))
    // Mirrors SessionController.prompt/principalOf; round-trip as durable JSON.
    persisted.push(JSON.parse(JSON.stringify({ kind: 'user', rpcId: request.args.request.requestId, principal: request.peer.principal })))
    return { accepted: true }
  })
  await withServer(fixture.host, async post => {
    const replies = await Promise.all([
      post('alice', envelope('m1', { principal: { userId: 'u-bob' } })),
      post('bob', envelope('m2')),
    ])
    assert.ok(replies.every(reply => reply.status === 200 && reply.body.result.ok))
    assert.equal(persisted.find(row => row.rpcId === 'm1').principal.userId, 'u-alice')
    assert.equal(persisted.find(row => row.rpcId === 'm2').principal.userId, 'u-bob')
    assert.equal(fixture.disposed(), 2)
  })
})

test('anonymous, cross-origin, and malformed requests never invoke the Host', async () => {
  let calls = 0
  const fixture = mockHost(async () => { calls++ })
  await withServer(fixture.host, async post => {
    assert.equal((await post('anonymous', envelope('m1'))).status, 401)
    assert.equal((await post('alice', envelope('m2'), 'https://other.invalid')).status, 403)
    assert.equal((await post('alice', { method: 'session/delete' })).status, 400)
    assert.equal(calls, 0)
  })
})

test('missing Host services fail closed instead of silently sending unattributed messages', async () => {
  await withServer({}, async post => { assert.equal((await post('alice', envelope('m1'))).status, 503) })
})

test('upstream failure preserves RPC correlation, hides diagnostics and disposes the Peer', async () => {
  const fixture = mockHost(async () => { throw new Error('private upstream secret') })
  await withServer(fixture.host, async post => {
    const response = await post('alice', envelope('failed'))
    assert.equal(response.body.rpcId, 'failed')
    assert.equal(response.body.result.ok, false)
    assert.ok(!JSON.stringify(response.body).includes('secret'))
    assert.equal(fixture.disposed(), 1)
  })
})

test('temporary write policy permits exactly the requested action for its selected session', () => {
  const policy = sessionWritePolicy()
  assert.deepEqual(policy.bindings({ kind: 'owner' }), [])
  const bindings = policy.bindings({ kind: 'user-management', sessionId: 's1' })
  assert.deepEqual(bindings.map(row => row.role.actions), [['session/prompt'], ['session/prompt']])
  assert.deepEqual(bindings.map(row => row.resource), [{ kind: 'global' }, { kind: 'session', id: 's1' }])
  assert.deepEqual(policy.bindings({ kind: 'user-management', sessionId: 's1', action: 'cancel' }).map(row => row.role.actions), [['session/cancel'], ['session/cancel']])
  assert.deepEqual(policy.bindings({ kind: 'user-management', sessionId: 's1', action: 'unknown' }), [])
})

test('concurrent creation events keep their initiating user; reused sessions do not acquire a new owner', async () => {
  let onCreated
  const owners = new Map()
  const runAsUser = createSessionCreationTracker({ on(_name, listener) { onCreated = listener } },
    async (sessionId, user) => owners.set(sessionId, user.id))
  await Promise.all(['alice', 'bob'].map(id => runAsUser({ id }, async () => {
    await new Promise(resolve => setImmediate(resolve))
    onCreated({ id: id + '-session' })
  })))
  await runAsUser({ id: 'carol' }, async () => 'reused-session')
  assert.equal(owners.get('alice-session'), 'alice')
  assert.equal(owners.get('bob-session'), 'bob')
  assert.equal(owners.size, 2)
})
