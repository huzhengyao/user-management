/** HTTP translation only. Business operations receive the server-verified user. */
import { rejectOperation, requireId } from './model.js'

function sendJson(response, status, value) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 65536) rejectOperation(413, '内容过长')
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    rejectOperation(400, '请求格式无效')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    rejectOperation(400, '请求格式无效')
  }
  return body
}

async function applyOperation(service, sessionId, route, targetId, user, body) {
  switch (route) {
    case 'settings':
      if (targetId) break
      return service.updateSettings(sessionId, user, body)
    case 'comments':
      return service.addComment(sessionId, requireId(targetId), user, body.content)
    case 'decisions':
      return service.decideComment(sessionId, requireId(targetId), user, body.status)
    case 'hide':
      return service.hideMessage(sessionId, requireId(targetId), user)
  }
  rejectOperation(404, '接口不存在')
}

export async function handleCollaboration(request, response, session, service) {
  try {
    const user = session?.user
    if (!user || user.disabled) rejectOperation(401, '未登录')
    const parts = new URL(request.url, 'http://local').pathname.split('/').slice(4)
      .map(decodeURIComponent)
    const [sessionId, route, targetId] = parts
    requireId(sessionId)
    if (request.method === 'GET' && parts.length === 1) {
      return sendJson(response, 200, await service.getView(sessionId, user))
    }
    if (request.method !== 'POST' || request.headers.origin !== `https://${request.headers.host}`) {
      rejectOperation(403, '只接受同源操作')
    }
    if (parts.length !== (route === 'settings' ? 2 : 3)) {
      rejectOperation(404, '接口不存在')
    }
    const body = await readBody(request)
    await applyOperation(service, sessionId, route, targetId, user, body)
    sendJson(response, 200, await service.getView(sessionId, user))
  } catch (error) {
    sendJson(response, error.status || 503, {
      error: error.status ? error.message : '协作服务暂时不可用',
    })
  }
}
