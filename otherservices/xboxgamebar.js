'use strict'

// CrossSound — Xbox Game Bar bridge.
//
// Thin wrapper around the shared CrossSound API package, served on port 8963 for
// the Game Bar widget. Every endpoint (GET /state, /queue, /events, /search, …
// and POST /command, /next, /volume, …) lives in ./crosssound-api.

const { createApi } = require('./crosssound-api')

const PORT = 8963
let api = null

/**
 * @param {(action: string, data: object) => void} sender  forwarded to the renderer
 * @param {object} client  SoundCloud API client (enables /search and library routes)
 */
function start(sender, client) {
	if (api) return
	api = createApi({ sendAction: sender, client })
	api.start(PORT)
}

function update(state) { if (api) api.update(state) }

function stop() {
	if (api) { api.stop(); api = null }
	console.log('[GameBar] Bridge stopped')
}

module.exports = { start, update, stop, PORT }
