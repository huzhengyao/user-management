import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHostEntryResolver } from '../src/host-entry.js'
import { createProxy } from '../src/proxy.js'

test('current host event resolves a token without a legacy connection method', () => {
  const web = {}
  const resolve = createHostEntryResolver({
    get: () => web,
    emit(receiver, event, origin, entries) {
      assert.equal(receiver, web)
      assert.equal(event, 'webserver/entry-url')
      entries.push({ url: `${origin}/?token=HOST_TOKEN` })
    },
  })
  assert.equal(resolve('http://127.0.0.1:3080'), 'http://127.0.0.1:3080/?token=HOST_TOKEN')
})

test('legacy builder still works and is resolved on each call', () => {
  let builder = null
  const resolve = createHostEntryResolver({}, () => builder)
  assert.equal(resolve('http://127.0.0.1:3080'), null)
  builder = origin => `${origin}/?token=OLD_HOST`
  assert.match(resolve('http://127.0.0.1:3080'), /OLD_HOST/)
})

test('unrelated, malformed and cross-origin entries are never used', () => {
  const resolve = createHostEntryResolver({
    get: () => ({}),
    emit(_web, _event, origin, entries) {
      entries.push(...[
        'bad-url', 'http://other.invalid/?token=secret',
        `${origin}/connect?token=api-only`, `${origin}/?token=a&token=b`,
        `${origin}/?token=`, `${origin}/`,
      ].map(url => ({ url })))
    },
  })
  assert.equal(resolve('http://127.0.0.1:3080'), null)
})

test('event URL establishes an upstream cookie for index and API without leaking it', async () => {
  let exchanges = 0
  const upstream = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local')
    if (url.pathname === '/' && url.searchParams.get('token') === 'CURRENT') {
      exchanges++
      res.writeHead(303, { 'set-cookie': ['dsh_cookie=private; HttpOnly; Path=/'], location: '/' })
      res.end()
      return
    }
    const allowed = req.headers.cookie === 'dsh_cookie=private'
    res.writeHead(allowed ? 200 : 401)
    res.end(allowed ? 'authenticated' : 'unauthorized')
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${upstream.address().port}`
  const resolver = createHostEntryResolver({
    get: () => ({}),
    emit(_web, _event, base, entries) { entries.push({ url: `${base}/?token=CURRENT` }) },
  })
  const proxy = createProxy(origin, resolver)
  const gateway = http.createServer((req, res) => { void proxy.handleRequest(req, res) })
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve))
  try {
    for (const path of ['/', '/api/test']) {
      await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: gateway.address().port, path }, res => {
          try {
            assert.equal(res.statusCode, 200)
            assert.equal(res.headers['set-cookie'], undefined)
          } catch (error) { res.resume(); reject(error); return }
          res.resume()
          res.on('end', resolve)
        }).on('error', reject)
      })
    }
    assert.equal(exchanges, 1)
  } finally {
    proxy.close()
    gateway.closeAllConnections()
    upstream.closeAllConnections()
    await Promise.all([new Promise(resolve => gateway.close(resolve)), new Promise(resolve => upstream.close(resolve))])
  }
})
