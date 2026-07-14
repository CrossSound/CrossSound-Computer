import * as http from 'http'

const PORT = 52123
const HOST = '127.0.0.1'
export const REDIRECT_URI = `http://${HOST}:${PORT}/callback`

type CallbackResult = { code: string; state: string }

let server: http.Server | null = null

/** Starts the callback server and resolves with the code+state when the redirect arrives. */
export function waitForCallback(): Promise<CallbackResult> {
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      if (!req.url?.startsWith('/callback')) {
        res.writeHead(404)
        res.end()
        return
      }

      const url = new URL(req.url, `http://${HOST}:${PORT}`)
      const code = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      const error = url.searchParams.get('error')

      if (error) {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(page('Login failed', `<p>SoundCloud returned an error: <code>${error}</code></p><p>You can close this tab.</p>`, true))
        stop()
        reject(new Error(error))
        return
      }

      if (!code || !state) {
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(page('Bad request', '<p>Missing code or state parameter.</p>', true))
        stop()
        reject(new Error('Missing code or state in callback'))
        return
      }

      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(page('Logged in', '<p>You\'re connected! You can close this tab and return to the app.</p>', false))
      stop()
      resolve({ code, state })
    })

    server.on('error', (err) => {
      reject(new Error(`Callback server error: ${err.message}`))
    })

    server.listen(PORT, HOST)
  })
}

export function stop(): void {
  server?.close()
  server = null
}

function page(title: string, body: string, isError: boolean): string {
  const color = isError ? '#f55' : '#f50'
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title} — SoundCloud</title>
  <style>
    body { margin: 0; background: #0d0d0d; color: #e8e8e8; font-family: -apple-system, sans-serif;
           display: flex; align-items: center; justify-content: center; height: 100vh; }
    .box { text-align: center; }
    .icon { font-size: 48px; color: ${color}; }
    h1 { font-size: 22px; margin: 12px 0 8px; }
    p { color: #999; font-size: 14px; }
    code { background: #1f1f1f; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="box">
    <div class="icon">${isError ? '✕' : '✓'}</div>
    <h1>${title}</h1>
    ${body}
  </div>
</body>
</html>`
}