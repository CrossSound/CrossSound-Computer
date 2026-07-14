// Generates the plugin's PNG icons — real glyphs (play, pause, skip, heart,
// music note), anti-aliased, on transparent backgrounds. Pure Node: a hand-
// rolled RGBA PNG encoder + a 4x-supersampled coverage rasterizer. No deps.
//
// Replace any icon by dropping your own PNG at the same imgs/... path.

import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

// ── PNG encoder (RGBA / colour type 6) ──────────────────────────────────────
const CRC = (() => {
	const t = new Uint32Array(256)
	for (let n = 0; n < 256; n++) {
		let c = n
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
		t[n] = c >>> 0
	}
	return t
})()
const crc32 = (buf) => {
	let c = 0xffffffff
	for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
	return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
	const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
	const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0)
	return Buffer.concat([len, body, crc])
}
function encodePNG(size, rgba) {
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
	ihdr[8] = 8; ihdr[9] = 6 // 8-bit RGBA
	const stride = 1 + size * 4
	const raw = Buffer.alloc(size * stride)
	for (let y = 0; y < size; y++) {
		raw[y * stride] = 0 // filter: none
		for (let x = 0; x < size; x++) {
			const s = (y * size + x) * 4
			const d = y * stride + 1 + x * 4
			raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2]; raw[d + 3] = rgba[s + 3]
		}
	}
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
	])
}

// ── glyph predicates (design space is 0..100) ───────────────────────────────
const sign = (px, py, ax, ay, bx, by) => (px - bx) * (ay - by) - (ax - bx) * (py - by)
function inTri(px, py, ax, ay, bx, by, cx, cy) {
	const d1 = sign(px, py, ax, ay, bx, by)
	const d2 = sign(px, py, bx, by, cx, cy)
	const d3 = sign(px, py, cx, cy, ax, ay)
	const neg = d1 < 0 || d2 < 0 || d3 < 0
	const pos = d1 > 0 || d2 > 0 || d3 > 0
	return !(neg && pos)
}
// Classic heart curve (x²+y²−1)³ − x²y³ < 0, centred + scaled into design space.
function inHeart(x, y, s = 1) {
	const u = (x - 50) / (33 * s)
	const v = (46 - y) / (33 * s)
	const t = u * u + v * v - 1
	return t * t * t - u * u * v * v * v < 0
}
const rect = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1
const disc = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r
function note(x, y) {
	return (
		disc(x, y, 32, 72, 11) || disc(x, y, 66, 64, 11) || // note heads
		rect(x, y, 40, 30, 45, 73) || rect(x, y, 74, 22, 79, 65) || // stems
		rect(x, y, 40, 26, 79, 34) // beam
	)
}

const GLYPHS = {
	play: (x, y) => inTri(x, y, 33, 24, 33, 76, 76, 50),
	pause: (x, y) => rect(x, y, 33, 26, 45, 74) || rect(x, y, 55, 26, 67, 74),
	next: (x, y) => inTri(x, y, 27, 26, 27, 74, 58, 50) || rect(x, y, 62, 26, 71, 74),
	prev: (x, y) => rect(x, y, 29, 26, 38, 74) || inTri(x, y, 42, 50, 73, 26, 73, 74),
	heartFilled: (x, y) => inHeart(x, y, 1),
	heartOutline: (x, y) => inHeart(x, y, 1) && !inHeart(x, y, 0.66),
	note,
}

// ── supersampled coverage rasterizer ────────────────────────────────────────
const SS = 4
function render(size, glyph, color, bg) {
	const R = size * SS
	const cov = new Float32Array(size * size)
	for (let y = 0; y < R; y++) {
		for (let x = 0; x < R; x++) {
			const dx = ((x + 0.5) / R) * 100
			const dy = ((y + 0.5) / R) * 100
			if (glyph(dx, dy)) cov[Math.floor(y / SS) * size + Math.floor(x / SS)]++
		}
	}
	const out = new Uint8ClampedArray(size * size * 4)
	for (let i = 0; i < size * size; i++) {
		const c = cov[i] / (SS * SS)
		const o = i * 4
		if (bg) {
			out[o] = color[0] * c + bg[0] * (1 - c)
			out[o + 1] = color[1] * c + bg[1] * (1 - c)
			out[o + 2] = color[2] * c + bg[2] * (1 - c)
			out[o + 3] = 255
		} else {
			out[o] = color[0]; out[o + 1] = color[1]; out[o + 2] = color[2]
			out[o + 3] = Math.round(c * 255)
		}
	}
	return out
}

// ── icon set ────────────────────────────────────────────────────────────────
const WHITE = [255, 255, 255]
const PINK = [255, 51, 102]
const GRAY = [206, 206, 212]
const ORANGE = [255, 85, 0]

// [manifest path, base @1x size, glyph, glyph colour, background|null]
const specs = [
	['imgs/plugin/marketplace', 256, 'note', WHITE, ORANGE],
	['imgs/plugin/category-icon', 28, 'note', WHITE, null],
	['imgs/actions/playpause/icon', 20, 'play', WHITE, null],
	['imgs/actions/playpause/play', 72, 'play', WHITE, null],
	['imgs/actions/playpause/pause', 72, 'pause', WHITE, null],
	['imgs/actions/next/icon', 20, 'next', WHITE, null],
	['imgs/actions/next/key', 72, 'next', WHITE, null],
	['imgs/actions/previous/icon', 20, 'prev', WHITE, null],
	['imgs/actions/previous/key', 72, 'prev', WHITE, null],
	['imgs/actions/like/icon', 20, 'heartFilled', PINK, null],
	['imgs/actions/like/unliked', 72, 'heartOutline', GRAY, null],
	['imgs/actions/like/liked', 72, 'heartFilled', PINK, null],
	['imgs/actions/nowplaying/icon', 20, 'note', WHITE, null],
]

const root = 'com.redlintu16.crosssound.sdPlugin'
let count = 0
for (const [p, size, glyph, color, bg] of specs) {
	for (const [suffix, s] of [['', size], ['@2x', size * 2]]) {
		const file = `${root}/${p}${suffix}.png`
		mkdirSync(dirname(file), { recursive: true })
		writeFileSync(file, encodePNG(s, render(s, GLYPHS[glyph], color, bg)))
		count++
	}
}
console.log(`generated ${count} glyph icons under ${root}/imgs`)
