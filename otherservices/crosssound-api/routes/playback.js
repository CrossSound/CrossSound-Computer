'use strict'

const { readBody, ok, bad } = require('../lib/http')

// POST endpoints that map 1:1 to a renderer media action with no body.
const SIMPLE = {
	'/playpause': 'playpause',
	'/next': 'next',
	'/previous': 'prev',
	'/like': 'like',
	'/shuffle': 'shuffle',
	'/repeat': 'repeat',
	'/autoplay': 'autoplay',
}

const clamp01 = (v) => Math.max(0, Math.min(1, v))

// Playback command routes. All forward to the renderer via ctx.sendAction, which
// main.ts wires to `win.webContents.send('crosssound-media-action', …)`.
module.exports = async function playbackRoutes(req, res, path, ctx) {
	if (req.method !== 'POST') return false

	if (SIMPLE[path]) {
		ctx.sendAction(SIMPLE[path])
		ok(res)
		return true
	}

	switch (path) {
		case '/volume': {
			const b = await readBody(req)
			const v = Number(b.value ?? b.v)
			if (!isFinite(v)) return (bad(res, 'missing "value" (0..1)'), true)
			ctx.sendAction('volume', { value: clamp01(v) })
			return (ok(res), true)
		}
		case '/seek': {
			const b = await readBody(req)
			const seconds = Number(b.seconds ?? b.position)
			if (!isFinite(seconds)) return (bad(res, 'missing "seconds"'), true)
			ctx.sendAction('seek', { position: seconds })
			return (ok(res), true)
		}
		case '/play': {
			const b = await readBody(req)
			if (b.id == null && !b.url && !b.urn) return (bad(res, 'need "id", "url" or "urn"'), true)
			ctx.sendAction('play', b)
			return (ok(res), true)
		}
		case '/play-index': {
			const b = await readBody(req)
			const index = Number(b.index ?? b.i)
			if (!Number.isInteger(index)) return (bad(res, 'missing "index"'), true)
			ctx.sendAction('playIndex', { index })
			return (ok(res), true)
		}
		case '/play-playlist': {
			const b = await readBody(req)
			const id = Number(b.id)
			if (!Number.isInteger(id)) return (bad(res, 'missing playlist "id"'), true)
			ctx.sendAction('playPlaylist', { id })
			return (ok(res), true)
		}
		case '/play-queue': {
			const b = await readBody(req)
			if (!Array.isArray(b.urns)) return (bad(res, 'missing "urns" array'), true)
			ctx.sendAction('playQueue', { urns: b.urns })
			return (ok(res), true)
		}
		case '/command': {
			// Generic escape hatch: { action, ...data }. Kept for back-compat with the
			// original Game Bar widget (which posts { action: "toggle" }, etc.).
			const b = await readBody(req)
			if (typeof b.action !== 'string') return (bad(res, 'missing "action"'), true)
			const { action, ...data } = b
			ctx.sendAction(action, data)
			return (ok(res), true)
		}
		default:
			return false
	}
}
