import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHistoryQueries } from '../src/dsh-history.js'

const userEvent = (id, seq) => ({ event: {
  type: 'user/message', seq, data: {
    id, source: { principal: { kind: 'user-management', userId: 'alice' } },
  },
} })

function fixture(pages) {
  const calls = []
  const queries = createHistoryQueries(() => ({
    async events(request) {
      calls.push(request)
      assert.ok(calls.length <= pages.length, 'must stop without reading an unnecessary page')
      return pages[calls.length - 1]
    },
  }))
  return { queries, calls }
}

test('existence check reads one bounded page even when older messages exist', async () => {
  const { queries, calls } = fixture([{ records: [userEvent('recent', 10)], hasMore: true }])
  await queries.assertSessionExists('shared')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].maxMessages, 1)
})

test('targeted message lookup stops on the first matching page', async () => {
  const { queries, calls } = fixture([{ records: [userEvent('recent', 10)], hasMore: true }])
  const message = await queries.findMessage('shared', 'recent')
  assert.equal(message.authorId, 'alice')
  assert.equal(calls.length, 1)
})

test('batch lookup pages once per window and stops when all requested IDs are found', async () => {
  const { queries, calls } = fixture([
    { records: [userEvent('recent', 10)], hasMore: true },
    { records: [{ event: { type: 'assistant/message', seq: 4, data: { message: { id: 'older' } } } }], hasMore: true },
  ])
  const messages = await queries.findMessages('shared', ['recent', 'older'])
  assert.equal(messages.size, 2)
  assert.equal(messages.get('older').kind, 'assistant')
  assert.equal(calls[1].beforeSeq, 10)
})

test('missing messages return undefined when history is exhausted', async () => {
  const { queries } = fixture([{ records: [], hasMore: false }])
  assert.equal(await queries.findMessage('shared', 'absent'), undefined)
})

test('a repeated pagination cursor fails instead of looping', async () => {
  const page = { records: [userEvent('other', 10)], hasMore: true }
  const { queries } = fixture([page, page])
  await assert.rejects(() => queries.findMessage('shared', 'absent'), error => error.status === 503)
})
