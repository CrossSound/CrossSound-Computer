'use strict'

const { URL } = require('url')
const { sendJson, unavailable } = require('../lib/http')

const limitOf = (req, def) => {
	const n = parseInt(new URL(req.url, 'http://127.0.0.1').searchParams.get('limit') || String(def), 10)
	return isNaN(n) ? def : n
}
const byPlays = (a, b) => (b.playback_count || 0) - (a.playback_count || 0)

// /user/:id and its sub-resources.
module.exports = async function userRoutes(req, res, path, ctx) {
	if (req.method !== 'GET') return false
	const m = path.match(/^\/user\/(\d+)(?:\/(tracks|playlists|albums|likes|reposts|popular|spotlight))?$/)
	if (!m) return false

	const client = ctx.client
	if (!client) { unavailable(res); return true }

	const id = parseInt(m[1], 10)
	const sub = m[2] || ''
	try {
		switch (sub) {
			case '':
				sendJson(res, 200, await client.getUser(id)); return true
			case 'tracks':
				sendJson(res, 200, await client.getUserTracks(id, limitOf(req, 50))); return true
			case 'playlists':
				sendJson(res, 200, await client.getUserPlaylists(id, limitOf(req, 50))); return true
			case 'albums': {
				const d = await client.getUserPlaylists(id, limitOf(req, 50))
				sendJson(res, 200, Array.isArray(d) ? d.filter((p) => p.is_album) : [])
				return true
			}
			case 'likes':
				sendJson(res, 200, await client.getUserLikedTracks(id, limitOf(req, 50))); return true
			case 'reposts':
				sendJson(res, 200, await client.getUserRepostedTracks(id, limitOf(req, 50))); return true
			case 'popular': {
				const d = await client.getUserTracks(id, limitOf(req, 50))
				sendJson(res, 200, Array.isArray(d) ? [...d].sort(byPlays) : [])
				return true
			}
			case 'spotlight': {
				const d = await client.getUserTracks(id, 50)
				sendJson(res, 200, Array.isArray(d) ? [...d].sort(byPlays).slice(0, 3) : [])
				return true
			}
		}
	} catch (e) {
		sendJson(res, 500, { error: e.message })
		return true
	}
	return false
}
