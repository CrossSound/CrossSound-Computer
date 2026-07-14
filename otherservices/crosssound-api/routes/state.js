'use strict'

const { sendJson } = require('../lib/http')
const { proxyArtwork } = require('../lib/artwork')

// Read-only now-playing routes. Each route module is `(req, res, path, ctx) =>
// boolean`, returning true once it has handled (and answered) the request.
module.exports = async function stateRoutes(req, res, path, ctx) {
	if (req.method !== 'GET') return false
	const s = ctx.state() || {}

	switch (path) {
		case '/':
		case '/ping':
			sendJson(res, 200, { ok: true, app: 'CrossSound', service: 'crosssound-api' })
			return true
		case '/state':
			sendJson(res, 200, s)
			return true
		case '/queue':
			sendJson(res, 200, { queue: s.queue || [], queueIndex: s.queueIndex || 0 })
			return true
		case '/shuffle':
			sendJson(res, 200, { shuffle: s.shuffle ?? false })
			return true
		case '/autoplay':
			sendJson(res, 200, { autoplay: s.autoplay ?? false })
			return true
		case '/repeat':
			sendJson(res, 200, { repeat: s.repeat ?? 'none' })
			return true
		case '/events':
			ctx.sse.add(res, s)
			return true
		case '/artwork':
			proxyArtwork(s.artwork ? s.artwork.replace(/-large|-t300x300|-t500x500/, '-t500x500') : null, res)
			return true
		default:
			return false
	}
}
