'use strict'

const { createServer } = require('./server')
const { createSSEHub } = require('./lib/sse')

/**
 * Create a CrossSound API instance. Each bridge (Stream Deck, Xbox Game Bar)
 * creates its own instance on its own port; they all share this implementation.
 *
 * @param {object}   opts
 * @param {(action: string, data?: object) => void} opts.sendAction
 *        Forwards a playback command to the renderer. main.ts wires this to
 *        `win.webContents.send('crosssound-media-action', { action, ...data })`.
 * @param {object}  [opts.client]  SoundCloud API client (enables library/search routes).
 * @returns {{ start: (port: number, host?: string) => void, update: (state: object) => void, stop: () => void, setClient: (c: object) => void }}
 */
function createApi({ sendAction, client } = {}) {
	let currentState = {}
	const sse = createSSEHub()

	const ctx = {
		sendAction: (action, data = {}) => { if (sendAction) sendAction(action, data) },
		client: client || null,
		state: () => currentState,
		sse,
	}

	let server = null

	return {
		start(port, host = '127.0.0.1') {
			if (server) return
			server = createServer(ctx)
			server.on('error', (err) => {
				if (err.code === 'EADDRINUSE') console.warn(`[crosssound-api] port ${port} in use — not started`)
				else console.error(`[crosssound-api] server error: ${err.message}`)
				server = null
			})
			server.listen(port, host, () => console.log(`[crosssound-api] listening on http://${host}:${port}`))
		},

		/** Cache the latest now-playing state and push it to SSE subscribers. */
		update(state) {
			currentState = state || {}
			sse.broadcast(currentState)
		},

		stop() {
			sse.closeAll()
			if (server) { server.close(); server = null }
		},

		/** Attach/replace the SoundCloud client after construction, if needed. */
		setClient(c) { ctx.client = c || null },
	}
}

module.exports = { createApi }
