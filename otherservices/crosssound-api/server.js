'use strict'

const http = require('http')
const { setCors, sendJson } = require('./lib/http')

// Route modules, tried in order. Each is `(req, res, path, ctx) => boolean`,
// returning true once it has answered the request.
const routes = [
	require('./routes/state'),
	require('./routes/playback'),
	require('./routes/library'),
	require('./routes/users'),
]

function createServer(ctx) {
	return http.createServer(async (req, res) => {
		setCors(res)
		if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }

		const path = req.url.split('?')[0]
		try {
			for (const route of routes) {
				if (await route(req, res, path, ctx)) return
			}
			sendJson(res, 404, { error: 'not found', path })
		} catch (e) {
			console.error(`[crosssound-api] ${req.method} ${path}: ${e.message}`)
			try { sendJson(res, 500, { error: e.message }) } catch { /* already sent */ }
		}
	})
}

module.exports = { createServer }
