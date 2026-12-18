import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { createCollaborationStore } from '../src/collaboration/store.js'
import { createCollaborationService } from '../src/collaboration/service.js'
import { handleCollaboration } from '../src/collaboration/http.js'

const alice = { id: 'alice', username: 'Alice', role: 'admin' }
const bob = { id: 'bob', username: 'Bob', role: 'user' }
const carol = { id: 'carol', username: 'Carol', role: 'user' }
async function fixture(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'um-collaboration-'))
  const messages = [{ id: 'u1', kind: 'user', authorId: alice.id }, { id: 'a1', kind: 'assistant' }]
  const history = {
    async assertSessionExists(sessionId) { assert.equal(sessionId, 'shared') },
    async findMessage(sessionId, messageId) {
      assert.equal(sessionId, 'shared')
      return structuredClone(messages.find(item => item.id === messageId))
    },
    async findMessages(sessionId, messageIds) {
      assert.equal(sessionId, 'shared')
      return new Map(messages.filter(item => messageIds.includes(item.id)).map(item => [item.id, structuredClone(item)]))
    },
  }
  const createService = () => createCollaborationService({
    store: createCollaborationStore(dir), history, listUsers: () => [alice, bob, carol],
  })
  try { await run(createService(), createService, messages) }
  finally { await fs.rm(dir, { recursive: true, force: true }) }
}
const forbidden = operation => assert.rejects(operation, error => error.status === 403)

test('Public is default; ownership is server-established and cannot be claimed by readers', () => fixture(async store => {
  assert.equal((await store.getView('shared', bob)).mode, 'public')
  await forbidden(() => store.updateSettings('shared', bob, { version: 0, ownerId: bob.id }))
  await store.recordSessionCreator('shared', alice)
  await store.recordSessionCreator('shared', bob)
  assert.equal((await store.getView('shared', bob)).owner.id, alice.id)
}))

test('Private keeps all readers but restricts participation; only owner manages members and announcement', () => fixture(async store => {
  await store.recordSessionCreator('shared', alice)
  await store.updateSettings('shared', alice, { version: 1, mode: 'private', members: [bob.id], announcement: 'Team notice' })
  assert.equal((await store.getView('shared', carol)).announcement, 'Team notice')
  assert.equal((await store.getView('shared', carol)).canParticipate, false)
  await store.assertCanParticipate('shared', bob)
  await forbidden(() => store.assertCanParticipate('shared', carol))
  await forbidden(() => store.addComment('shared', 'u1', carol, 'intrusion'))
  await forbidden(() => store.updateSettings('shared', bob, { version: 2, announcement: 'overwrite' }))
  await store.updateSettings('shared', alice, { version: 2, members: [] })
  await forbidden(() => store.assertCanParticipate('shared', bob))
}))

test('Public announcement uses version checks; concurrent saves cannot silently overwrite', () => fixture(async store => {
  await store.recordSessionCreator('shared', alice)
  const results = await Promise.allSettled([bob, carol].map(user => store.updateSettings('shared', user, { version: 1, announcement: user.username })))
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409)
  assert.equal((await store.getView('shared', alice)).announcements.length, 1)
}))

test('comments are separate from runtime messages; only original sender can decide', () => fixture(async (store, reload, messages) => {
  await store.recordSessionCreator('shared', alice)
  await store.addComment('shared', 'u1', bob, '建议核对口径')
  const comment = (await store.getView('shared', alice)).comments[0]
  assert.equal(comment.userId, bob.id)
  await forbidden(() => store.decideComment('shared', comment.id, bob, 'draft'))
  await store.decideComment('shared', comment.id, alice, 'draft')
  assert.equal((await reload().getView('shared', alice)).comments[0].status, 'draft')
  await store.markQuotedCommentsSent('shared', bob, [{ type: 'text', text: '来自 Bob 的建议：\n建议核对口径' }])
  assert.equal((await store.getView('shared', alice)).comments[0].status, 'draft')
  await store.markQuotedCommentsSent('shared', alice, [{ type: 'text', text: '> 来自 Bob 的建议：\n> 建议核对口径' }])
  assert.equal((await store.getView('shared', alice)).comments[0].status, 'sent')
  assert.equal(messages.length, 2)
  await assert.rejects(() => store.addComment('shared', 'a1', bob, 'x'), error => error.status === 400)
}))

test('only administrators hide individual user or assistant messages; runtime remains unchanged', () => fixture(async (store, reload, messages) => {
  await store.recordSessionCreator('shared', bob)
  await forbidden(() => store.hideMessage('shared', 'u1', bob))
  await forbidden(() => store.hideMessage('shared', 'a1', carol))
  await assert.rejects(() => store.hideMessage('shared', 'invented', alice), error => error.status === 404)
  await Promise.all(['u1', 'a1'].map(mid => store.hideMessage('shared', mid, alice)))
  const view = await reload().getView('shared', bob)
  assert.deepEqual(Object.keys(view.hidden).sort(), ['a1', 'u1'])
  assert.equal(view.hidden.a1.kind, 'assistant')
  assert.equal(view.audit.length, 0)
  assert.deepEqual(messages.map(item => item.id), ['u1', 'a1'])
  await assert.rejects(() => store.addComment('shared', 'u1', bob, 'after hide'), error => error.status === 409)
}))

test('invalid identifiers cannot escape the metadata directory', () => fixture(async store => {
  await assert.rejects(() => store.getView('', alice), error => error.status === 400)
}))

test('HTTP API rejects anonymous, cross-origin and malformed writes, preserving Chinese chunk boundaries', () => fixture(async store => {
  await store.recordSessionCreator('shared', alice)
  const server = http.createServer((req, res) => handleCollaboration(req, res, req.headers['x-anonymous'] ? null : { user: bob }, store))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const post = (body, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, path: '/user-management/api/collaboration/shared/comments/u1', method: 'POST', headers: { origin: `https://127.0.0.1:${port}`, ...headers } }, response => {
      let raw = ''
      response.on('data', chunk => { raw += chunk })
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(raw) }))
    })
    request.on('error', reject)
    const data = Buffer.from(body)
    for (let offset = 0; offset < data.length; offset += 2) request.write(data.subarray(offset, offset + 2))
    request.end()
  })
  try {
    assert.equal((await post('{}', { 'x-anonymous': '1' })).status, 401)
    assert.equal((await post('{}', { origin: 'https://other.example' })).status, 403)
    assert.equal((await post('{')).status, 400)
    const result = await post(JSON.stringify({ content: '核对指标口径', userId: alice.id }))
    assert.equal(result.status, 200)
    assert.equal(result.body.comments[0].content, '核对指标口径')
    assert.equal(result.body.comments[0].userId, bob.id)
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}))
