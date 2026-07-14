'use strict'

// Server-Sent-Events hub for GET /events. Pushes the now-playing state to every
// connected client whenever it changes — used by the Game Bar widget for live
// updates without polling.

function createSSEHub() {
	const clients = new Set()

	return {
		add(res, initial) {
			res.writeHead(200, {
				'Content-Type': 'text/event-stream',
				'Cache-Control': 'no-cache',
				Connection: 'keep-alive',
				'Access-Control-Allow-Origin': '*',
			})
			if (typeof res.flushHeaders === 'function') res.flushHeaders()
			if (initial) {
				try { res.write(`data: ${JSON.stringify(initial)}\n\n`) } catch { /* client gone */ }
			}
			clients.add(res)
			res.on('close', () => clients.delete(res))
		},

		broadcast(data) {
			const payload = `data: ${JSON.stringify(data)}\n\n`
			for (const res of clients) {
				try { res.write(payload) } catch { clients.delete(res) }
			}
		},

		closeAll() {
			for (const res of clients) {
				try { res.end() } catch { /* already closed */ }
			}
			clients.clear()
		},
	}
}

module.exports = { createSSEHub }
