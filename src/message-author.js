/** Attribute shared-session prompts through the public dsh Gateway/Principal contract. */
export const AUTHOR_KIND = 'user-management'
export const PROMPT_PATH = '/api/session/prompt'

// A temporary Peer may submit exactly one Session's prompt. Browsing and other
// existing Host capabilities keep their original path; this adds no global grant.
export function authorPolicy() {
  return {
    bindings(principal) {
      if (principal?.kind !== AUTHOR_KIND || typeof principal.sessionId !== 'string') return []
      return ['global', 'session'].map(kind => ({
        role: { name: 'shared-session-prompt', resource: kind, actions: ['session/prompt'] },
        resource: kind === 'global' ? { kind } : { kind, id: principal.sessionId },
      }))
    },
  }
}

function reply(res, status, body) {
  if (res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readEnvelope(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw new Error('prompt-too-large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Installs only public services; until ready, the gateway refuses unattributed sends. */
export function createMessageAuthor(ctx) {
  let host = null
  if (typeof ctx.inject === 'function') ctx.inject(['connection', 'typertGateway', 'remoteAccess'], scope => {
    scope.remoteAccess.registerPolicy(AUTHOR_KIND, authorPolicy())
    host = scope
    scope.effect(() => () => { if (host === scope) host = null })
  })

  return async (req, res, session) => {
    const user = session?.user
    if (!user || user.disabled) return reply(res, 401, { error: '未登录' })
    // Unlike reverse-proxied requests, in-process dispatch must apply its own
    // browser source check before using a trusted Host API.
    if (req.method !== 'POST' || req.headers.origin !== `https://${req.headers.host}`) {
      return reply(res, 403, { error: '只接受同源消息提交' })
    }
    const scope = host
    if (!scope) return reply(res, 503, { error: '消息身份服务尚未就绪' })
    let envelope
    try {
      envelope = await readEnvelope(req)
    } catch {
      return reply(res, 400, { error: '消息格式无效或超过 4 MiB' })
    }
    if (envelope?.type !== 'client-request' || envelope.method !== 'session/prompt' ||
        typeof envelope.rpcId !== 'string' || !envelope.rpcId || envelope.rpcId.length > 128 ||
        typeof envelope.payload?.args?.request?.sessionId !== 'string' ||
        !envelope.payload.args.request.sessionId || envelope.payload.args.request.sessionId.length > 256) {
      return reply(res, 400, { error: '消息请求格式无效' })
    }
    const peer = scope.connection.createPeer({
      principal: Object.freeze({
        kind: AUTHOR_KIND,
        userId: user.id,
        username: user.username,
        sessionId: envelope.payload.args.request.sessionId,
      }),
      interactions: 'none',
    })
    const abort = new AbortController()
    const onClose = () => { if (!res.writableEnded) abort.abort() }
    res.on('close', onClose)
    try {
      // Typert validates the original request and the narrowly scoped policy.
      // SessionController then records invocation.peer.principal on the message.
      const value = await scope.typertGateway.invoke({
        namespace: 'session', method: 'prompt', args: envelope.payload.args,
        peer, signal: abort.signal,
      })
      reply(res, 200, { type: 'server-response', rpcId: envelope.rpcId, result: { ok: true, value } })
    } catch (error) {
      reply(res, 200, {
        type: 'server-response', rpcId: envelope.rpcId,
        result: { ok: false, error: {
          code: typeof error?.code === 'string' ? error.code : 'gateway/internal',
          message: '消息未被接受，请检查会话状态后重试。', details: {},
        } },
      })
    } finally {
      res.removeListener('close', onClose)
      await peer.dispose()
    }
  }
}
