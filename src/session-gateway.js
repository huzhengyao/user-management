/** Authenticated dsh session writes: participation policy, principals and post-accept bookkeeping. */
import { AsyncLocalStorage } from 'node:async_hooks'

export const USER_PRINCIPAL_KIND = 'user-management'
const SESSION_WRITE_ACTIONS = new Set([
  'create', 'prompt', 'selectModel', 'rename', 'fork', 'updateQueue', 'cancel',
])

export function sessionWriteAction(pathname) {
  const prefix = '/api/session/'
  if (!pathname.startsWith(prefix)) return null
  const action = pathname.slice(prefix.length)
  return SESSION_WRITE_ACTIONS.has(action) ? action : null
}

/** A temporary Peer gets exactly one write action on the selected session, not a blanket write grant. */
export function sessionWritePolicy() {
  return {
    bindings(principal) {
      if (principal?.kind !== USER_PRINCIPAL_KIND || typeof principal.sessionId !== 'string') return []
      const action = principal.action ?? 'prompt'
      if (!SESSION_WRITE_ACTIONS.has(action)) return []
      return ['global', 'session'].map(resourceKind => ({
        role: {
          name: 'shared-session-write',
          resource: resourceKind,
          actions: [`session/${action}`],
        },
        resource: resourceKind === 'global'
          ? { kind: 'global' }
          : { kind: 'session', id: principal.sessionId },
      }))
    },
  }
}

/**
 * The runtime may reuse a blank session. Only a real session/created event establishes ownership.
 * AsyncLocalStorage keeps simultaneous users' creation events attached to the correct write call.
 */
export function createSessionCreationTracker(ctx, recordCreator) {
  const activeWrite = new AsyncLocalStorage()
  if (typeof ctx.on === 'function') {
    ctx.on('session/created', session => {
      activeWrite.getStore()?.createdSessionIds.push(session.id)
    })
  }
  return async function runAsUser(user, operation) {
    const tracking = { createdSessionIds: [] }
    const value = await activeWrite.run(tracking, operation)
    for (const sessionId of tracking.createdSessionIds) await recordCreator(sessionId, user)
    return value
  }
}

function reply(response, status, body) {
  if (response.destroyed) return
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

async function readEnvelope(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw new Error('request-too-large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function validEnvelope(envelope, action) {
  const request = envelope?.payload?.args?.request
  const hasValidSession = typeof request?.sessionId === 'string'
    && request.sessionId.length > 0 && request.sessionId.length <= 256
  const sessionIsOptional = action === 'create' && request?.sessionId === undefined
  return action && envelope?.type === 'client-request'
    && envelope.method === `session/${action}`
    && typeof envelope.rpcId === 'string' && envelope.rpcId.length > 0
    && envelope.rpcId.length <= 128 && request
    && (hasValidSession || sessionIsOptional)
}

/** Services may arrive after plugin startup; refuse writes until the trusted gateway is ready. */
export function createSessionWriteHandler(ctx, collaboration = null) {
  let host = null
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection', 'typertGateway', 'remoteAccess'], scope => {
      scope.remoteAccess.registerPolicy(USER_PRINCIPAL_KIND, sessionWritePolicy())
      host = scope
      scope.effect(() => () => {
        if (host === scope) host = null
      })
    })
  }
  const runAsUser = createSessionCreationTracker(ctx, async (sessionId, user) => {
    if (collaboration) await collaboration.recordSessionCreator(sessionId, user)
  })

  return async function handleSessionWrite(request, response, session) {
    const user = session?.user
    if (!user || user.disabled) return reply(response, 401, { error: '未登录' })
    if (request.method !== 'POST' || request.headers.origin !== `https://${request.headers.host}`) {
      return reply(response, 403, { error: '只接受同源会话操作' })
    }
    const scope = host
    if (!scope) return reply(response, 503, { error: '会话操作服务尚未就绪' })
    let envelope
    try {
      envelope = await readEnvelope(request)
    } catch {
      return reply(response, 400, { error: '会话请求格式无效或超过 4 MiB' })
    }
    const action = sessionWriteAction(new URL(request.url, 'http://local').pathname)
    if (!validEnvelope(envelope, action)) {
      return reply(response, 400, { error: '会话请求格式无效' })
    }
    const input = envelope.payload.args.request
    try {
      if (collaboration && input.sessionId) {
        await collaboration.assertCanParticipate(input.sessionId, user)
      }
    } catch (error) {
      return reply(response, error.status || 503, { error: error.message })
    }
    const peer = scope.connection.createPeer({
      principal: Object.freeze({
        kind: USER_PRINCIPAL_KIND,
        userId: user.id,
        username: user.username,
        sessionId: input.sessionId || 'new',
        ...(action === 'prompt' ? {} : { action }),
      }),
      interactions: 'none',
    })
    const abort = new AbortController()
    const onClose = () => {
      if (!response.writableEnded) abort.abort()
    }
    response.on('close', onClose)
    try {
      const value = await runAsUser(user, () => scope.typertGateway.invoke({
        namespace: 'session', method: action, args: envelope.payload.args,
        peer, signal: abort.signal,
      }))
      if (collaboration && action === 'prompt' && value?.accepted) {
        try {
          await collaboration.markQuotedCommentsSent(input.sessionId, user, input.content)
        } catch {
          // The runtime already accepted this prompt. Never report failure and invite a duplicate retry.
          console.warn('[user-management] accepted prompt: comment status could not be updated')
        }
      }
      reply(response, 200, {
        type: 'server-response', rpcId: envelope.rpcId, result: { ok: true, value },
      })
    } catch (error) {
      reply(response, 200, {
        type: 'server-response', rpcId: envelope.rpcId,
        result: { ok: false, error: {
          code: typeof error?.code === 'string' ? error.code : 'gateway/internal',
          message: '会话操作未被接受，请检查会话状态后重试。', details: {},
        } },
      })
    } finally {
      response.removeListener('close', onClose)
      await peer.dispose()
    }
  }
}
