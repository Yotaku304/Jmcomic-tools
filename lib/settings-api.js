/**
 * HTTP routes the settings card talks to.
 *
 * `GET /api/jmcomic-tools/status` reports what is configured; `POST` the same
 * path with `{ username, password }` saves it. The password is never sent back
 * to the browser — the status answer only says whether one is stored.
 *
 * The route declares `auth: 'required'` explicitly so the host's own identity
 * check runs before the handler: the plugin does not implement its own
 * authentication here.
 */
import { effectiveCredentials, storePath, writeStore } from './credentials.js'

export const ROUTE_PREFIX = '/api/jmcomic-tools'

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        rejectPromise(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) {
        resolvePromise({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        resolvePromise(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        rejectPromise(new Error('请求体不是合法的 JSON'))
      }
    })
    req.on('error', err => rejectPromise(err))
  })
}

function statusPayload() {
  const creds = effectiveCredentials()
  return {
    username: creds.username,
    hasPassword: Boolean(creds.password),
    source: creds.source,
    storePath: storePath(),
  }
}

export function createHandler(log) {
  return async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const path = url.pathname

      if (path === `${ROUTE_PREFIX}/status` && req.method === 'GET') {
        sendJson(res, 200, { ok: true, ...statusPayload() })
        return
      }

      if (path === `${ROUTE_PREFIX}/config` && req.method === 'POST') {
        const body = await readBody(req)
        const username = typeof body.username === 'string' ? body.username.trim() : ''
        // An empty password field keeps whatever is stored: the form never
        // shows the current password, so saving a username alone must not wipe
        // it.
        const incoming = typeof body.password === 'string' ? body.password : ''
        const previous = effectiveCredentials()
        const password = incoming || previous.password

        if (!username && !incoming && body.clear !== true) {
          sendJson(res, 400, { ok: false, error: '账号不能为空' })
          return
        }

        if (body.clear === true) {
          writeStore('', '')
          sendJson(res, 200, { ok: true, ...statusPayload() })
          return
        }

        writeStore(username, password)
        sendJson(res, 200, { ok: true, ...statusPayload() })
        return
      }

      sendJson(res, 404, { ok: false, error: '未知路径' })
    } catch (err) {
      log?.(`设置接口出错：${err?.message ?? err}`)
      sendJson(res, 500, { ok: false, error: String(err?.message ?? err) })
    }
  }
}
