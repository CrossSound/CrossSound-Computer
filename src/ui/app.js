// UI layer — works in both Electron (via window.sc preload) and Capacitor (via CapacitorSC bridge)
// The `api` object is the unified interface regardless of platform.

'use strict'

document.addEventListener('dragstart', e => {
  if (e.target.tagName === 'IMG') e.preventDefault()
})

// Detect platform
const isElectron = typeof window !== 'undefined' && !!window.sc
const isCapacitor = typeof window !== 'undefined' && !!window.Capacitor

// Unified API bridge
const api = isElectron ? window.sc : makeCapacitorBridge()

function makeCapacitorBridge() {
  // On Android, calls go directly to the SoundCloud API via fetch.
  // Auth token is stored in localStorage.
  const BASE = 'https://api.soundcloud.com'
  const BASE_V2 = 'https://api-v2.soundcloud.com'

  function token() { return localStorage.getItem('sc_token') }
  function clientId() { return localStorage.getItem('sc_client_id') }

  async function get(url, params) {
    const u = new URL(url)
    const cid = clientId()
    const tok = token()
    if (cid) u.searchParams.set('client_id', cid)
    if (tok) u.searchParams.set('oauth_token', tok)
    if (params) Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, String(v)))

    const Http = window.Capacitor?.Plugins?.CapacitorHttp
    if (Http) {
      const res = await Http.request({
        method: 'GET',
        url: u.toString(),
        headers: { Authorization: `OAuth ${tok}` },
      })
      if (res.status < 200 || res.status >= 300) throw new Error(res.status)
      return res.data
    }

    const r = await fetch(u.toString(), { headers: { Authorization: `OAuth ${tok}` } })
    if (!r.ok) throw new Error(r.status)
    return r.json()
  }

  function headers() {
    return { Authorization: `OAuth ${token()}`, 'Content-Type': 'application/json' }
  }

  async function post(url, body) {
    const tok = token()
    const cid = clientId()
    const u = new URL(url)
    if (cid) u.searchParams.set('client_id', cid)
    if (tok) u.searchParams.set('oauth_token', tok)
    const r = await fetch(u.toString(), {
      method: 'POST',
      headers: { Authorization: `OAuth ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) throw new Error(r.status)
    return r.json()
  }

  async function capacitorLogin() {
    const SoundCloudLogin = window.Capacitor?.Plugins?.SoundCloudLogin
    if (!SoundCloudLogin) {
      // Fallback: open browser so user can grab credentials manually
      window.Capacitor?.Plugins?.Browser?.open({ url: 'https://soundcloud.com', presentationStyle: 'popover' })
      return
    }
    try {
      const { oauth_token, client_id } = await SoundCloudLogin.openLogin()
      const box = document.getElementById('grabbed-creds')
      if (box) {
        document.getElementById('grabbed-oauth').textContent = oauth_token
        document.getElementById('grabbed-cid').textContent = client_id
        box.classList.remove('hidden')
        document.getElementById('btn-use-grabbed').onclick = async () => {
          localStorage.setItem('sc_token', oauth_token)
          localStorage.setItem('sc_client_id', client_id)
          window.dispatchEvent(new CustomEvent('sc:auth'))
        }
      }
    } catch (e) {
      if (e.message !== 'Login cancelled') console.error('[login]', e)
    }
  }

  return {
    auth: {
      login: capacitorLogin,
      logout: () => { localStorage.removeItem('sc_token'); localStorage.removeItem('sc_client_id') },
      status: () => Promise.resolve(!!token()),
      onSuccess: (cb) => window.addEventListener('sc:auth', cb),
      onError: () => {},
    },
    session: {
      save: ({ oauth_token, client_id }) => {
        localStorage.setItem('sc_token', oauth_token)
        localStorage.setItem('sc_client_id', client_id)
        return Promise.resolve()
      },
      has: () => Promise.resolve(!!token()),
      get: () => Promise.resolve({ oauthToken: token(), clientId: clientId() }),
    },
    me: () => get(`${BASE_V2}/me`),
    likes: {
      tracks: (limit = 50, offset = 0) => get(`${BASE}/me/likes/tracks`, { limit, offset, linked_partitioning: 1 }),
      playlists: (limit = 50, offset = 0) => get(`${BASE}/me/likes/playlists`, { limit, offset, linked_partitioning: 1 }),
      addTrack: (id) => fetch(`${BASE}/me/likes/tracks/${id}`, { method: 'PUT', headers: headers() }),
      removeTrack: (id) => fetch(`${BASE}/me/likes/tracks/${id}`, { method: 'DELETE', headers: headers() }),
    },
    playlists: {
      list: () => get(`${BASE}/me/playlists`),
      get: (id) => get(`${BASE}/playlists/${id}`),
      create: (title, trackIds = [], isPublic = false) => post(`${BASE}/playlists`, { playlist: { title, sharing: isPublic ? 'public' : 'private', tracks: trackIds.map(id => ({ id })) } }),
      delete: (id) => fetch(`${BASE}/playlists/${id}`, { method: 'DELETE', headers: headers() }),
      update: (id, data) => fetch(`${BASE}/playlists/${id}`, { method: 'PUT', headers: headers(), body: JSON.stringify({ playlist: data }) }).then(r => r.json()),
      addTrack: async (playlistId, trackId) => {
        const pl = await get(`${BASE}/playlists/${playlistId}`)
        const ids = (pl.tracks ?? []).map(t => ({ id: t.id }))
        ids.push({ id: trackId })
        return fetch(`${BASE}/playlists/${playlistId}`, { method: 'PUT', headers: headers(), body: JSON.stringify({ playlist: { tracks: ids } }) }).then(r => r.json())
      },
    },
    comments: {
      post: (trackId, body, timestamp) => post(`${BASE_V2}/tracks/${trackId}/comments`, { comment: { body, ...(timestamp !== undefined ? { timestamp } : {}) } }),
    },
    tracks: {
      get: (id) => get(`${BASE}/tracks/${id}`),
      related: (id) => get(`${BASE_V2}/tracks/${id}/related`),
    },
    users: {
      get: (id) => get(`${BASE}/users/${id}`),
      followings: () => get(`${BASE}/me/followings`),
      followers: () => get(`${BASE}/me/followers`),
      follow: (id) => fetch(`${BASE}/me/followings/${id}`, { method: 'PUT', headers: headers() }),
      unfollow: (id) => fetch(`${BASE}/me/followings/${id}`, { method: 'DELETE', headers: headers() }),
    },
    stream: (limit = 50) => get(`${BASE}/me/stream`, { limit, linked_partitioning: 1 }),
    history: (limit = 50) => get(`${BASE_V2}/me/play-history/tracks`, { limit }),
    stations: {
      list: () => get(`${BASE_V2}/stations`),
      tracks: (id) => get(`${BASE_V2}/stations/${id}/tracks`),
    },
    search: (query, kind = 'tracks') => get(`${BASE_V2}/search/${kind}`, { q: query, limit: 20 }),
    charts: (genre = 'all-music', kind = 'top') =>
      get(`${BASE_V2}/charts`, { kind, genre: `soundcloud:genres:${genre}`, limit: 20 }),
    nextPage: (href) => fetch(href, { headers: headers() }).then(r => r.json()),
  }
}

// Client ID loaded at startup
let SC_CLIENT_ID = ''

// Default artwork placeholder (music note on gray bg)
const DEFAULT_ART = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'><rect width='40' height='40' rx='4' fill='%23e8e8e8'/><text x='20' y='27' text-anchor='middle' font-size='18' fill='%23bbb'>♪</text></svg>`

// Play/pause icon toggle helpers
function setPlayerPlaying(playing) {
  const iconPlay  = document.getElementById('icon-play')
  const iconPause = document.getElementById('icon-pause')
  if (iconPlay)  iconPlay.classList.toggle('hidden', playing)
  if (iconPause) iconPause.classList.toggle('hidden', !playing)
}

// --- Queue state persistence ---
let _lastStateSaveAt = 0
function saveQueueState() {
  if (!state.currentTrack) return
  if (!isElectron || !api.savePlaybackState) return
  _lastStateSaveAt = Date.now()
  api.savePlaybackState({
    track:           state.currentTrack,
    transcodingUrl:  bestTranscodingUrl(state.currentTrack) ?? null,
    queue:           state.currentQueue.slice(0, 200),
    queueIndex:      state.queueIndex,
    position:        isFinite(audio.currentTime) ? Math.floor(audio.currentTime) : 0,
    shuffle:         !!state.shuffle,
    autoplay:        !!state.autoplay,
  }).catch(e => console.warn('[saveState] failed:', e.message))
}

async function restoreQueueState() {
  try {
    const saved = isElectron && api.loadPlaybackState ? await api.loadPlaybackState() : null
    console.log('[saveState] loaded:', saved ? `"${saved.track?.title}"` : 'null')
    if (!saved?.track) return
    let track = saved.track
    // Stitch the saved transcoding URL back into the track object so playTrack
    // skips the v2 metadata fetch and goes straight to stream URL resolution.
    if (saved.transcodingUrl && !bestTranscodingUrl(track)) {
      track = {
        ...track,
        media: {
          ...(track.media ?? {}),
          transcodings: [
            { url: saved.transcodingUrl, format: { protocol: 'progressive', mime_type: 'audio/mpeg' } },
            ...(track.media?.transcodings ?? []),
          ],
        },
      }
    }
    state.currentTrack = track
    state.currentQueue = saved.queue?.length ? saved.queue : [track]
    state.queueIndex   = Math.max(0, Math.min(saved.queueIndex || 0, state.currentQueue.length - 1))
    if (saved.shuffle) {
      state.shuffle = true
      $('btn-shuffle')?.classList.add('active')
    }
    if (saved.autoplay) {
      state.autoplay = true
      $('btn-autoplay')?.classList.add('active')
      if ($('btn-autoplay')) $('btn-autoplay').title = 'Autoplay: on'
    }
    state.pendingSeek = (saved.position > 0) ? saved.position : 0
    $('player-artwork').src        = artwork(track.artwork_url) || DEFAULT_ART
    $('player-title').textContent  = track.title || ''
    $('player-artist').textContent = track.user?.username || ''
    loadWaveform(track)
    const durSecs = track.duration ? track.duration / 1000 : 0
    if (durSecs) $('time-total').textContent = formatTime(durSecs)
    if (state.pendingSeek > 0) {
      $('time-current').textContent = formatTime(state.pendingSeek)
      if (durSecs) $('progress').value = Math.round((state.pendingSeek / durSecs) * 100)
    }
    titleSongArtist(track)
    $('player-bar').classList.remove('hidden')
    const liked = state.likedIds.has(track.id)
    $('btn-like-current').innerHTML = liked ? '&#9829;' : '&#9825;'
    $('btn-like-current').classList.toggle('text-primary', liked)
    console.log(`[saveState] restored "${track.title}" by ${track.user?.username}`)
  } catch (e) {
    console.warn('[saveState] restore failed:', e.message)
  }
}

function isTrackGoPlus(track) {
  if (track.policy === 'SNIP') return true
  // MONETIZE alone just means monetized — only Go+ if it also has encrypted transcodings
  if (track.policy === 'MONETIZE') return needsDrm(track)
  return false
}

function _applyGoPlusBadge(titleEl, track) {
  if (!titleEl) return
  titleEl.querySelector('.go-badge')?.remove()
  if (isTrackGoPlus(track)) {
    const badge = document.createElement('span')
    badge.className = 'go-badge'
    badge.textContent = 'GO+'
    titleEl.appendChild(badge)
  }
}

function titleSongArtist(track) {
  const title = `${track.title} - ${track.user?.username || ''}`
  document.title = title
  if (isElectron && api.setWindowTitle) api.setWindowTitle(title)
}

// Cache for v2 track fetch Promises. Storing Promises means concurrent requests
// for the same track share one in-flight fetch (no duplicate network calls).
const trackV2Cache = new Map() // id -> Promise<track>

// Resolve stub tracks (tracks with only an id, no title/metadata) via a single
// batched API call instead of firing one request per track.
async function resolveStubTracks(tracks) {
  const stubs = tracks.filter(t => !t.title && t.id)
  if (!stubs.length) return tracks
  const stubIds = stubs.map(t => t.id)
  console.log(`[batch] resolving ${stubIds.length} stubs via batch API`)
  try {
    const resolved = await api.tracks.batch(stubIds)
    const byId = new Map(resolved.map(t => [t.id, t]))
    return tracks.map(t => {
      if (t.title) return t
      const full = byId.get(t.id)
      return full ?? t // keep stub if batch didn't return it
    }).filter(t => t.title) // drop tracks that couldn't be resolved
  } catch (e) {
    console.warn(`[batch] batch resolve failed: ${e.message} — falling back to stubs`)
    return tracks.filter(t => t.title)
  }
}

function getTrackWithTranscodings(track) {
  if (bestTranscodingUrl(track)) {
    console.log(`[v2] ${track.id} (${track.title ?? 'stub'}) — already has transcodings`)
    return Promise.resolve(track)
  }
  if (!track.id) return Promise.resolve(track)
  if (trackV2Cache.has(track.id)) {
    console.log(`[v2] ${track.id} (${track.title ?? 'stub'}) — cache hit`)
    return trackV2Cache.get(track.id)
  }
  if (isElectron && api.tracks?.getV2) {
    console.log(`[v2] ${track.id} (${track.title ?? 'stub'}) — fetching…`)
    const t0 = Date.now()
    const p = api.tracks.getV2(track.id)
      .then(v2 => {
        const ok = !!v2?.media?.transcodings?.length
        console.log(`[v2] ${track.id} — done in ${Date.now() - t0}ms, transcodings=${ok}`)
        return ok ? { ...track, ...v2 } : track
      })
      .catch(e => { console.warn(`[v2] ${track.id} — fetch failed:`, e.message); return track })
    trackV2Cache.set(track.id, p)
    return p
  }
  return Promise.resolve(track)
}

// Kick off background v2 metadata fetches for upcoming tracks so transcodings
// are ready when playback reaches them.
function prefetchNextTracks(count = 3, fromIndex = null) {
  const start = fromIndex ?? state.queueIndex + 1
  const ids = []
  for (let i = start; i < start + count && i < state.currentQueue.length; i++) {
    const t = state.currentQueue[i]
    if (!t || trackV2Cache.has(t.id) || bestTranscodingUrl(t)) continue
    ids.push(t.id)
    getTrackWithTranscodings(t).then(full => {
      if (state.currentQueue[i] === t) state.currentQueue[i] = full
    })
  }
  if (ids.length) console.log(`[prefetch] queued v2 metadata for: ${ids.join(', ')}`)
}

// After v2 metadata is ready, pre-resolve CDN stream URLs for the next few tracks.
// This warms the main-process 2-minute URL cache so playTrack gets an instant cache hit.
// Only resolves 2 tracks ahead (CDN URLs expire in ~3 min; resolving too many wastes quota).
async function _preResolveNextStreams(count = 2) {
  if (!isElectron || !api.resolveStreamUrl) return
  const start = state.queueIndex + 1
  for (let i = start; i < start + count && i < state.currentQueue.length; i++) {
    let track = state.currentQueue[i]
    if (!track) continue
    if (needsDrm(track)) continue // DRM tracks need separate auth flow, skip
    // Ensure transcodings are loaded first
    if (!bestTranscodingUrl(track)) {
      track = await getTrackWithTranscodings(track)
      if (state.currentQueue[i] && state.currentQueue[i].id === track.id) state.currentQueue[i] = track
    }
    const rawUrl = bestTranscodingUrl(track) ?? track.stream_url
    if (!rawUrl) continue
    console.log(`[prefetch] pre-resolving CDN URL for "${track.title}"`)
    api.resolveStreamUrl(rawUrl).catch(() => {}) // warms cache, ignore errors
  }
}

// --- Playback state reporting (tray / taskbar / Discord / Last.FM) ---
function sendPlaybackState() {
  if (!isElectron || !api.sendPlaybackState) return
  const t = state.currentTrack
  if (!t) return
  api.sendPlaybackState({
    isPlaying: !audio.paused,
    isLiked: state.likedIds.has(t.id),
    volume: isFinite(audio.volume) ? audio.volume : 1,
    title: t.title ?? '',
    artist: t.user?.username ?? '',
    artwork: t.artwork_url ?? '',
    position: Math.floor(audio.currentTime),
    currentTimeStr: formatTime(audio.currentTime),
    durationStr: formatTime(audio.duration),
    shuffle: state.shuffle,
    autoplay: state.autoplay,
    repeat: state.repeat,
    queue: state.currentQueue.map(track => ({
      id: track.id,
      title: track.title ?? '',
      artist: track.user?.username ?? '',
      artwork: track.artwork_url ?? '',
      duration: track.duration ?? 0,
    })),
    queueIndex: state.queueIndex,
  })
  pushToTuneshine(t)
}

// --- Tuneshine push ---
let _lastTuneshineKey = ''
async function pushToTuneshine(track) {
  if (!isElectron || !api.tuneshinePush || !api.getSettings) {
    console.log('[tuneshine] skip: not electron or IPC unavailable')
    return
  }
  const key = `${track.id}`
  if (key === _lastTuneshineKey) {
    console.log(`[tuneshine] skip: already pushed track ${track.id} ("${track.title}")`)
    return
  }
  try {
    const s = await api.getSettings()
    const ts = s?.tuneshine
    if (!ts?.enabled) {
      console.log('[tuneshine] skip: integration disabled in settings')
      return
    }
    const devices = (ts.devices || []).filter(d => d.enabled !== false && d.url)
    if (!devices.length) {
      console.log('[tuneshine] skip: no enabled devices configured')
      return
    }
    const rawUrl = artwork(track.artwork_url, 't300x300') || track.artwork_url
    if (!rawUrl) {
      console.log(`[tuneshine] skip: track ${track.id} has no artwork_url`)
      return
    }
    // Tuneshine requires http:// — downgrade SoundCloud's https URL.
    const imageUrl = rawUrl.replace(/^https:\/\//, 'http://')
    _lastTuneshineKey = key
    const meta = {
      imageUrl,
      trackName: track.title ?? '',
      artistName: track.user?.username ?? '',
      serviceName: 'CrossSound',
    }
    console.log(`[tuneshine] pushing track ${track.id} "${meta.trackName}" to ${devices.length} device(s):`, devices.map(d => d.url))
    devices.forEach(d => {
      api.tuneshinePush(d.url, meta)
        .then(r => {
          if (r?.success) console.log(`[tuneshine] push OK: ${d.url}`)
          else console.warn(`[tuneshine] push failed for ${d.url}: ${r?.error}`)
        })
        .catch(err => console.warn(`[tuneshine] push exception for ${d.url}:`, err))
    })
  } catch (err) {
    console.warn('[tuneshine] push error:', err)
  }
}

// --- State ---
const state = {
  currentTrack: null,
  currentQueue: [],
  queueIndex: 0,
  likedIds: new Set(),
  nextHrefs: {},
  lists: { stream: [], likes: [] }, // persistent backing queues for the tab lists; load-more extends these
  radio: {
    active: false,
    seedTrack: null,
  },
  isGoPlus: false,
  sessionCreds: null, // { oauth_token, client_id } for DRM license auth
  playingToken: 0, // incremented on each play request to cancel stale async plays
  shuffle: false,
  originalQueue: null, // saved queue order before shuffling
  repeat: 'none', // 'none' | 'one' | 'all'
  navigationHistory: [], // stack of visited views/pages
  navigationIndex: -1, // current position in history stack
  autoplay: false,
  pendingSeek: 0, // position (seconds) to seek to after restored track loads
}

// Debug exposure (remove before release)
window._cs = { state, get api() { return api }, get cid() { return SC_CLIENT_ID }, logout }

// --- DOM refs ---
const $ = (id) => document.getElementById(id)
let audio = $('audio')

// HLS.js instance for playing HLS streams (commercial/Go+ tracks)
let hls = null

// DRM (Widevine) lives in drm.js — isDrmUrl, needsDrm, bestEncryptedTranscoding,
// buildDrmHlsConfig, playDrmAudio (Video.js + videojs-contrib-eme) and
// destroyDrmPlayer. It's loaded as a classic <script> before this file.

// --- Gapless pre-buffer state ---
// Pre-loads the next track into a second audio element so playNext() can swap instantly.
let hlsNext = null
const _preBuffer = {
  trackId: null,    // ID of the track loaded in audio-next
  ready: false,     // true once audio-next has buffered enough to start playing
  loading: false,   // true while pre-buffer is in progress
  failed: false,    // true after a failed attempt; cleared on new track
}

function isHlsUrl(url) {
  return url.includes('.m3u8') || url.includes('/hls') || url.includes('playlist.m3u8')
}

// Stall watchdog — if audio is supposed to be playing but position hasn't
// moved for 4 seconds, re-fetch the track (expired URL or network drop).
let _stallLastPos = -1
let _stallLastTime = 0
let _stallWatchdog = null
let _stallRetries = 0
let _retryInFlight = false // prevents stall/HLS/audio-error from each firing playTrack concurrently
let _advancingToNext = false // prevents double-advance from timeupdate + ended firing simultaneously
const STALL_TIMEOUT_MS = 4000
// End-of-track freezes get a much shorter fuse than mid-track stalls: a stream
// stopped a hair short of its end has nothing left to buffer, so waiting the full
// 4s just leaves dead air. Advance ~1.5s after it freezes at the end instead.
const END_STALL_TIMEOUT_MS = 1500
const STALL_MAX_RETRIES = 2

function _startStallWatchdog() {
  _stopStallWatchdog()
  _stallLastPos = audio.currentTime
  _stallLastTime = Date.now()
  // Do NOT reset _stallRetries here — it persists across re-fetch attempts.
  // It only resets when audio position actually advances (playback working).
  _stallWatchdog = setInterval(() => {
    // While paused (user pause, or buffering with no source yet) keep the stall
    // baseline fresh. Otherwise a long pause makes the first tick after resume
    // look like a multi-second freeze and fires a spurious full re-fetch — the
    // "resume is slow / gets stuck for a few seconds" symptom.
    if (audio.paused || !audio.src) {
      _stallLastPos = audio.currentTime
      _stallLastTime = Date.now()
      return
    }
    if (audio.currentTime !== _stallLastPos) {
      _stallLastPos = audio.currentTime
      _stallLastTime = Date.now()
      _stallRetries = 0; _retryInFlight = false // position moved = playback is working, reset
      return
    }
    const frozenFor = Date.now() - _stallLastTime
    const dur = audio.duration
    const atEnd = isFinite(dur) && dur > 0 && audio.currentTime >= dur - 1.5

    // End-of-track freeze: DRM/HLS streams often stop a fraction short of the
    // reported duration and never fire `ended` (a tiny trailing buffer gap with
    // no segment after it), so playback sits frozen a few seconds past the end
    // and never moves on. Detect it fast and advance.
    if (atEnd && frozenFor > END_STALL_TIMEOUT_MS) {
      if (_advancingToNext) { _stopStallWatchdog(); return } // ended/timeupdate already advancing
      _advancingToNext = true
      _stopStallWatchdog()
      console.warn(`[stall] frozen at end (${audio.currentTime.toFixed(1)}s/${dur.toFixed(1)}s) — advancing to next track`)
      _stallRetries = 0
      playNext()
      return
    }

    if (frozenFor > STALL_TIMEOUT_MS) {
      _stopStallWatchdog()
      if (_stallRetries < STALL_MAX_RETRIES && !_retryInFlight) {
        _stallRetries++
        _retryInFlight = true
        const resumePos = audio.currentTime > 2 ? audio.currentTime : 0
        console.warn(`[stall] audio frozen at ${audio.currentTime.toFixed(1)}s — re-fetching track (retry ${_stallRetries}/${STALL_MAX_RETRIES}) (resume at ${resumePos.toFixed(1)}s)`)
        if (state.currentTrack) { playTrack(state.currentTrack, resumePos, true).finally(() => { _retryInFlight = false }) }
      } else {
        console.warn(`[stall] audio frozen at ${audio.currentTime.toFixed(1)}s — max retries, skipping to next`)
        _stallRetries = 0
        playNext()
      }
    }
  }, 1000)
}

// After resuming from pause, a DRM/MSE pipeline can stay wedged (state says
// playing but the playhead never advances). A single micro-seek un-sticks it far
// faster than waiting for the stall watchdog to re-fetch the whole track.
function _nudgeResumeIfStuck() {
  const startPos = audio.currentTime
  setTimeout(() => {
    if (audio.paused) return
    if (audio.currentTime > startPos + 0.01) return // advancing → nothing to do
    try { audio.currentTime = Math.max(0, startPos - 0.05) } catch (_) {}
    audio.play().catch(() => {})
  }, 900)
}

function _stopStallWatchdog() {
  if (_stallWatchdog) { clearInterval(_stallWatchdog); _stallWatchdog = null }
}

// --- Named audio event listeners (must be named so we can detach/re-attach on element swap) ---

function _onAudioEnded() {
  console.log('[audio] ended event fired')
  // Skip if the shared <audio> has no src (playTrack cleared it — e.g. the DRM/vjs
  // path drives its own element — so this isn't a real end of an <audio> track).
  if (!audio.getAttribute('src')) return
  if (_advancingToNext) return            // timeupdate failsafe already handling it
  _advancingToNext = true
  console.log('[audio] ended — advancing to next track')
  playNext()
}

function _onLoadedMetadata() {
  const apiDur = state.currentTrack?.duration ? state.currentTrack.duration / 1000 : 0
  $('time-total').textContent = formatTime(apiDur > 0 ? apiDur : audio.duration)
}

let _nextStreamPreResolved = false
let _streamCacheRefreshed = false
function _onTimeUpdatePrefetch() {
  const dur = audio.duration
  if (!isFinite(dur) || dur <= 0) return
  const remaining = dur - audio.currentTime
  // Re-check pre-resolved CDN URLs 2 min before end (or halfway for short tracks).
  // If a URL expired since the initial pre-resolve, this re-warms the cache in time.
  const refreshAt = Math.min(120, dur * 0.5)
  if (remaining < refreshAt && remaining > refreshAt - 2 && !_streamCacheRefreshed) {
    _streamCacheRefreshed = true
    _preResolveNextStreams(2)
  }
  // Prefetch v2 metadata for next track 30s before end
  if (remaining < 30 && remaining > 28) {
    prefetchNextTracks(1)
  }
  // Trigger gapless pre-buffer ~10s before end
  if (remaining < 10 && remaining > 8 && !_preBuffer.loading && !_preBuffer.ready && !_preBuffer.failed) {
    _startPreBuffer()
  }
  // Save position every 10 seconds during playback
  if (!audio.paused && Date.now() - _lastStateSaveAt > 10_000) {
    saveQueueState()
  }
  // Failsafe: if we're within 0.1s of the end and playback stalled, advance
  // Only trigger if audio has actually ended (readyState indicates end or waiting)
  if (remaining < 0.1 && !audio.paused && !_advancingToNext && audio.currentTime > 0) {
    _advancingToNext = true
    console.log('[audio] timeupdate at end — advancing to next track')
    playNext()
  }
}

function _onAudioError() {
  // playTrack() sets audio.src = '' to reset — ignore the resulting error event.
  // In Electron, audio.src (property) resolves '' to the page URL, so check the attribute instead.
  if (!audio.getAttribute('src')) return
  const err = audio.error
  console.warn(`[audio] error event — code=${err?.code} message=${err?.message} retries=${_stallRetries}/${STALL_MAX_RETRIES}`)
  _stopStallWatchdog()

  // For decode errors (code 3), try to skip back 2 seconds instead of refetching
  if (err?.code === 3 && _stallRetries >= 1) {
    console.warn('[audio] decode error — attempting to skip before corrupted section')
    _stallRetries = 0
    const skipPos = Math.max(0, audio.currentTime - 2)
    // Try to skip before the corrupted section
    audio.currentTime = skipPos
    audio.play().catch(e => {
      console.warn('[audio] skip failed, moving to next track:', e)
      playNext()
    })
    return
  }

  if (_stallRetries >= STALL_MAX_RETRIES) {
    console.warn('[audio] max retries reached on audio error — skipping to next')
    _stallRetries = 0
    playNext()
  } else if (state.currentTrack && !_retryInFlight) {
    _stallRetries++
    _retryInFlight = true
    const resumePos = audio.currentTime > 2 ? audio.currentTime : 0
    console.warn(`[audio] re-fetching track (retry ${_stallRetries}/${STALL_MAX_RETRIES}) (resume at ${resumePos.toFixed(1)}s)`)
    playTrack(state.currentTrack, resumePos).finally(() => { _retryInFlight = false })
  }
}

function _attachAudioListeners(el) {
  el.addEventListener('timeupdate', updateProgress)
  el.addEventListener('timeupdate', _onTimeUpdatePrefetch)
  el.addEventListener('ended', _onAudioEnded)
  el.addEventListener('loadedmetadata', _onLoadedMetadata)
  el.addEventListener('error', _onAudioError)
}

function _detachAudioListeners(el) {
  el.removeEventListener('timeupdate', updateProgress)
  el.removeEventListener('timeupdate', _onTimeUpdatePrefetch)
  el.removeEventListener('ended', _onAudioEnded)
  el.removeEventListener('loadedmetadata', _onLoadedMetadata)
  el.removeEventListener('error', _onAudioError)
}

// --- Gapless pre-buffer logic ---

function _cancelPreBuffer() {
  _preBuffer.failed = false
  _preBuffer.trackId = null
  _preBuffer.ready = false
  _preBuffer.loading = false
  if (hlsNext) { hlsNext.destroy(); hlsNext = null }
  const el = (audio.id === 'audio') ? $('audio-next') : $('audio')
  if (el) { el.pause(); el.removeAttribute('src'); el.load() }
}

async function _startPreBuffer() {
  const nextIdx = state.queueIndex + 1
  const nextTrack = state.currentQueue[nextIdx]
  if (!nextTrack) return
  if (state.repeat === 'one') return

  _preBuffer.loading = true
  _preBuffer.trackId = null
  _preBuffer.ready = false

  try {
    // Ensure v2 metadata
    let track = nextTrack
    if (!track.title || !bestTranscodingUrl(track)) {
      track = await getTrackWithTranscodings(track)
      if (state.currentQueue[nextIdx] === nextTrack) state.currentQueue[nextIdx] = track
    }

    const rawUrl = bestTranscodingUrl(track) ?? track.stream_url
    if (!rawUrl) { _preBuffer.loading = false; return }

    // Resolve CDN stream URL (uses 2-min cache)
    let streamUrl
    if (isElectron && api.resolveStreamUrl) {
      streamUrl = await api.resolveStreamUrl(rawUrl)
    } else if (rawUrl.includes('api-v2.soundcloud.com')) {
      const resolved = await api.nextPage(`${rawUrl}?client_id=${SC_CLIENT_ID}`)
      streamUrl = resolved.url ?? rawUrl
    } else {
      streamUrl = rawUrl
    }

    const token = isElectron ? null : localStorage.getItem('sc_token')
    const finalUrl = token ? `${streamUrl}?oauth_token=${token}` : streamUrl

    // Load into the "next" audio element
    const audioNext = (audio.id === 'audio') ? $('audio-next') : $('audio')
    audioNext.volume = audio.volume

    if (hlsNext) { hlsNext.destroy(); hlsNext = null }

    if (isHlsUrl(finalUrl) && typeof Hls !== 'undefined' && Hls.isSupported()) {
      await new Promise((resolve, reject) => {
        hlsNext = new Hls({
          enableWorker: false,
          fragLoadingMaxRetry: 2,
          manifestLoadingMaxRetry: 2,
          levelLoadingMaxRetry: 2,
        })
        hlsNext.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) reject(new Error(`HLS pre-buffer: ${data.type}`))
        })
        hlsNext.loadSource(finalUrl)
        hlsNext.attachMedia(audioNext)
        hlsNext.on(Hls.Events.MANIFEST_PARSED, () => resolve())
      })
    } else {
      audioNext.src = finalUrl
      audioNext.preload = 'auto'
      await new Promise((resolve, reject) => {
        const onReady = () => { audioNext.removeEventListener('canplay', onReady); audioNext.removeEventListener('error', onErr); resolve() }
        const onErr = () => { audioNext.removeEventListener('canplay', onReady); audioNext.removeEventListener('error', onErr); reject(new Error('pre-buffer load error')) }
        audioNext.addEventListener('canplay', onReady)
        audioNext.addEventListener('error', onErr)
        audioNext.load()
      })
    }

    _preBuffer.trackId = track.id
    _preBuffer.ready = true
    _preBuffer.loading = false
    console.log(`[prebuf] ready: "${track.title}" pre-buffered`)
  } catch (e) {
    console.warn(`[prebuf] failed: ${e.message}`)
    _cancelPreBuffer()
    _preBuffer.failed = true
  }
}

function playAudioUrl(url, trackAuth) {
  // Tear down any previous HLS instance
  if (hls) { hls.destroy(); hls = null }
  _stopStallWatchdog()

  if (isHlsUrl(url) && typeof Hls !== 'undefined' && Hls.isSupported()) {
    const isDrm = isDrmUrl(url)
    console.log(`[hls] using hls.js (drm=${isDrm}) for: ${url.slice(0, 120)}`)
    return new Promise((resolve, reject) => {
      const hlsConfig = {
        enableWorker: false,
        fragLoadingMaxRetry: 2,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
      }

      // DRM (Widevine) EME config + license proxy lives in drm.js.
      if (isDrm) Object.assign(hlsConfig, buildDrmHlsConfig(trackAuth))

      hls = new Hls(hlsConfig)
      let started = false
      hls.on(Hls.Events.ERROR, (_e, data) => {
        console.warn(`[hls] error: type=${data.type} details=${data.details} fatal=${data.fatal}`)
        if (!data.fatal) {
          // Non-fatal errors: HLS.js retries internally, but log for debugging
          if (data.details === 'bufferStalledError') {
            console.warn('[hls] buffer stalled — stream might be stuck')
          }
          return
        }
        console.error('[hls] fatal error:', data.type, data.details)
        if (!started) {
          reject(new Error(`HLS ${data.type}`))
        } else {
          // Fatal error mid-playback (expired URL / network drop) — retry with budget
          _stopStallWatchdog()
          if (_stallRetries < STALL_MAX_RETRIES && state.currentTrack && !_retryInFlight) {
            _stallRetries++
            _retryInFlight = true
            const resumePos = audio.currentTime > 2 ? audio.currentTime : 0
            console.warn(`[hls] fatal error mid-playback, retry ${_stallRetries}/${STALL_MAX_RETRIES} (resume at ${resumePos.toFixed(1)}s)`)
            playTrack(state.currentTrack, resumePos, true).finally(() => { _retryInFlight = false })
          } else {
            console.warn('[hls] fatal error mid-playback, max retries — skipping')
            _stallRetries = 0
            playNext()
          }
        }
      })
      // HLS signals end-of-stream via BUFFER_EOS; audio.ended is unreliable for HLS
      hls.on(Hls.Events.BUFFER_EOS, () => {
        console.log('[hls] BUFFER_EOS — end of stream, waiting for audio to drain')
        // Start checking if audio has reached the end; advance as soon as it does
        let eosChecks = 0
        const eosInterval = setInterval(() => {
          eosChecks++
          const dur = audio.duration
          const atEnd = isFinite(dur) && dur > 0 && audio.currentTime >= dur - 0.5
          if (atEnd || audio.ended || audio.paused || eosChecks > 15) {
            clearInterval(eosInterval)
            console.log(`[hls] BUFFER_EOS drain done — atEnd=${atEnd} ended=${audio.ended} paused=${audio.paused} checks=${eosChecks}`)
            playNext()
          }
        }, 500)
      })
      hls.loadSource(url)
      hls.attachMedia(audio)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        audio.play().then(() => {
          started = true
          _startStallWatchdog()
          resolve()
        }).catch(reject)
      })
    })
  }

  // Standard progressive stream. A fresh audio.src starts at 0 on its own — do NOT
  // reset currentTime on loadedmetadata / post-play; those fire after the stream
  // buffers and would yank a playing track back to the start (the double-start).
  audio.src = url
  return audio.play().then(() => {
    _startStallWatchdog()
  })
}

// --- Init ---
async function init() {
  const hasPkce    = await api.auth.status()
  const hasSession = isElectron ? await api.session.has() : false
  if (hasPkce || hasSession) {
    try { await showApp() } catch (e) { console.error('[init] showApp failed:', e.message); showLogin() }
  } else {
    showLogin()
  }

  api.auth.onSuccess(async () => {
    await showApp()
  })

  api.auth.onError((msg) => {
    $('login-error').textContent = msg
    $('login-error').classList.remove('hidden')
  })

  $('btn-login')?.addEventListener('click', () => api.auth.login())
  $('btn-open-sc')?.addEventListener('click', () => {
    api.auth.login()
  })
  $('btn-logout')?.addEventListener('click', logout)
  $('btn-logout-settings')?.addEventListener('click', logout)
  $('btn-logout-dropdown')?.addEventListener('click', logout)
$('btn-search').addEventListener('click', () => {
  const input = $('search-input')
  if (!input.classList.contains('expanded')) {
    input.classList.add('expanded')
    input.focus()
  } else if (input.value.trim()) {
    doSearch()
  } else {
    input.classList.remove('expanded')
    input.blur()
  }
})
$('search-input').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch() })
$('search-input').addEventListener('input', () => {
  const hasValue = $('search-input').value.length > 0
  $('search-input').classList.toggle('has-value', hasValue)
  $('btn-search-clear').classList.toggle('visible', hasValue)
})
$('search-input').addEventListener('blur', (e) => {
  if (e.relatedTarget === $('btn-search') || e.relatedTarget === $('btn-search-clear')) return
  if (!$('search-input').value.trim()) {
    $('search-input').classList.remove('expanded', 'has-value')
    $('btn-search-clear').classList.remove('visible')
  }
})
$('btn-search-clear').addEventListener('click', () => {
  $('search-input').value = ''
  $('search-input').classList.remove('has-value')
  $('btn-search-clear').classList.remove('visible')
  $('search-input').focus()
})

  // Profile dropdown toggle
$('user-info').addEventListener('click', () => {
  const dropdown = $('profile-dropdown')
  const isOpen = !dropdown.classList.contains('hidden')
  if (!isOpen) {
    closeTrackMenu()
    closePlaylistMenu()
    toggleQueuePanel(false)
  }
  dropdown.classList.toggle('hidden', isOpen)
  $('user-info').classList.toggle('open', !isOpen)
})

    document.querySelectorAll('img').forEach(img => {
      img.addEventListener('contextmenu', event => event.preventDefault())
    });

  // Nav links (sidebar + dropdown)
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault()
      const view = link.dataset.view
      navigate(view)
    })
  })

  document.querySelector('.nav-logo').addEventListener('click', (e) => {
    e.preventDefault();
    navigate('discover');   // your view-switch function
  })

  // Back/Forward navigation buttons
  $('back-btn').addEventListener('click', () => {
    if (state.navigationIndex > 0) {
      state.navigationIndex--
      const entry = state.navigationHistory[state.navigationIndex]
      navigateToHistoryEntry(entry)
      updateBackForwardButtons()
    }
  })
  $('forward-btn').addEventListener('click', () => {
    if (state.navigationIndex < state.navigationHistory.length - 1) {
      state.navigationIndex++
      const entry = state.navigationHistory[state.navigationIndex]
      navigateToHistoryEntry(entry)
      updateBackForwardButtons()
    }
  })

  // Player controls
  $('btn-play').addEventListener('click', togglePlay)
  $('btn-next').addEventListener('click', playNext)
  $('btn-prev').addEventListener('click', playPrev)
  $('btn-like-current').addEventListener('click', toggleLikeCurrent)
  $('player-title').addEventListener('click',  () => { if (state.currentTrack) openTrackDetail(state.currentTrack) })
  $('player-artist').addEventListener('click', () => { if (state.currentTrack?.user?.id) openUserDetail(state.currentTrack.user) })
  $('progress').addEventListener('input', seek)

  // Waveform seek (click + drag) — the canvas is the seek surface now
  const _wfCanvas = $('waveform')
  if (_wfCanvas) {
    let _wfDragging = false
    _wfCanvas.addEventListener('mousedown', e => { _wfDragging = true; _wfSeek(e.clientX) })
    window.addEventListener('mousemove', e => { if (_wfDragging) _wfSeek(e.clientX) })
    window.addEventListener('mouseup', () => { _wfDragging = false })
    window.addEventListener('resize', () => drawWaveform())
  }
  $('volume').addEventListener('input', setVolume)

  function toggleShuffle() {
    state.shuffle = !state.shuffle
    $('btn-shuffle')?.classList.toggle('active', state.shuffle)
    if (state.shuffle && state.currentQueue.length > 1) {
      // Save original order, then shuffle keeping current track at its position
      state.originalQueue = [...state.currentQueue]
      const current = state.currentQueue[state.queueIndex]
      const rest = state.currentQueue.filter((_, i) => i !== state.queueIndex)
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]]
      }
      state.currentQueue = [current, ...rest]
      state.queueIndex = 0
    } else if (!state.shuffle && state.originalQueue) {
      // Restore original order, keep current track position correct
      const currentId = state.currentTrack?.id
      state.currentQueue = state.originalQueue
      state.originalQueue = null
      const idx = currentId != null ? state.currentQueue.findIndex(t => t.id === currentId) : -1
      state.queueIndex = idx >= 0 ? idx : 0
    }
    if (!$('queue-panel')?.classList.contains('hidden')) renderQueuePanel()
  }

  $('btn-shuffle').addEventListener('click', toggleShuffle)
  $('btn-repeat').addEventListener('click', () => {
    state.repeat = state.repeat === 'none' ? 'all' : state.repeat === 'all' ? 'one' : 'none'
    $('btn-repeat').classList.toggle('active', state.repeat !== 'none')
    $('btn-repeat').title = state.repeat === 'one' ? 'Repeat one' : state.repeat === 'all' ? 'Repeat all' : 'Repeat'
  })
  $('btn-player-menu').addEventListener('click', () => {
    if (state.currentTrack) openTrackMenu($('btn-player-menu'), state.currentTrack)
  })
  $('btn-queue').addEventListener('click', () => toggleQueuePanel())
  $('btn-queue-close').addEventListener('click', () => toggleQueuePanel(false))
  $('btn-queue-clear').addEventListener('click', () => {
    state.currentQueue = []
    state.queueIndex = 0
    renderQueuePanel()
  })

  function toggleAutoplay() {
    state.autoplay = !state.autoplay
    $('btn-autoplay')?.classList.toggle('active', state.autoplay)
    if ($('btn-autoplay')) $('btn-autoplay').title = state.autoplay ? 'Autoplay: on' : 'Autoplay: off'
    // If just turned on mid-queue, drop remaining search/list tracks and
    // replace with related so the next song is actually a recommendation
    if (state.autoplay && state.currentQueue.length > state.queueIndex + 1) {
      state.currentQueue = state.currentQueue.slice(0, state.queueIndex + 1)
      refillAutoplay()
    }
  }

  $('btn-autoplay').addEventListener('click', toggleAutoplay)

  _attachAudioListeners(audio)

  // Search tabs
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'))
      tab.classList.add('active')
      doSearch(tab.dataset.kind)
    })
  })

  // Load more buttons
  $('btn-stream-more').addEventListener('click', () => loadMore('stream'))
  $('btn-likes-more').addEventListener('click', () => loadMore('likes'))

  // Infinite scroll for search results
  $('content').addEventListener('scroll', () => {
    if ($('view-search').classList.contains('hidden')) return
    const el = $('content')
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      _loadMoreSearch()
    }
  })

  // Session save — login screen
  const saveSession = async () => {
    const oauth_token = $('input-oauth').value.trim()
    const client_id = $('input-cid').value.trim()
    if (!oauth_token || !client_id) {
      const err = $('login-error')
      if (err) { err.textContent = 'Both fields are required.'; err.classList.remove('hidden') }
      return
    }
    await api.session.save({ oauth_token, client_id })
    await showApp()
  }
  $('btn-session-save').addEventListener('click', saveSession)

  // SoundCloud session save/clear in Settings → Connections tab
  $('btn-sc-session-save')?.addEventListener('click', async () => {
    const oauth_token = $('settings-sc-oauth')?.value.trim()
    const client_id = $('settings-sc-cid')?.value.trim()
    if (!oauth_token || !client_id) return
    await api.session.save({ oauth_token, client_id })
    state.sessionCreds = { oauth_token, client_id }
  })
  $('btn-sc-session-clear')?.addEventListener('click', async () => {
    await api.session.save({ oauth_token: '', client_id: '' })
    state.sessionCreds = null
    const oauthEl = $('settings-sc-oauth')
    const cidEl = $('settings-sc-cid')
    if (oauthEl) oauthEl.value = ''
    if (cidEl) cidEl.value = ''
  })

  // Session auto-extract — opens a Tuneshine-style window using the
  // persistent SC partition (independent of Firefox).
  $('btn-settings-session-extract')?.addEventListener('click', async () => {
    const btn = $('btn-settings-session-extract')
    const status = $('settings-session-status')
    btn.disabled = true
    btn.textContent = 'Opening browser…'
    if (status) { status.style.display = 'block'; status.textContent = 'Waiting for SoundCloud session…' }
    const result = await api.session.extract()
    btn.disabled = false
    btn.textContent = 'Auto-extract from browser'
    if (result?.success) {
      if (status) status.textContent = 'Session captured ✓'
      const oauthEl = $('settings-input-oauth'); const cidEl = $('settings-input-cid')
      if (oauthEl) oauthEl.value = result.oauth_token
      if (cidEl)   cidEl.value   = result.client_id
      updateAuthSettings(true, true)
    } else {
      if (status) status.textContent = 'No session captured. Log in and try again, or paste manually below.'
    }
  })

  // Session save — Settings > Connections panel
  $('btn-settings-session-save')?.addEventListener('click', async () => {
    const oauth_token = $('settings-input-oauth').value.trim()
    const client_id   = $('settings-input-cid').value.trim()
    if (!oauth_token || !client_id) return
    await api.session.save({ oauth_token, client_id })
    $('settings-input-oauth').value = ''
    $('settings-input-cid').value   = ''
    updateAuthSettings(true, true)
  })

  // PKCE login from Settings > Connections panel
  $('btn-settings-pkce-login')?.addEventListener('click', () => api.auth.login())

  // Remove V2 session from Settings > Connections panel
  $('btn-settings-session-remove')?.addEventListener('click', async () => {
    await api.session.clear()
    updateAuthSettings(await api.auth.status(), false)
  })

  // Settings panel tabs
  document.querySelectorAll('.settings-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'))
      document.querySelectorAll('.settings-tab-content').forEach(c => c.classList.remove('active'))
      tab.classList.add('active')
      const target = document.getElementById(tab.dataset.tab)
      if (target) target.classList.add('active')
    })
  })

  // Notifications toggle enables/disables sub-options
  const notifToggle = $('setting-notifications')
  if (notifToggle) notifToggle.addEventListener('change', e => {
    const types = $('notif-types')
    if (types) types.classList.toggle('disabled', !e.target.checked)
  })

  // Settings save
  const saveBtn = $('settings-save')
  if (saveBtn && isElectron && api.saveSettings) {
    saveBtn.addEventListener('click', async () => {
      const notifTypeIds = ['nowPlaying','paused','liked','unliked','verificationRequired','torStarted','torStopped','torCrashed']
      const notificationTypes = {}
      notifTypeIds.forEach(id => {
        const el = $(`notif-${id}`)
        notificationTypes[id] = el ? el.checked : true
      })
      await api.saveSettings({
        notificationsEnabled: $('setting-notifications')?.checked ?? true,
        notificationTypes,
        torEnabled:  $('setting-tor')?.checked ?? false,
        hotkeys:     _pendingHotkeys,
        discordRpc:  { enabled: $('setting-discord-rpc')?.checked ?? false },
        lastfm: {
          enabled:   $('setting-lastfm-enabled')?.checked ?? false,
          apiKey:    $('setting-lastfm-api-key')?.value.trim() ?? '',
          apiSecret: $('setting-lastfm-api-secret')?.value.trim() ?? '',
        },
        tuneshine: {
          enabled: $('setting-tuneshine-enabled')?.checked ?? false,
          devices: _tuneshinePendingDevices,
        },
      })
      const overlay = $('settings-overlay')
      if (overlay) overlay.classList.remove('open')
    })
  }

  // Settings cancel
  const cancelBtn = $('settings-cancel')
  if (cancelBtn) cancelBtn.addEventListener('click', () => {
    const overlay = $('settings-overlay')
    if (overlay) overlay.classList.remove('open')
  })

  // Close settings on backdrop click
  const settingsOverlay = $('settings-overlay')
  if (settingsOverlay) settingsOverlay.addEventListener('click', e => {
    if (e.target === settingsOverlay) settingsOverlay.classList.remove('open')
  })

  // Hotkey input capture
  document.querySelectorAll('.hotkey-input').forEach(input => {
    input.addEventListener('focus', () => {
      input.dataset.prevValue = input.value
      input.value = ''
      input.placeholder = 'Press a key…'
      input.classList.add('recording')
    })
    input.addEventListener('blur', () => {
      input.classList.remove('recording')
      input.placeholder = 'Click to set…'
      if (!input.value) input.value = input.dataset.prevValue || ''
    })
    input.addEventListener('keydown', e => {
      if (!input.classList.contains('recording')) return
      e.preventDefault(); e.stopPropagation()
      const mods = []
      if (e.ctrlKey)  mods.push('Ctrl')
      if (e.shiftKey) mods.push('Shift')
      if (e.altKey)   mods.push('Alt')
      if (e.metaKey)  mods.push('Meta')
      const mediaMap = { MediaPlayPause:'MediaPlayPause', MediaTrackNext:'MediaNextTrack', MediaTrackPrevious:'MediaPreviousTrack', MediaStop:'MediaStop' }
      let name = mediaMap[e.key] ?? e.key
      if (['Control','Shift','Alt','Meta'].includes(e.key)) return
      if (/^[a-zA-Z]$/.test(name))  name = name.toUpperCase()
      else if (name === ' ')          name = 'Space'
      else if (name === 'ArrowUp')   name = 'Up'
      else if (name === 'ArrowDown') name = 'Down'
      else if (name === 'ArrowLeft') name = 'Left'
      else if (name === 'ArrowRight')name = 'Right'
      else if (name === 'Enter')     name = 'Return'
      if (!name) return
      const accel = mediaMap[e.key] ? name : [...mods, name].join('+')
      input.value = accel
      const action = input.id.replace('hotkey-', '')
      _pendingHotkeys[action] = accel
      input.blur()
    })
  })

  // Hotkey clear buttons
  document.querySelectorAll('.hotkey-clear').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target)
      if (!input) return
      input.value = ''
      _pendingHotkeys[input.id.replace('hotkey-', '')] = ''
    })
  })

  // Tor tab wiring
  if (isElectron && api.torGetStatus) {
    // Refresh Tor UI state whenever settings panel opens
    async function torRefreshUI() {
      if (!api.torGetStatus) return
      const { installed, running } = await api.torGetStatus()
      const dlRow  = $('tor-download-row')
      const procRow = $('tor-process-row')
      const startBtn = $('tor-start-btn')
      const stopBtn  = $('tor-stop-btn')
      const runStatus = $('tor-run-status')
      if (dlRow)   dlRow.style.display   = installed ? 'none' : ''
      if (procRow) procRow.style.display = installed ? '' : 'none'
      if (startBtn)  startBtn.style.display  = running ? 'none' : ''
      if (stopBtn)   stopBtn.style.display   = running ? '' : 'none'
      if (runStatus) runStatus.textContent   = running ? '● Running' : ''
    }

    // Open settings → refresh Tor UI
    const origOpenSettings = openSettingsPanel
    window._torRefreshUI = torRefreshUI

    $('tor-download-btn')?.addEventListener('click', async () => {
      const status = $('tor-download-status')
      if (status) status.textContent = 'Downloading…'
      await api.torDownload()
      if (status) status.textContent = 'Done.'
      torRefreshUI()
    })
    $('tor-start-btn')?.addEventListener('click', async () => {
      await api.torStart()
      torRefreshUI()
    })
    $('tor-stop-btn')?.addEventListener('click', async () => {
      await api.torStop()
      torRefreshUI()
    })
    $('tor-new-identity')?.addEventListener('click', () => api.torNewIdentity())
    $('tor-open-torrc')?.addEventListener('click', async () => {
      if (api.torReadTorrc) {
        // Just open the folder via the IPC handler
        ipcRenderer?.send('tor-open-torrc-dir')
      }
    })
    $('tor-save-config')?.addEventListener('click', async () => {
      // Build torrc from exit nodes + strict nodes + bridges
      let content = ''
      const exitNodes = $('tor-exit-nodes-input')?.value.trim()
      if (exitNodes) content += `ExitNodes ${exitNodes}\n`
      const strict = $('tor-strict-nodes')?.checked
      if (strict) content += 'StrictNodes 1\n'
      const bridgeType = $('tor-bridge-type')?.value
      const bridges = $('tor-bridges-input')?.value.trim()
      if (bridgeType !== 'none' && bridges) {
        content += `UseBridges 1\nClientTransportPlugin ${bridgeType} exec <path-to-pt>\n`
        bridges.split('\n').filter(Boolean).forEach(b => { content += `Bridge ${b}\n` })
      }
      if (content) await api.torWriteTorrc(content)
    })
    $('tor-check-ip')?.addEventListener('click', async () => {
      const display = $('tor-ip-display')
      if (display) display.textContent = 'Checking…'
      try {
        const r = await fetch('https://api.ipify.org?format=json')
        const { ip } = await r.json()
        if (display) display.textContent = ip
      } catch {
        if (display) display.textContent = 'Failed'
      }
    })
    $('tor-get-bridges')?.addEventListener('click', () => {
      if (api.onOpenExternal) api.onOpenExternal('https://bridges.torproject.org/bridges?transport=obfs4')
      else window.open('https://bridges.torproject.org/bridges?transport=obfs4', '_blank')
    })
    $('tor-bridge-type')?.addEventListener('change', e => {
      const row = $('tor-bridges-row')
      if (row) row.style.display = e.target.value !== 'none' ? '' : 'none'
    })
    // Tor log events from main
    if (api.onTorLog) api.onTorLog(line => {
      const el = $('tor-log')
      if (!el) return
      const span = document.createElement('span')
      span.className = 'tor-log-line'
      if (/bootstrapped 100|ready/i.test(line))  span.classList.add('ok')
      else if (/\[warn\]/i.test(line))            span.classList.add('warn')
      else if (/\[err\]/i.test(line))             span.classList.add('error')
      else                                        span.classList.add('info')
      span.textContent = line.replace(/^\w+ \d+ [\d:.]+ /, '')
      el.appendChild(span)
      while (el.children.length > 200) el.removeChild(el.firstChild)
      el.scrollTop = el.scrollHeight
    })
    $('tor-log-clear')?.addEventListener('click', () => {
      const el = $('tor-log')
      if (el) el.innerHTML = ''
    })
    // Refresh UI when settings tab is clicked
    document.querySelector('[data-tab="tab-tor"]')?.addEventListener('click', torRefreshUI)
  }

  // Window controls
  if (isElectron && api.minimize) {
    const btnMin = $('btn-minimize')
    const btnMax = $('btn-maximize')
    const btnClose = $('btn-close')
    if (btnMin)   btnMin.addEventListener('click',   () => api.minimize())
    if (btnMax)   btnMax.addEventListener('click',   () => api.maximize())
    if (btnClose) btnClose.addEventListener('click', () => api.close())
  }

  // Settings button
  if (isElectron && api.getSettings) {
    const btnSettings = $('btn-settings')
    if (btnSettings) btnSettings.addEventListener('click', async () => {
      const s = await api.getSettings()
      openSettingsPanel(s)
    })
  }

  // Media hotkeys / tray → renderer
  if (isElectron && api.onMediaAction) {
    api.onMediaAction((payload) => {
      console.log('[UI] Media action received:', payload.action)
      switch (payload.action) {
        case 'playpause':
        case 'toggle':    togglePlay(); break
        case 'next':
          console.log('[UI] Calling playNext(), currentQueue length:', state.currentQueue.length, 'queueIndex:', state.queueIndex)
          playNext()
          break
        case 'prev':
        case 'previous':  playPrev();   break
        case 'like':      toggleLikeCurrent(); break
        case 'volume':
          // Absolute volume 0..1 from the Stream Deck dial. Route through the
          // slider + setVolume() so the UI and pre-buffer element stay in sync.
          if (typeof payload.value === 'number' && isFinite(payload.value)) {
            const v = Math.max(0, Math.min(1, payload.value))
            const slider = $('volume')
            if (slider) slider.value = String(v)
            setVolume()
            sendPlaybackState()
          }
          break
        case 'seek':
          if (typeof payload.position === 'number' && isFinite(payload.position)) {
            audio.currentTime = payload.position
          }
          break
        case 'play':
          // Play a specific track by urn, url, or id
          if (payload.urn) {
            // Extract numeric ID from urn (format: "soundcloud:tracks:123456")
            const match = payload.urn.match(/:(\d+)$/)
            if (match) {
              const trackId = parseInt(match[1], 10)
              console.log(`[command] play track ${trackId} from urn ${payload.urn}`)
              getTrackWithTranscodings({ id: trackId }).then(track => {
                state.currentQueue = [track]
                state.queueIndex = 0
                playTrack(track)
              }).catch(err => console.error('[command] failed to load track:', err))
            }
          } else if (payload.url) {
            // Resolve permalink URL
            console.log(`[command] play from url ${payload.url}`)
            resolveAndPlay(payload.url).catch(err => console.error('[command] failed to resolve url:', err))
          } else if (payload.id) {
            // Direct numeric ID
            const trackId = parseInt(payload.id, 10)
            if (!isNaN(trackId)) {
              console.log(`[command] play track ${trackId}`)
              getTrackWithTranscodings({ id: trackId }).then(track => {
                state.currentQueue = [track]
                state.queueIndex = 0
                playTrack(track)
              }).catch(err => console.error('[command] failed to load track:', err))
            }
          }
          break
        case 'shuffle':
          // Toggle shuffle
          console.log('[UI] Toggling shuffle:', !state.shuffle)
          toggleShuffle()
          sendPlaybackState()
          break
        case 'autoplay':
          // Toggle autoplay
          console.log('[UI] Toggling autoplay:', !state.autoplay)
          toggleAutoplay()
          sendPlaybackState()
          break
        case 'repeat':
          // Toggle repeat (none -> all -> one -> none)
          console.log('[UI] Toggling repeat from:', state.repeat)
          $('btn-repeat')?.click()
          sendPlaybackState()
          break
        case 'playIndex':
          // Play track at specific queue index
          if (typeof payload.index === 'number' && payload.index >= 0 && payload.index < state.currentQueue.length) {
            console.log('[UI] Playing queue index:', payload.index)
            state.queueIndex = payload.index
            playTrack(state.currentQueue[payload.index])
          } else {
            console.error('[UI] Invalid queue index:', payload.index, 'queue length:', state.currentQueue.length)
          }
          break
        case 'playPlaylist':
          // Play entire playlist from track 1
          if (typeof payload.id === 'number') {
            console.log('[UI] Playing playlist:', payload.id)
            api.playlists.get(payload.id).then(playlist => {
              if (playlist && playlist.tracks && playlist.tracks.length > 0) {
                state.currentQueue = playlist.tracks
                state.queueIndex = 0
                playTrack(playlist.tracks[0])
              } else {
                console.error('[UI] Playlist has no tracks:', playlist)
              }
            }).catch(err => console.error('[UI] Failed to load playlist:', err))
          } else {
            console.error('[UI] Invalid playlist id:', payload.id)
          }
          break
        case 'playQueue':
          // Replace queue with provided URNs and play first track
          if (Array.isArray(payload.urns) && payload.urns.length > 0) {
            console.log('[UI] Playing queue with', payload.urns.length, 'tracks')
            // Extract track IDs from URNs (format: "soundcloud:tracks:123456")
            const trackIds = payload.urns.map(urn => {
              const match = urn.match(/:(\d+)$/)
              return match ? parseInt(match[1], 10) : null
            }).filter(id => id !== null)

            if (trackIds.length > 0) {
              // Load all tracks
              Promise.all(trackIds.map(id => getTrackWithTranscodings({ id })))
                .then(tracks => {
                  state.currentQueue = tracks
                  state.queueIndex = 0
                  playTrack(tracks[0])
                })
                .catch(err => console.error('[UI] Failed to load queue tracks:', err))
            } else {
              console.error('[UI] No valid track IDs in URNs:', payload.urns)
            }
          } else {
            console.error('[UI] Invalid urns array:', payload.urns)
          }
          break
      }
    })
  }

  // Restore last-used theme on startup (must be registered early before the event fires)
  if (isElectron && api.onApplyTheme) {
    api.onApplyTheme(({ cssContent, path }) => {
      injectCss(cssContent)
      _activeThemePath = path || null
    })
  }
  if (isElectron && api.onClearTheme) {
    api.onClearTheme(() => clearTheme())
  }
}

function updateAuthSettings(hasPkce, hasSession) {
  $('sc-add-session')?.classList.toggle('hidden', !(hasPkce && !hasSession))
  $('sc-add-pkce')?.classList.toggle('hidden', !(!hasPkce && hasSession))
  $('sc-both-connected')?.classList.toggle('hidden', !(hasPkce && hasSession))
}

async function showApp() {
  $('screen-login').classList.add('hidden')
  $('screen-app').classList.remove('hidden')
  $('player-bar').classList.remove('hidden')

  if (isElectron) {
    const cfg = await api.config()
    SC_CLIENT_ID = cfg.clientId
    const hasPkce    = await api.auth.status()
    const hasSession = await api.session.has()
    if (!hasPkce && !hasSession) { showLogin(); return }
    updateAuthSettings(hasPkce, hasSession)
  }

// NEW:
let me = null
try { me = await api.me() } catch (e) { console.warn('[showApp] api.me() failed:', e.message) }
if (me) {
  $('user-name').textContent = me.username
  if (me.avatar_url) $('user-avatar').src = artwork(me.avatar_url, 't50x50')
  const statsEl = $('user-stats')
  if (statsEl) {
    const fmt = n => n >= 1e6 ? (n/1e6).toFixed(1)+'M' : n >= 1e3 ? (n/1e3).toFixed(1)+'K' : String(n ?? 0)
    statsEl.innerHTML =
      `<span>${fmt(me.followers_count)} followers</span>` +
      `<span>${fmt(me.followings_count)} following</span>` +
      `<span>${fmt(me.track_count)} tracks</span>`
    statsEl.classList.remove('hidden')
    statsEl.style.display = 'flex'
  }
  state.isGoPlus = !!(me.creator_subscription?.product?.id?.includes('pro') || me.subscription?.product?.id?.includes('go'))

  // Populate dropdown username and badge
  $('dropdown-username').textContent = me.username
  const badge = $('dropdown-badge')
  if (state.isGoPlus) {
    badge.textContent = 'Go+'
    badge.className = 'badge-goplus'
  } else {
    badge.textContent = 'Free'
    badge.className = 'badge-free'
  }
}

	  function updateGreeting() {
	  const periodEl = document.getElementById('greeting-period')
	  const nameEl   = document.getElementById('greeting-name')
	  if (!periodEl || !nameEl) return
	
	  const h = new Date().getHours()
	  periodEl.textContent =
	    h < 5  ? 'night'    :
	    h < 12 ? 'morning'  :
	    h < 18 ? 'afternoon': 'evening'
	
	  // Pull first name from the logged-in user object (adjust the path
	  // to match your state — common ones below):
	  const username = state.me?.username
	              ?? state.user?.username
	              ?? state.currentUser?.username
	              ?? 'there'
	  nameEl.textContent = me.username
	}
	updateGreeting()
  
  // Load session credentials for DRM license requests
  if (isElectron && api.session?.get) {
    state.sessionCreds = await api.session.get().catch(() => null)
  }

  await loadLikedIds()
  await restoreQueueState()

  if (isElectron && api.getLastTheme) {
    api.getLastTheme().then(result => {
      if (result) {
        injectCss(result.cssContent)
        _activeThemePath = result.path || null
      }
    })
  }

  navigate('discover')
}

function showLogin() {
  $('screen-login').classList.remove('hidden')
  $('screen-app').classList.add('hidden')
  $('player-bar').classList.add('hidden')
}

async function logout() {
  api.auth.logout()
  state.currentTrack = null
  state.likedIds.clear()
  _cancelPreBuffer()
  if (hls) { hls.destroy(); hls = null }
  audio.pause()
  audio.src = ''
  showLogin()
}

async function loadLikedIds() {
  try {
    const result = await api.likes.tracks(200)
    state.likedIds = new Set(result.collection.map(t => t.id))
  } catch { /* non-fatal */ }
}

// --- Navigation ---
function navigateToHistoryEntry(entry) {
  // Handle user detail pages stored as "user:ID"
  if (entry.startsWith('user:')) {
    const userId = entry.substring(5)
    api.get(`https://api.soundcloud.com/users/${userId}`)
      .then(user => openUserDetail(user, true))
      .catch(e => {
        console.error('[nav] Failed to load user:', e)
        navigate('discover', true)
      })
  }
  // Handle playlist detail pages stored as "playlist:ID"
  else if (entry.startsWith('playlist:')) {
    const playlistId = entry.substring(9)
    api.get(`https://api.soundcloud.com/playlists/${playlistId}`)
      .then(playlist => openDetail(playlist, true))
      .catch(e => {
        console.error('[nav] Failed to load playlist:', e)
        navigate('playlists', true)
      })
  }
  // Handle track detail pages stored as "track:ID"
  else if (entry.startsWith('track:')) {
    const trackId = entry.substring(6)
    api.get(`https://api.soundcloud.com/tracks/${trackId}`)
      .then(track => openDetail(track, true))
      .catch(e => {
        console.error('[nav] Failed to load track:', e)
        navigate('discover', true)
      })
  }
  else {
    // Regular view navigation
    navigate(entry, true)
  }
}

function navigate(view, skipHistory = false) {
  console.log(`[nav] → ${view}`)

  // Close search box when navigating
  const searchInput = $('search-input')
  if (searchInput) {
    searchInput.classList.remove('expanded', 'has-value')
    searchInput.value = ''
    $('btn-search-clear').classList.remove('visible')
  }

  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'))
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'))
  document.querySelectorAll('#sidebar .nav-link').forEach(link => {link.classList.toggle('active', link.dataset.view === view);});
  
  const el = $(`view-${view}`)
  if (el) el.classList.remove('hidden')
  document.querySelector(`[data-view="${view}"]`)?.classList.add('active')

  // Track navigation history (unless this is a back/forward navigation)
  if (!skipHistory) {
    // Remove any forward history when navigating to a new page
    state.navigationHistory = state.navigationHistory.slice(0, state.navigationIndex + 1)
    state.navigationHistory.push(view)
    state.navigationIndex = state.navigationHistory.length - 1
    updateBackForwardButtons()
  }

  switch (view) {
    case 'discover': loadDiscover(); break
    case 'stream': loadStream(); break
    case 'likes': loadLikes(); break
    case 'playlists': loadPlaylists(); break
    case 'radio': renderRadioView(); break
    case 'history': loadHistory(); break
    case 'profile': loadProfile(); break
    case 'stations': loadStations(); break
    case 'following': loadFollowing(); break
    case 'who-to-follow': loadWhoToFollow(); break
    case 'detail': break // openDetail() populates this view directly
  }
}

function updateBackForwardButtons() {
  const backBtn = $('back-btn')
  const forwardBtn = $('forward-btn')
  if (backBtn) backBtn.disabled = state.navigationIndex <= 0
  if (forwardBtn) forwardBtn.disabled = state.navigationIndex >= state.navigationHistory.length - 1
}

// --- Loaders ---
async function loadDiscover() {
  const content = $('discover-content')
  content.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const [mixed, history] = await Promise.all([
      api.discover.mixed(10),
      api.discover.playHistory(10),
    ])
    content.innerHTML = ''

    // Recently Played
    if (history?.collection?.length) {
      const items = history.collection
        .map(ctx => ctx.system_playlist ?? ctx.playlist ?? ctx.station)
        .filter(Boolean)
      content.appendChild(makeShelf('Recently Played', items,
        (item) => resolveAndPlay(item.permalink_url ?? item.urn),
        (item) => openDetail(item)
      ))
    }

    // Mixed / More sections
for (const section of (mixed?.collection ?? [])) {
  if (!section.items?.collection?.length) continue
  // Skip — already rendered from playHistory above
  if (section.title === 'Recently Played') continue
  if (section.tracking_feature_name === 'recently-played') continue
  content.appendChild(makeShelf(section.title, section.items.collection,
    (item) => resolveAndPlay(item.permalink_url),
    (item) => openDetail(item)
  ))
}
  } catch (e) {
    content.innerHTML = `<p class="error">Failed to load: ${e.message}</p>`
  }
}

function makeShelf(title, items, onPlayItem, onDetailItem) {
  const section = document.createElement('div')
  section.className = 'discover-section'
  const h2 = document.createElement('h2')
  h2.textContent = title
  section.appendChild(h2)

  const wrap = document.createElement('div')
  wrap.className = 'shelf-wrap'

  const btnPrev = document.createElement('button')
  btnPrev.className = 'shelf-arrow'
  btnPrev.innerHTML = '&#8249;'
  btnPrev.setAttribute('data-hidden', '')

  const shelf = document.createElement('div')
  shelf.className = 'shelf'
  items.forEach(item => shelf.appendChild(makeShelfCard(
    item,
    () => onPlayItem(item),
    onDetailItem ? () => onDetailItem(item) : null
  )))

  const btnNext = document.createElement('button')
  btnNext.className = 'shelf-arrow'
  btnNext.innerHTML = '&#8250;'

  const updateArrows = () => {
    const atStart = shelf.scrollLeft <= 2
    const atEnd   = shelf.scrollLeft >= shelf.scrollWidth - shelf.clientWidth - 2
    if (atStart) { btnPrev.setAttribute('data-hidden', '') } else { btnPrev.removeAttribute('data-hidden') }
    if (atEnd)   { btnNext.setAttribute('data-hidden', '') } else { btnNext.removeAttribute('data-hidden') }
  }

  btnPrev.addEventListener('click', () => { shelf.scrollBy({ left: -280, behavior: 'smooth' }) })
  btnNext.addEventListener('click', () => { shelf.scrollBy({ left: 280,  behavior: 'smooth' }) })
  shelf.addEventListener('scroll', updateArrows)
  // Initial state: check if scrollable at all
  requestAnimationFrame(updateArrows)

  wrap.appendChild(btnPrev)
  wrap.appendChild(shelf)
  wrap.appendChild(btnNext)
  section.appendChild(wrap)
  return section
}

function makeShelfCard(item, onPlay, onDetail) {
  // TEMP: debug missing artwork
  if (!item.artwork_url && !item.calculated_artwork_url) {
    console.log('[shelf-card] no artwork — title:', item.title, 'kind:', item.kind, 'keys:', Object.keys(item).join(','))
    console.log('[shelf-card] raw JSON:', JSON.stringify(item, null, 2))
  }
  const card = document.createElement('div')
  card.className = 'shelf-card group relative cursor-pointer rounded-xl overflow-hidden bg-base-200 hover:bg-base-300 transition-colors'
  const art = artwork(
  item.artwork_url 
  ?? item.calculated_artwork_url 
  ?? item.tracks?.[0]?.artwork_url 
  ?? item.user?.avatar_url
)
  card.innerHTML = `
    <div class="shelf-card-art relative aspect-square overflow-hidden">
      <img alt="" class="w-full h-full object-cover" />
      <button class="shelf-card-play btn btn-primary btn-circle btn-sm absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity shadow-lg" title="Play">&#9654;</button>
    </div>
    <div class="shelf-card-info p-2 flex items-start gap-1">
      <div class="flex-1 min-w-0">
        <div class="shelf-card-title text-sm font-semibold truncate">${esc(item.title ?? item.short_title ?? '')}</div>
        <div class="shelf-card-sub text-xs text-base-content/60 truncate mt-0.5">${esc(item.short_description ?? item.description ?? '')}</div>
      </div>
      <button class="btn-copy-link btn title="Copy link"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></button>
    </div>
  `
const img = card.querySelector('img')
  if (art) {
    img.src = art
    let retried = false
    img.addEventListener('error', () => {
      if (!retried) {
        retried = true
        setTimeout(() => { img.src = art + (art.includes('?') ? '&' : '?') + '_r=' + Date.now() }, 500)
      } else {
        img.src = DEFAULT_ART
      }
    })
  } else {
    img.src = DEFAULT_ART
  }
card.querySelector('.shelf-card-play').addEventListener('click', (e) => {
    e.stopPropagation()
    onPlay()
  })
  card.querySelector('.btn-copy-link').addEventListener('click', (e) => {
    e.stopPropagation()
    copyLink(item.permalink_url ?? item.urn, e.currentTarget)
  })
  card.addEventListener('click', () => {
    if (onDetail) onDetail()
    else onPlay()
  })
  return card
}

async function resolveAndPlay(url) {
  if (!url) return
  console.log(`[resolve] ${url}`)
  try {
    const result = await api.nextPage(
      `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(url)}&client_id=${SC_CLIENT_ID}`
    )
    console.log(`[resolve] kind=${result.kind ?? '?'} tracks=${result.tracks?.length ?? 0} collection=${result.collection?.length ?? 0}`)
    let tracks = result.tracks ?? result.collection ?? []

    if (!tracks.length && result.tracks_uri) {
      console.log(`[resolve] fetching tracks_uri…`)
      const tr = await api.nextPage(`${result.tracks_uri}?client_id=${SC_CLIENT_ID}&limit=20`)
      tracks = tr.collection ?? tr.tracks ?? []
      console.log(`[resolve] tracks_uri → ${tracks.length} tracks`)
    }

    if (tracks.length) {
      const stubCount = tracks.filter(t => !t.title).length
      console.log(`[resolve] queue ${tracks.length} tracks (${stubCount} stubs)`)
      if (stubCount > 0) {
        tracks = await resolveStubTracks(tracks)
        console.log(`[resolve] resolved ${tracks.length} tracks — setting queue`)
      }
      if (!tracks.length) { console.warn(`[resolve] no playable tracks after stub resolution`); return }
      state.currentQueue = tracks
      state.queueIndex = 0
      prefetchNextTracks(5, 0)
      playTrack(tracks[0])
    } else {
      console.warn(`[resolve] no playable tracks found`)
    }
  } catch (e) {
    console.error('[resolve] error:', e)
  }
}

async function loadStream() {
  const list = $('stream-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.stream(30)
    list.innerHTML = ''
    const tracks = result.collection
      .filter(item => item.origin && (item.type === 'track' || item.type?.startsWith('track')))
      .map(item => item.origin)
    state.lists.stream = tracks
    renderTracks(tracks, list, tracks)
    state.nextHrefs.stream = result.next_href
    toggleMoreBtn('btn-stream-more', !!result.next_href)
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load feed: ${e.message}</p>`
  }
}

async function loadLikes() {
  const list = $('likes-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.likes.tracks(50)
    list.innerHTML = ''
    state.lists.likes = result.collection
    renderTracks(result.collection, list, result.collection)
    state.nextHrefs.likes = result.next_href
    toggleMoreBtn('btn-likes-more', !!result.next_href)
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load likes: ${e.message}</p>`
  }
}

async function loadPlaylists() {
  const list = $('playlists-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.playlists.list()
    list.innerHTML = ''

    // "New Playlist" card
    const addCard = document.createElement('div')
    addCard.className = 'playlist-card group relative cursor-pointer rounded-xl overflow-hidden bg-base-200 hover:bg-base-300 transition-colors'
    addCard.innerHTML = `
      <div class="playlist-card-art relative aspect-square overflow-hidden flex items-center justify-center bg-base-300">
        <span style="font-size:40px;opacity:0.4">+</span>
      </div>
      <div class="playlist-info p-2">
        <div class="playlist-title text-sm font-semibold truncate">New Playlist</div>
      </div>
    `
    addCard.addEventListener('click', () => openPlaylistModal({ mode: 'create' }))
    list.appendChild(addCard)

    const playlists = Array.isArray(result) ? result : result.collection ?? []
    playlists.forEach(pl => list.appendChild(makePlaylistCard(pl)))
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load playlists: ${e.message}</p>`
  }
}

// --- Playlist create/edit modal ---
let _playlistModalMode = 'create'
let _playlistModalId = null
let _playlistModalCallback = null
let _playlistModalTrackIds = []

function openPlaylistModal(opts = {}) {
  _playlistModalMode = opts.mode || 'create'
  _playlistModalId = opts.id || null
  _playlistModalCallback = opts.onCreated || null
  _playlistModalTrackIds = opts.trackIds || []

  $('playlist-modal-title').textContent = _playlistModalMode === 'edit' ? 'Edit Playlist' : 'Create Playlist'
  $('playlist-modal-name').value = opts.title || ''
  $('playlist-modal-public').checked = opts.isPublic || false
  $('playlist-modal-submit').textContent = _playlistModalMode === 'edit' ? 'Save' : 'Create'

  const overlay = $('playlist-modal-overlay')
  if (overlay) overlay.classList.add('open')
  setTimeout(() => $('playlist-modal-name').focus(), 50)
}

function closePlaylistModal() {
  const overlay = $('playlist-modal-overlay')
  if (overlay) overlay.classList.remove('open')
  _playlistModalCallback = null
  _playlistModalTrackIds = []
}

$('playlist-modal-cancel').addEventListener('click', closePlaylistModal)
$('playlist-modal-overlay').addEventListener('click', e => {
  if (e.target === $('playlist-modal-overlay')) closePlaylistModal()
})
$('playlist-modal-name').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('playlist-modal-submit').click()
})
$('playlist-modal-submit').addEventListener('click', async () => {
  const title = $('playlist-modal-name').value.trim()
  if (!title) return
  const isPublic = $('playlist-modal-public').checked
  $('playlist-modal-submit').disabled = true
  try {
    if (_playlistModalMode === 'create') {
      const newPl = await api.playlists.create(title, [], isPublic)
      if (_playlistModalTrackIds.length > 0) {
        const trackObjs = _playlistModalTrackIds.map(id => ({ id }))
        await api.playlists.update(newPl.id, { tracks: trackObjs })
        showToast(`Playlist "${title}" created & track added`)
      } else {
        showToast(`Playlist "${title}" created`)
      }
      const cb = _playlistModalCallback
      closePlaylistModal()
      if (cb) cb(newPl)
      // Refresh playlists view if visible
      if (!$('view-playlists').classList.contains('hidden')) loadPlaylists()
    } else {
      await api.playlists.update(_playlistModalId, { title, sharing: isPublic ? 'public' : 'private' })
      showToast(`Playlist renamed to "${title}"`)
      closePlaylistModal()
      if (!$('view-playlists').classList.contains('hidden')) loadPlaylists()
    }
  } catch (e) {
    showToast('Failed: ' + e.message, 'error')
  } finally {
    $('playlist-modal-submit').disabled = false
  }
})

async function loadHistory() {
  const list = $('history-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.history(50)
    list.innerHTML = ''
    const tracks = result.collection ?? []
    if (!tracks.length) {
      list.innerHTML = '<p style="color:var(--text2);padding:8px">No uploaded tracks yet.</p>'
      return
    }
    renderTracks(tracks, list)
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load tracks: ${e.message}</p>`
  }
}

async function loadProfile() {
  const el = $('profile-content')
  el.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const me = await api.me()
    el.innerHTML = ''

    const header = document.createElement('div')
    header.style.cssText = 'display:flex;align-items:center;gap:16px;margin-bottom:24px'
    const img = document.createElement('img')
    img.style.cssText = 'width:80px;height:80px;border-radius:50%;object-fit:cover;background:var(--bg3)'
    if (me.avatar_url) {
      img.src = artwork(me.avatar_url, 't200x200')
      img.addEventListener('error', () => { img.style.visibility = 'hidden' })
    }
    const info = document.createElement('div')
    info.innerHTML = `
      <div style="font-size:20px;font-weight:700">${esc(me.username)}</div>
      <div style="color:var(--text2);font-size:13px;margin-top:4px">${me.followers_count ?? 0} followers · ${me.followings_count ?? 0} following · ${me.track_count ?? 0} tracks</div>
    `
    header.appendChild(img)
    header.appendChild(info)
    el.appendChild(header)
  } catch (e) {
    el.innerHTML = `<p class="error">Failed to load profile: ${e.message}</p>`
  }
}

async function loadStations() {
  const list = $('stations-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.stations.list()
    list.innerHTML = ''
    const stations = (result.collection ?? []).map(item => item.system_playlist ?? item).filter(Boolean)
    if (!stations.length) {
      list.innerHTML = '<p style="color:var(--text2);padding:8px">No stations available.</p>'
      return
    }
    stations.forEach(s => list.appendChild(makeStationCard(s)))
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load stations: ${e.message}</p>`
  }
}

async function loadFollowing() {
  const list = $('following-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.users.followings()
    list.innerHTML = ''
    const users = result.collection ?? (Array.isArray(result) ? result : [])
    if (!users.length) {
      list.innerHTML = '<p style="color:var(--text2);padding:8px">Not following anyone yet.</p>'
      return
    }
    users.forEach(u => list.appendChild(makeUserItem(u)))
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load: ${e.message}</p>`
  }
}

async function loadWhoToFollow() {
  const list = $('who-list')
  list.innerHTML = '<p class="loading">Loading...</p>'
  try {
    const result = await api.suggestedUsers()
    list.innerHTML = ''
    const users = (result.collection ?? []).map(item => item.user ?? item).filter(Boolean)
    if (!users.length) {
      list.innerHTML = '<p style="color:var(--text2);padding:8px">No suggestions available.</p>'
      return
    }
    users.forEach(u => list.appendChild(makeUserItem(u)))
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load suggestions: ${e.message}</p>`
  }
}

async function loadMore(view) {
  const href = state.nextHrefs[view]
  if (!href) return
  const list = $(view === 'stream' ? 'stream-list' : 'likes-list')
  const result = await api.nextPage(href)
  const tracks = view === 'stream'
    ? (result.collection ?? []).filter(i => i.track).map(i => i.track)
    : (result.collection ?? [])
  // Extend the shared backing queue so a click resolves to the right absolute
  // index across paginated batches (renderTracks derives baseIdx from this array).
  const fullQueue = state.lists[view] ?? (state.lists[view] = [])
  fullQueue.push(...tracks)
  renderTracks(tracks, list, fullQueue)
  state.nextHrefs[view] = result.next_href
  toggleMoreBtn(view === 'stream' ? 'btn-stream-more' : 'btn-likes-more', !!result.next_href)
}

let _searchNextHref = null
let _searchKind = null
let _searchLoadingMore = false
let _searchQuery = ''

async function doSearch(kind = null) {
  // Tab clicks re-run doSearch, but navigate('search') below clears the search
  // box — so fall back to the last query instead of bailing on an empty input
  // (that empty-query bail is why switching tabs did nothing).
  const query = $('search-input').value.trim() || _searchQuery
  if (!query) return
  _searchQuery = query

  if (!kind) kind = document.querySelector('.tab.active')?.dataset.kind ?? 'tracks'
  _searchKind = kind
  _searchNextHref = null

  navigate('search')
  const list = $('search-results')
  list.innerHTML = '<p class="loading">Searching...</p>'
  list.classList.toggle('playlist-grid', kind === 'playlists' || kind === 'albums')
  try {
    const result = await api.search(query, kind)
    list.innerHTML = ''
    _searchNextHref = result.next_href ?? null
    _appendSearchResults(result.collection, kind, list)
  } catch (e) {
    list.innerHTML = `<p class="error">Search failed: ${e.message}</p>`
  }
}

function _appendSearchResults(items, kind, list) {
  if (kind === 'tracks') {
    items.forEach((track, i) => {
      if (!bestTranscodingUrl(track) && !needsDrm(track)) {
        getTrackWithTranscodings(track).then(full => { items[i] = full })
      }
    })
    items.forEach((track, i) => {
      list.appendChild(makeTrackItem(track, () => {
        state.currentQueue = items
        state.queueIndex = i
        playTrack(state.currentQueue[i]) // use pre-fetched version if ready
      }))
    })
  } else if (kind === 'playlists' || kind === 'albums') {
    items.forEach(pl => list.appendChild(makePlaylistCard(pl)))
  } else {
    items.forEach(u => list.appendChild(makeUserItem(u)))
  }
}

async function _loadMoreSearch() {
  if (!_searchNextHref || _searchLoadingMore) return
  _searchLoadingMore = true
  try {
    const result = await api.nextPage(_searchNextHref)
    _searchNextHref = result.next_href ?? null
    const list = $('search-results')
    _appendSearchResults(result.collection ?? [], _searchKind, list)
  } catch (e) {
    console.warn('[search] load more failed:', e.message)
  } finally {
    _searchLoadingMore = false
  }
}

// --- Renderers ---
function renderTracks(tracks, container, queueRef) {
  if (!tracks?.length) {
    container.innerHTML = '<p style="color:var(--text2);padding:8px">Nothing here yet.</p>'
    return
  }
  const queue = queueRef ?? tracks
  // Base index of this batch within the full queue (for load-more pagination)
  const baseIdx = queueRef ? Math.max(0, queue.indexOf(tracks[0])) : 0
  // Pre-fetch v2 metadata in the background for tracks that are missing transcodings.
  tracks.forEach((track, i) => {
    if (!bestTranscodingUrl(track) && !needsDrm(track)) {
      getTrackWithTranscodings(track).then(full => {
        tracks[i] = full
        queue[baseIdx + i] = full  // keep shared queue in sync
      })
    }
  })
  tracks.forEach((track, i) => {
    container.appendChild(makeTrackItem(track, () => {
      state.currentQueue = queue
      state.queueIndex = baseIdx + i
      playTrack(state.currentQueue[state.queueIndex])
    }))
  })
}

function makeTrackItem(track, onClick) {
  const div = document.createElement('div')
  div.className = 'track-item group flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-base-200 cursor-pointer transition-colors'
  div.dataset.id = track.id

const liked = state.likedIds.has(track.id)
const dur = track.duration ? formatTime(track.duration / 1000) : ''
const isStub = !track.title
const goPlus = !isStub && isTrackGoPlus(track)

  div.innerHTML = `
    <img class="track-artwork w-10 h-10 rounded object-cover shrink-0" alt="" loading="lazy" />
    <div class="track-info flex-1 min-w-0">
      <div class="track-title text-sm font-medium truncate${isStub ? ' opacity-50 animate-pulse' : ''}">${isStub ? 'Loading\u2026' : esc(track.title)}${goPlus ? ' <span class="go-badge">GO+</span>' : ''}</div>
      <div class="track-artist text-xs text-base-content/60 truncate">${esc(track.user?.username ?? '')}</div>
    </div>
    <div class="track-actions">
      <span class="track-duration">${dur}</span>
      <button class="btn-like${liked ? ' liked' : ''}" data-id="${track.id}" title="Like">${liked ? '&#9829;' : '&#9825;'}</button>
      <button class="btn-track-menu" title="More">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="2.5"/>
          <circle cx="12" cy="12" r="2.5"/>
          <circle cx="19" cy="12" r="2.5"/>
        </svg>
      </button>
    </div>
  `
  const img = div.querySelector('.track-artwork')
  const art = artwork(track.artwork_url, 't67x67')
  if (art) {
    img.src = art
    img.addEventListener('error', () => { img.style.visibility = 'hidden' })
  } else {
    img.style.visibility = 'hidden'
  }

  // Mutable reference so menu/click closures always use the latest track object
  let currentTrack = track

  div.addEventListener('click', e => {
    if (!e.target.closest('.btn-like') && !e.target.closest('.btn-track-menu')) onClick()
  })
  div.querySelector('.btn-track-menu').addEventListener('click', (e) => {
    e.stopPropagation()
    openTrackMenu(e.currentTarget, currentTrack)
  })
  div.querySelector('.btn-like').addEventListener('click', (e) => {
    e.stopPropagation()
    toggleLike(currentTrack.id, div.querySelector('.btn-like'))
  })

 	  // Stub tracks: fetch full info and update the rendered row
	  if (isStub && track.id) {
	    getTrackWithTranscodings(track).then(full => {
	      currentTrack = full
	      const idx = state.currentQueue.indexOf(track)
	      if (idx !== -1) state.currentQueue[idx] = full
	      const newArt = artwork(full.artwork_url, 't67x67')
	      if (newArt) { img.src = newArt; img.style.visibility = '' }
	      const titleEl = div.querySelector('.track-title')
	      titleEl.textContent = full.title ?? `Track ${track.id}`
	      titleEl.classList.remove('stub-loading')
	      div.querySelector('.track-artist').textContent = full.user?.username ?? ''
	      div.querySelector('.track-duration').textContent = full.duration ? formatTime(full.duration / 1000) : ''
	      // Insert the GO+ badge now that monetization_model is known.
	      if (!div.querySelector('.go-plus-badge') && isGoPlusOnly(full)) {
	        const badge = document.createElement('span')
	        badge.className = 'go-plus-badge'
	        badge.textContent = 'GO+'
	        div.querySelector('.track-duration').before(badge)
	      }
	    }).catch(() => {
	      div.querySelector('.track-title').textContent = `Track ${track.id}`
	    })
	  } else if (!isStub && track.id && !bestTranscodingUrl(track)) {
	    // Non-stub track from v1 API (has title but no v2 transcodings/monetization data).
	    // Fetch v2 data in background to get Go+ badge info.
	    getTrackWithTranscodings(track ).then(full => {
	      currentTrack = full
	      const idx = state.currentQueue.indexOf(track)
	      if (idx !== -1) state.currentQueue[idx] = full
	      if (!div.querySelector('.go-plus-badge') && isGoPlusOnly(full)) {
	        const badge = document.createElement('span')
	        badge.className = 'go-plus-badge'
	        badge.textContent = 'GO+'
	        div.querySelector('.track-duration').before(badge)
	      }
	    }).catch(() => {})
	  }
	
	  return div
	}

function makePlaylistCard(pl) {
  const div = document.createElement('div')
  div.className = 'playlist-card group relative cursor-pointer rounded-xl overflow-hidden bg-base-200 hover:bg-base-300 transition-colors'
  const art = artwork(pl.artwork_url ?? pl.calculated_artwork_url ?? pl.tracks?.[0]?.artwork_url ?? pl.user?.avatar_url)
  div.innerHTML = `
    <div class="playlist-card-art relative aspect-square overflow-hidden">
      <img class="playlist-artwork w-full h-full object-cover" alt="" loading="lazy" />
      <button class="playlist-card-play btn btn-primary btn-circle btn-sm absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity shadow-lg" title="Play">&#9654;</button>
    </div>
    <div class="playlist-info p-2 flex items-start gap-1">
      <div class="flex-1 min-w-0">
        <div class="playlist-title">${esc(pl.title)}</div>
        <div class="playlist-count">${pl.track_count ?? 0} tracks</div>
      </div>
      <button class="btn-playlist-menu" title="More">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="2.5"/>
          <circle cx="12" cy="12" r="2.5"/>
          <circle cx="19" cy="12" r="2.5"/>
        </svg>
      </button>
      <button class="btn-copy-link btn btn-ghost btn-xs btn-square opacity-0 group-hover:opacity-100 shrink-0 mt-0.5" title="Copy link"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></button>
    </div>
  `
  const img = div.querySelector('img')
  if (art) {
    img.src = art
    img.addEventListener('error', () => { img.style.visibility = 'hidden' })
  } else {
    img.style.visibility = 'hidden'
  }
  div.querySelector('.playlist-card-play').addEventListener('click', async (e) => {
    e.stopPropagation()
    console.log(`[queue] loading playlist "${pl.title}" (id=${pl.id})`)
    const full = await api.playlists.get(pl.id)
    if (!full?.tracks?.length) { console.warn('[queue] playlist has no tracks'); return }
    const total = full.tracks.length
    const stubCount = full.tracks.filter(t => !t.title).length
    console.log(`[queue] ${total} tracks total, ${stubCount} stubs to resolve`)
    const tracks = await resolveStubTracks(full.tracks)
    console.log(`[queue] resolved ${tracks.length}/${total} tracks — setting queue`)
    if (!tracks.length) return
    state.currentQueue = tracks
    state.queueIndex = 0
    playTrack(tracks[0])
  })
  div.querySelector('.btn-playlist-menu').addEventListener('click', (e) => {
    e.stopPropagation()
    openPlaylistMenu(e.currentTarget, pl, div)
  })
  div.querySelector('.btn-copy-link').addEventListener('click', (e) => {
    e.stopPropagation()
    copyLink(pl.permalink_url, e.currentTarget)
  })
  div.addEventListener('click', () => openDetail(pl))
  return div
}

function makeStationCard(station) {
  const div = document.createElement('div')
  div.className = 'station-card group relative cursor-pointer rounded-xl overflow-hidden bg-base-200 hover:bg-base-300 transition-colors'
  div.innerHTML = `
    <img class="station-artwork w-full aspect-square object-cover" alt="" loading="lazy" />
    <div class="station-title text-xs font-medium truncate px-2 py-1.5 flex items-center gap-1">
      <span class="flex-1 min-w-0 truncate">${esc(station.title ?? station.short_title ?? '')}</span>
      <button class="btn-copy-link btn btn-ghost btn-xs btn-square opacity-0 group-hover:opacity-100 shrink-0" title="Copy link"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></button>
    </div>
  `
  const img = div.querySelector('img')
  const art = artwork(station.artwork_url)
  if (art) {
    img.src = art
    img.addEventListener('error', () => { img.style.visibility = 'hidden' })
  } else {
    img.style.visibility = 'hidden'
  }
    div.querySelector('.btn-copy-link').addEventListener('click', (e) => {
    e.stopPropagation()
    copyLink(station.permalink_url ?? station.urn, e.currentTarget)
  })
  div.addEventListener('click', () => resolveAndPlay(station.permalink_url))
  return div
}

function makeUserItem(user) {
  const div = document.createElement('div')
  div.className = 'track-item group flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-base-200 cursor-pointer transition-colors'
  const art = artwork(user.avatar_url, 't67x67')
  div.innerHTML = `
    <img class="track-artwork w-10 h-10 rounded-full object-cover shrink-0" src="${art}" alt="" loading="lazy" />
    <div class="track-info flex-1 min-w-0">
      <div class="track-title text-sm font-medium truncate">${esc(user.username)}</div>
      <div class="track-artist text-xs text-base-content/60">${user.followers_count ?? 0} followers</div>
    </div>
    <button class="btn-copy-link btn btn-ghost btn-xs btn-square opacity-0 group-hover:opacity-100" title="Copy link"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></button>
  `
  div.querySelector('.btn-copy-link').addEventListener('click', (e) => {
    e.stopPropagation()
    copyLink(user.permalink_url, e.currentTarget)
  })
  div.addEventListener('click', () => openUserDetail(user))
  return div
}

// --- Playback ---
async function playTrack(track, seekTo = 0, forceFresh = false) {
  // Capture and immediately clear pendingSeek so a stale value can never
  // bleed into a user-initiated play if a retry was superseded mid-flight.
  const _seekTo = seekTo || state.pendingSeek
  state.pendingSeek = 0

  const myToken = ++state.playingToken
  _advancingToNext = false
  // Cancel any pending gapless pre-buffer — user picked a specific track
  _cancelPreBuffer()
  _streamCacheRefreshed = false
  _nextStreamPreResolved = false
  console.log(`[play] token=${myToken} — "${track.title ?? `stub:${track.id}`}" (policy=${track.policy ?? '?'})`)

  if (hls) { hls.destroy(); hls = null }
  destroyDrmPlayer()
  audio.pause()
  audio.src = ''
  audio.currentTime = 0

  if (track.duration) $('time-total').textContent = formatTime(track.duration / 1000)

  if (!track.title || (!bestTranscodingUrl(track) && !needsDrm(track))) {
    console.log(`[play] token=${myToken} — awaiting v2 for ${track.id}`)
    const t0 = Date.now()
    track = await getTrackWithTranscodings(track.title ? track : { ...track })
    console.log(`[play] token=${myToken} — v2 ready in ${Date.now() - t0}ms`)
    if (myToken !== state.playingToken) { console.log(`[play] token=${myToken} superseded, bailing`); return }
  }

  state.currentTrack = track

  $('player-artwork').src = artwork(track.artwork_url) || DEFAULT_ART
  $('player-title').textContent = track.title ?? ''
  $('player-artist').textContent = track.user?.username ?? ''
  titleSongArtist(track)
  $('player-bar').classList.remove('hidden')
  loadWaveform(track)

  // Go+ warning
  const goWarning = $('player-go-warning')
  if (goWarning) goWarning.classList.toggle('hidden', !(track.policy === 'SNIP' && !state.isGoPlus))

  const liked = state.likedIds.has(track.id)
  $('btn-like-current').innerHTML = liked ? '&#9829;' : '&#9825;'
  $('btn-like-current').classList.toggle('liked', liked)

  document.querySelectorAll('.track-item').forEach(el => {
    el.classList.toggle('playing', Number(el.dataset.id) === track.id)
  })

  if (!$('queue-panel').classList.contains('hidden')) renderQueuePanel()

  // DRM path: MONETIZE tracks with encrypted transcodings → Video.js + EME
  if (isElectron && needsDrm(track) && api.resolveDrmStream) {
    const encrypted = bestEncryptedTranscoding(track)
    if (!encrypted) {
      console.warn(`[play] token=${myToken} — MONETIZE track but no encrypted transcodings`)
      if (myToken === state.playingToken) playNext()
      return
    }
    console.log(`[play] token=${myToken} — DRM path: ${encrypted.format.protocol} / ${encrypted.format.mime_type}`)
    const t1 = Date.now()
    let drmInfo
    try {
      drmInfo = await api.resolveDrmStream(encrypted.url, track.track_authorization)
    } catch (e) {
      console.warn(`[play] token=${myToken} — DRM stream resolve failed: ${e.message}`)
      if (myToken === state.playingToken) { playNext() }
      return
    }
    console.log(`[play] token=${myToken} — DRM resolved in ${Date.now() - t1}ms`)
    console.log(`[play] Full manifest URL: ${drmInfo.url}`)
    if (myToken !== state.playingToken) { console.log(`[play] token=${myToken} superseded after DRM resolve, bailing`); return }

    audio.volume = parseFloat($('volume').value)
    const playErr = await playDrmAudio(drmInfo.url, drmInfo.licenseAuthToken).then(() => null).catch(e => e)
    if (playErr) {
      console.warn(`[play] token=${myToken} — DRM play failed: ${playErr.message}`)
      if (myToken === state.playingToken) {
        if (!forceFresh) {
          console.warn(`[play] re-resolving DRM fresh and retrying "${track.title}"`)
          playTrack(track, _seekTo, true)
        } else {
          playNext()
        }
      }
      return
    }

    // New tracks already start at 0 (fresh source); only apply an explicit resume.
    // Forcing currentTime=0 on a delay yanks a buffering stream back to the start
    // ~2s in — the "double start" stutter.
    if (_seekTo > 0) audio.currentTime = _seekTo
    setPlayerPlaying(true)
    console.log(`[play] token=${myToken} — playing DRM "${track.title}"`)
    saveQueueState()
    sendPlaybackState()
    prefetchNextTracks(3)
    _preResolveNextStreams(2)
    return
  }

  // Non-DRM path: progressive or plain HLS
  const rawUrl = bestTranscodingUrl(track) ?? track.stream_url
  if (!rawUrl) { console.warn(`[play] token=${myToken} — no stream URL for "${track.title}"`); return }

  // Resolve the CDN stream URL.  resolveStreamUrl already handles 429 backoff
  // internally, so if it throws the URL is genuinely unresolvable — do NOT
  // cascade into playNext() which would fire more requests and make 429 worse.
  let streamUrl
  const t1 = Date.now()
  console.log(`[play] token=${myToken} — resolving stream URL…`)
  try {
    if (isElectron && api.resolveStreamUrl) {
      streamUrl = await api.resolveStreamUrl(rawUrl, forceFresh)
    } else if (rawUrl.includes('api-v2.soundcloud.com')) {
      const resolved = await api.nextPage(`${rawUrl}?client_id=${SC_CLIENT_ID}`)
      streamUrl = resolved.url ?? rawUrl
    } else {
      streamUrl = rawUrl
    }
  } catch (e) {
    console.warn(`[play] token=${myToken} — stream resolve failed: ${e.message}`)
    // Do NOT call playNext() — that would cascade 429s through the entire queue.
    // Just stop and let the user manually retry or skip.
    return
  }
  console.log(`[play] token=${myToken} — stream resolved in ${Date.now() - t1}ms`)

  if (myToken !== state.playingToken) { console.log(`[play] token=${myToken} superseded after stream resolve, bailing`); return }

  const token = isElectron ? null : localStorage.getItem('sc_token')
  const finalUrl = token ? `${streamUrl}?oauth_token=${token}` : streamUrl
  audio.volume = parseFloat($('volume').value)

  const playErr = await playAudioUrl(finalUrl, track.track_authorization).then(() => null).catch(e => e)
  if (playErr) {
    console.warn(`[play] token=${myToken} — audio.play() failed (${track.policy ?? 'unknown policy'}): ${playErr.message}`)
    if (myToken === state.playingToken) {
      if (!forceFresh) {
        // Likely a stale/expired CDN URL (404). Re-resolve a FRESH one and retry
        // once before skipping — a dead cached URL is the usual 404-and-skip cause.
        console.warn(`[play] re-resolving fresh and retrying "${track.title}"`)
        playTrack(track, _seekTo, true)
      } else {
        console.warn(`[play] skipping unplayable track "${track.title}" (failed after fresh retry)`)
        playNext()
      }
    }
    return
  }

  if (_seekTo > 0) audio.currentTime = _seekTo
  setPlayerPlaying(true)
  console.log(`[play] token=${myToken} — playing "${track.title}"`)
  saveQueueState()
  sendPlaybackState()
  prefetchNextTracks(3)
}

function togglePlay() {
  // If nothing's playing and nothing's in state, do nothing
  if (!state.currentTrack) return

  // Video.js DRM path plays a dedicated element that the shared <audio> can't
  // reach — pause/resume the Video.js player directly instead.
  if (typeof vjsPlayer !== 'undefined' && vjsPlayer && needsDrm(state.currentTrack)) {
    if (vjsPlayer.paused()) {
      vjsPlayer.play()
      setPlayerPlaying(true)
    } else {
      vjsPlayer.pause()
      setPlayerPlaying(false)
    }
    sendPlaybackState()
    return
  }

  // Audio element is the source of truth for the non-DRM paths.
  // hls.js attaches to this shared <audio>; the DRM (Video.js) path uses its own
  // hidden <video> and is resumed by the togglePlay branch above.
  // readyState 0 means no media data — only then do we need to (re)start
  if (audio.readyState === 0) {
    const savedPos = audio.currentTime > 2 ? audio.currentTime : 0
    playTrack(state.currentTrack, savedPos)
    return
  }
  
  if (audio.paused) {
    audio.play().catch(err => console.warn('[play] resume failed:', err.message))
    setPlayerPlaying(true)
    _nudgeResumeIfStuck()   // un-stick a wedged DRM/MSE pipeline on resume
  } else {
    audio.pause()
    setPlayerPlaying(false)
  }
  sendPlaybackState()
}

async function playNext() {
  if (!state.currentQueue.length) return
  if (state.repeat === 'one') {
    audio.currentTime = 0
    audio.play()
    setPlayerPlaying(true)
    _advancingToNext = false   // clear the guard so the next loop can advance again
    _startStallWatchdog()      // keep stall protection alive across the repeat
    return
  }
  state.queueIndex++
  if ((state.radio.active || state.autoplay) && state.queueIndex >= state.currentQueue.length) {
    const lenBefore = state.currentQueue.length
    await refillAutoplay()
    // If refill added nothing, stop rather than wrapping
    if (state.currentQueue.length <= lenBefore) return
  }
  if (state.repeat === 'all' && state.queueIndex >= state.currentQueue.length) {
    state.queueIndex = 0
  } else if (state.queueIndex >= state.currentQueue.length) {
    state.queueIndex = state.currentQueue.length - 1
    return
  }

  const nextTrack = state.currentQueue[state.queueIndex]

  // === GAPLESS FAST PATH ===
  if (_preBuffer.ready && _preBuffer.trackId === nextTrack?.id) {
    console.log(`[prebuf] FAST SWAP: "${nextTrack.title}"`)

    // Tear down current playback
    _stopStallWatchdog()
    if (hls) { hls.destroy(); hls = null }
    const oldAudio = audio
    _detachAudioListeners(oldAudio)
    oldAudio.pause()
    oldAudio.removeAttribute('src')
    oldAudio.load()

    // Swap: the pre-buffered element becomes the active one
    const audioNext = (oldAudio.id === 'audio') ? $('audio-next') : $('audio')
    oldAudio.id = 'audio-next'
    audioNext.id = 'audio'
    audio = audioNext

    // Promote hlsNext → hls
    hls = hlsNext
    hlsNext = null

    // Re-attach listeners to the new active element
    _attachAudioListeners(audio)

    // Update state and UI
    state.currentTrack = nextTrack
    $('player-artwork').src = artwork(nextTrack.artwork_url) || DEFAULT_ART
    $('player-title').textContent = nextTrack.title ?? ''
    $('player-artist').textContent = nextTrack.user?.username ?? ''
    titleSongArtist(nextTrack)
    loadWaveform(nextTrack)
    $('player-bar').classList.remove('hidden')
    const goWarning = $('player-go-warning')
    if (goWarning) goWarning.classList.toggle('hidden', !(nextTrack.policy === 'SNIP' && !state.isGoPlus))
    const liked = state.likedIds.has(nextTrack.id)
    $('btn-like-current').innerHTML = liked ? '&#9829;' : '&#9825;'
    $('btn-like-current').classList.toggle('liked', liked)
    document.querySelectorAll('.track-item').forEach(el => {
      el.classList.toggle('playing', Number(el.dataset.id) === nextTrack.id)
    })
    if (!$('queue-panel').classList.contains('hidden')) renderQueuePanel()

    // Play the pre-buffered audio
    audio.volume = parseFloat($('volume').value)
    try {
      await audio.play()
      _startStallWatchdog()
      setPlayerPlaying(true)
    } catch (e) {
      console.warn(`[prebuf] play failed: ${e.message} — falling back to playTrack`)
      _cancelPreBuffer()
      playTrack(nextTrack)
      return
    }

    // Reset pre-buffer state
    _preBuffer.trackId = null
    _preBuffer.ready = false
    _preBuffer.loading = false
    _preBuffer.failed = false
    _streamCacheRefreshed = false
    _nextStreamPreResolved = false
    _advancingToNext = false

    _stallRetries = 0
    saveQueueState()
    sendPlaybackState()
    prefetchNextTracks(3)
    _preResolveNextStreams(2)
    return
  }

  // === NORMAL PATH ===
  _cancelPreBuffer()
  playTrack(nextTrack)
}

function playPrev() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return }
  if (!state.currentQueue.length) return
  state.queueIndex = (state.queueIndex - 1 + state.currentQueue.length) % state.currentQueue.length
  playTrack(state.currentQueue[state.queueIndex])
}

function formatCount(n) {
  if (!n) return '0'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.0', '') + 'M'
  if (n >= 1_000)     return (n / 1_000).toFixed(1).replace('.0', '') + 'K'
  return String(n)
}

async function openTrackDetail(track) {
  if (!track) return
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'))
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'))
  $('view-detail').classList.remove('hidden')

  $('detail-type').textContent = 'track'
  $('detail-title').textContent = track.title ?? ''

  const sub = $('detail-sub')
  sub.textContent = track.user?.username ?? ''
  sub.className = track.user?.id ? 'text-sm text-base-content/50 mb-4 cursor-pointer hover:underline' : 'text-sm text-base-content/50 mb-4'
  sub.onclick = track.user?.id ? () => openUserDetail(track.user) : null

  const artEl = $('detail-artwork')
  artEl.classList.remove('rounded-full')
  artEl.src = artwork(track.artwork_url) || DEFAULT_ART
  artEl.style.visibility = ''
  artEl.onerror = () => { artEl.src = DEFAULT_ART }

  const playBtn = $('detail-play-all')
  playBtn.classList.remove('hidden')
  playBtn.innerHTML = '&#9654; Play'
  playBtn.onclick = () => playTrack(track)
  const copyBtn = $('detail-copy-link')
  copyBtn.classList.remove('hidden')
  copyBtn.onclick = () => copyLink(track.permalink_url, copyBtn)

  $('detail-load-more').classList.add('hidden')

  const list = $('detail-list')
  list.innerHTML = '<p class="loading">Loading comments...</p>'

  try {
    const result = await api.nextPage(
      `https://api-v2.soundcloud.com/tracks/${track.id}/comments?client_id=${SC_CLIENT_ID}&limit=25&threaded=1&filter_replies=1`
    )
    const commentList = result.collection ?? []

    list.innerHTML = ''

    // Stats
    const stats = [
      track.playback_count ? formatCount(track.playback_count) + ' plays' : '',
      track.likes_count    ? formatCount(track.likes_count)    + ' likes' : '',
      track.comment_count  ? formatCount(track.comment_count)  + ' comments' : '',
    ].filter(Boolean).join(' · ')
    if (stats) {
      const el = document.createElement('p')
      el.className = 'track-detail-stats'
      el.textContent = stats
      list.appendChild(el)
    }

    if (track.description) {
      const el = document.createElement('p')
      el.className = 'track-detail-desc'
      el.textContent = track.description
      list.appendChild(el)
    }

    const hdr = document.createElement('p')
    hdr.className = 'comments-header'
    hdr.textContent = `Comments${track.comment_count ? ` (${formatCount(track.comment_count)})` : ''}`
    list.appendChild(hdr)

    // Comment form
    let replyTimestamp = null
    const form = document.createElement('div')
    form.className = 'comment-form'
    form.innerHTML = `
      <input type="text" class="comment-input" placeholder="Write a comment..." />
      <button class="comment-submit btn btn-primary btn-xs">Post</button>
    `
    list.appendChild(form)
    const commentInput = form.querySelector('.comment-input')
    const commentSubmitBtn = form.querySelector('.comment-submit')

    commentSubmitBtn.addEventListener('click', async () => {
      const body = commentInput.value.trim()
      if (!body) return
      commentSubmitBtn.disabled = true
      try {
        const newComment = await api.comments.post(track.id, body, replyTimestamp ?? undefined)
        const div = document.createElement('div')
        div.className = 'comment-item'
        const ts = newComment.timestamp != null ? formatTime(newComment.timestamp / 1000) : ''
        div.innerHTML = `
          <img class="comment-avatar" src="${esc(artwork(newComment.user?.avatar_url, 't50x50') || DEFAULT_ART)}" alt="" />
          <div class="comment-body">
            <div class="comment-user">
              ${esc(newComment.user?.username ?? '')}${ts ? `<span class="comment-ts">${ts}</span>` : ''}
              <button class="comment-reply-btn">Reply</button>
            </div>
            <div class="comment-text">${esc(newComment.body ?? '')}</div>
          </div>
        `
        div.querySelector('.comment-reply-btn').addEventListener('click', () => {
          commentInput.value = `@${newComment.user?.username ?? ''} `
          replyTimestamp = newComment.timestamp ?? null
          commentInput.focus()
        })
        form.after(div)
        commentInput.value = ''
        replyTimestamp = null
        showToast('Comment posted')
      } catch (e) {
        showToast('Failed to post comment', 'error')
      } finally {
        commentSubmitBtn.disabled = false
      }
    })
    commentInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commentSubmitBtn.click() }
    })

    if (commentList.length) {
      commentList.forEach(c => {
        const div = document.createElement('div')
        div.className = 'comment-item'
        const ts = c.timestamp != null ? formatTime(c.timestamp / 1000) : ''
        div.innerHTML = `
          <img class="comment-avatar" src="${esc(artwork(c.user?.avatar_url, 't50x50') || DEFAULT_ART)}" alt="" />
          <div class="comment-body">
            <div class="comment-user">
              ${esc(c.user?.username ?? '')}${ts ? `<span class="comment-ts">${ts}</span>` : ''}
              <button class="comment-reply-btn">Reply</button>
            </div>
            <div class="comment-text">${esc(c.body ?? '')}</div>
          </div>
        `
        div.querySelector('.comment-reply-btn').addEventListener('click', () => {
          commentInput.value = `@${c.user?.username ?? ''} `
          replyTimestamp = c.timestamp ?? null
          commentInput.focus()
        })
        list.appendChild(div)
      })
    } else {
      const el = document.createElement('p')
      el.className = 'loading'
      el.textContent = 'No comments yet.'
      list.appendChild(el)
    }
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load: ${e.message}</p>`
  }
}

async function openUserDetail(user, skipHistory = false) {
  if (!user?.id) return

  // Close search box when opening user detail
  const searchInput = $('search-input')
  if (searchInput) {
    searchInput.classList.remove('expanded', 'has-value')
    searchInput.value = ''
    $('btn-search-clear').classList.remove('visible')
  }

  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'))
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'))
  $('view-detail').classList.remove('hidden')

  // Track in navigation history (unless this is from back/forward navigation)
  if (!skipHistory) {
    state.navigationHistory = state.navigationHistory.slice(0, state.navigationIndex + 1)
    state.navigationHistory.push(`user:${user.id}`)
    state.navigationIndex = state.navigationHistory.length - 1
    updateBackForwardButtons()
  }

  $('detail-type').textContent = 'artist'
  $('detail-title').textContent = user.username ?? ''

  const sub = $('detail-sub')
  sub.textContent = 'Loading...'
  sub.className = 'text-sm text-base-content/50 mb-4'
  sub.onclick = null

  const artEl = $('detail-artwork')
  artEl.classList.add('rounded-full')
  artEl.src = artwork(user.avatar_url, 't200x200') || DEFAULT_ART
  artEl.style.visibility = ''
  artEl.onerror = () => { artEl.src = DEFAULT_ART }

  const playBtn = $('detail-play-all')
  playBtn.classList.add('hidden')
  const copyBtnUser = $('detail-copy-link')
  copyBtnUser.classList.remove('hidden')
  copyBtnUser.onclick = () => copyLink(user.permalink_url, copyBtnUser)
  $('detail-load-more').classList.add('hidden')

  const list = $('detail-list')
  list.innerHTML = '<p class="loading">Loading...</p>'

  let fullUser
  try {
    fullUser = await api.nextPage(
      `https://api-v2.soundcloud.com/users/${user.id}?client_id=${SC_CLIENT_ID}`
    )
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load user: ${e.message}</p>`
    return
  }

  sub.textContent = [
    fullUser.followers_count ? formatCount(fullUser.followers_count) + ' followers' : '',
    fullUser.track_count     ? formatCount(fullUser.track_count)     + ' tracks'    : '',
  ].filter(Boolean).join(' · ')

  const id  = user.id
  const cid = `client_id=${SC_CLIENT_ID}`
  const col = (r) => r.collection ?? (Array.isArray(r) ? r : [])

  const USER_TABS = [
    {
      label: 'Popular',
      fetch: () => api.nextPage(`https://api-v2.soundcloud.com/users/${id}/toptracks?${cid}&limit=20&linked_partitioning=1`).then(col),
    },
    {
      label: 'Tracks',
      fetch: () => api.nextPage(`https://api.soundcloud.com/users/${id}/tracks`).then(col),
    },
    {
      label: 'Reposts',
      isReposts: true,
      fetch: async () => {
        const [tr, pl] = await Promise.allSettled([
          api.nextPage(`https://api.soundcloud.com/users/${id}/reposts/tracks`).then(col),
          api.nextPage(`https://api.soundcloud.com/users/${id}/reposts/playlists`).then(col),
        ])
        return {
          tracks:      tr.status === 'fulfilled' ? tr.value : [],
          playlists:   pl.status === 'fulfilled' ? pl.value : [],
          trackErr:    tr.status === 'rejected'  ? tr.reason.message : null,
          playlistErr: pl.status === 'rejected'  ? pl.reason.message : null,
        }
      },
    },
    {
      label: 'Albums',
      fetch: () => api.nextPage(`https://api-v2.soundcloud.com/users/${id}/albums?${cid}&limit=20&linked_partitioning=1`).then(col),
      isPlaylists: true,
    },
    {
      label: 'Playlists',
      fetch: () => api.nextPage(`https://api-v2.soundcloud.com/users/${id}/playlists_without_albums?${cid}&limit=20&linked_partitioning=1`).then(col),
      isPlaylists: true,
    },
    {
      label: 'Likes',
      fetch: () => api.nextPage(`https://api.soundcloud.com/users/${id}/likes/tracks`).then(col),
    },
    {
      label: 'Spotlight',
      fetch: () => api.nextPage(`https://api-v2.soundcloud.com/users/${id}/spotlight?${cid}`)
        .then(r => col(r).map(i => i.track ?? (i.kind === 'track' ? i : null)).filter(Boolean)),
    },
  ]

  list.innerHTML = ''

  if (fullUser.description) {
    const el = document.createElement('p')
    el.className = 'track-detail-desc'
    el.textContent = fullUser.description
    list.appendChild(el)
  }

  // Tab bar
  const tabBar = document.createElement('div')
  tabBar.className = 'user-detail-tabs'
  const tabContent = document.createElement('div')
  tabContent.className = 'user-detail-tab-content'
  list.appendChild(tabBar)
  list.appendChild(tabContent)

  async function loadTab(tab, btn) {
    tabBar.querySelectorAll('.user-tab-btn').forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
    btn.textContent = tab.label + ' …'
    tabContent.innerHTML = '<p class="loading">Loading...</p>'
    playBtn.classList.add('hidden')

    try {
      const result = await tab.fetch()
      tabContent.innerHTML = ''

      if (tab.isReposts) {
        const { tracks, playlists, trackErr, playlistErr } = result
        const total = tracks.length + playlists.length
        btn.textContent = `${tab.label} (${total})`

        // Track reposts section
        const trackHdr = document.createElement('p')
        trackHdr.className = 'comments-header'
        trackHdr.textContent = `Reposted Tracks (${tracks.length})`
        tabContent.appendChild(trackHdr)
        if (trackErr) {
          tabContent.appendChild(Object.assign(document.createElement('p'), { className: 'error', textContent: trackErr }))
        } else if (tracks.length) {
          renderTracks(tracks, tabContent)
          playBtn.classList.remove('hidden')
          playBtn.innerHTML = '&#9654; Play All'
          // Only touch the queue when the user actually plays — merely VIEWING an
          // artist page must not clobber the current queue.
          playBtn.onclick = () => {
            state.currentQueue = tracks
            state.queueIndex = 0
            prefetchNextTracks(5, 0)
            playTrack(tracks[0])
          }
        } else {
          tabContent.appendChild(Object.assign(document.createElement('p'), { className: 'loading', textContent: 'No reposted tracks.' }))
        }

        // Playlist reposts section
        const plHdr = document.createElement('p')
        plHdr.className = 'comments-header'
        plHdr.style.marginTop = '20px'
        plHdr.textContent = `Reposted Playlists (${playlists.length})`
        tabContent.appendChild(plHdr)
        if (playlistErr) {
          tabContent.appendChild(Object.assign(document.createElement('p'), { className: 'error', textContent: playlistErr }))
        } else if (playlists.length) {
          const grid = document.createElement('div')
          grid.className = 'playlist-list'
          playlists.forEach(pl => grid.appendChild(makePlaylistCard(pl)))
          tabContent.appendChild(grid)
        } else {
          tabContent.appendChild(Object.assign(document.createElement('p'), { className: 'loading', textContent: 'No reposted playlists.' }))
        }
        return
      }

      const items = result
      btn.textContent = tab.label + (items.length ? ` (${items.length})` : ' (0)')

      if (!items.length) {
        tabContent.innerHTML = '<p class="loading">No results.</p>'
        return
      }

      if (tab.isPlaylists) {
        const grid = document.createElement('div')
        grid.className = 'playlist-list'
        items.forEach(pl => grid.appendChild(makePlaylistCard(pl)))
        tabContent.appendChild(grid)
      } else {
        renderTracks(items, tabContent)
        playBtn.classList.remove('hidden')
        playBtn.innerHTML = '&#9654; Play All'
        // Only touch the queue when the user actually plays.
        playBtn.onclick = () => {
          state.currentQueue = items
          state.queueIndex = 0
          prefetchNextTracks(5, 0)
          playTrack(items[0])
        }
      }
    } catch (e) {
      btn.textContent = tab.label + ' ✕'
      tabContent.innerHTML = `<p class="error">${e.message}</p>`
    }
  }

  USER_TABS.forEach((tab, i) => {
    const btn = document.createElement('button')
    btn.className = 'user-tab-btn'
    btn.textContent = tab.label
    btn.addEventListener('click', () => loadTab(tab, btn))
    tabBar.appendChild(btn)
    // Auto-load first tab
    if (i === 0) loadTab(tab, btn)
  })
}

async function openDetail(item, skipHistory = false) {
  // Navigate to detail view without triggering a loader
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'))
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'))
  $('view-detail').classList.remove('hidden')

  // Track in navigation history
  if (!skipHistory && item.id) {
    const kind = item.kind ?? (item.tracks ? 'playlist' : 'track')
    state.navigationHistory = state.navigationHistory.slice(0, state.navigationIndex + 1)
    state.navigationHistory.push(`${kind}:${item.id}`)
    state.navigationIndex = state.navigationHistory.length - 1
    updateBackForwardButtons()
  }

  // Fill header
  $('detail-type').textContent = item.kind ?? (item.tracks ? 'playlist' : '')
  $('detail-title').textContent = item.title ?? item.short_title ?? ''
  $('detail-sub').textContent = item.user?.username ?? item.short_description ?? ''

  const artUrl = item.artwork_url ?? item.calculated_artwork_url ?? item.tracks?.[0]?.artwork_url ?? item.user?.avatar_url
  const artEl = $('detail-artwork')
  if (artUrl) {
    artEl.src = artwork(artUrl)
    artEl.onerror = () => { artEl.style.visibility = 'hidden' }
    artEl.style.visibility = ''
  } else {
    artEl.style.visibility = 'hidden'
  }

  const list = $('detail-list')
  list.innerHTML = '<p class="loading">Loading tracks...</p>'
  $('detail-load-more').classList.add('hidden')

  let tracks = []
  let nextHref = null
  try {
    // If playlist already has full tracks embedded, use them directly
    if (item.tracks?.length && item.tracks[0].title) {
      tracks = item.tracks
    } else {
      const url = item.permalink_url ?? item.urn
      if (!url) throw new Error('No URL to resolve')
      const result = await api.nextPage(
        `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(url)}&client_id=${SC_CLIENT_ID}`
      )
      tracks = result.tracks ?? result.collection ?? []
      nextHref = result.next_href ?? null
      if (!tracks.length && result.tracks_uri) {
        const tr = await api.nextPage(`${result.tracks_uri}?client_id=${SC_CLIENT_ID}&limit=20`)
        tracks = tr.collection ?? tr.tracks ?? []
        nextHref = tr.next_href ?? null
      }
    }
  } catch (e) {
    list.innerHTML = `<p class="error">Failed to load: ${e.message}</p>`
    return
  }

  // Batch-resolve any stubs before rendering so we don't fire 50 individual requests
  const stubCount = tracks.filter(t => !t.title).length
  if (stubCount > 0) {
    console.log(`[detail] ${tracks.length} tracks, ${stubCount} stubs — batch resolving`)
    tracks = await resolveStubTracks(tracks)
  }

  list.innerHTML = ''
  if (!tracks.length) {
    list.innerHTML = '<p style="color:var(--text2);padding:8px">No tracks found.</p>'
    return
  }

  // `tracks` is the accumulated list for this detail view.
  // It is NOT pushed into state.currentQueue until the user explicitly plays something.
  renderTracks(tracks, list, tracks)

  $('detail-play-all').onclick = () => {
    state.currentQueue = tracks
    state.queueIndex = 0
    playTrack(tracks[0])
  }
  const copyBtnDetail = $('detail-copy-link')
  copyBtnDetail.classList.remove('hidden')
  copyBtnDetail.onclick = () => copyLink(item.permalink_url ?? item.urn, copyBtnDetail)

  function setupLoadMore(href) {
    if (!href) { $('detail-load-more').classList.add('hidden'); return }
    const btn = $('detail-load-more')
    btn.classList.remove('hidden')
    btn.onclick = async () => {
      btn.classList.add('hidden')
      try {
        const more = await api.nextPage(href)
        let moreTracks = more.collection ?? more.tracks ?? []
        const moreStubs = moreTracks.filter(t => !t.title).length
        if (moreStubs > 0) moreTracks = await resolveStubTracks(moreTracks)
        tracks.push(...moreTracks)         // extend the shared array
        renderTracks(moreTracks, list, tracks)  // new items, full queue context
        setupLoadMore(more.next_href ?? null)
      } catch { /* ignore */ }
    }
  }
  setupLoadMore(nextHref)
}

// --- Radio ---
async function startRadio(seedTrack) {
  console.log(`[radio] Starting radio with seed track: "${seedTrack.title}" (ID: ${seedTrack.id})`)
  state.radio.active = true
  state.radio.seedTrack = seedTrack

  const related = filterByVibe(seedTrack, await fetchRelated(seedTrack.id))
  console.log(`[radio] Building queue: 1 seed track + ${related.length} on-vibe related tracks`)
  state.currentQueue = [seedTrack, ...related]
  state.queueIndex = 0
  console.log(`[radio] Final queue length: ${state.currentQueue.length}`)
  playTrack(seedTrack)
  renderRadioView()
  navigate('radio')
}

async function refillAutoplay() {
  const current = state.currentTrack
  if (!current) return
  // Anchor to the seed (radio) or the current track so the vibe doesn't snowball:
  // scoring every refill against a STABLE anchor stops one stray genre from
  // hijacking the rest of the session.
  const anchor = state.radio.seedTrack || current

  // Pull candidates from BOTH the anchor and the current track so there are still
  // on-vibe options even if the current track already drifted.
  const [relAnchor, relCurrent] = await Promise.all([
    anchor.id !== current.id ? fetchRelated(anchor.id) : Promise.resolve([]),
    fetchRelated(current.id),
  ])

  const seen = new Set(state.currentQueue.map(t => t.id))
  const pool = []
  for (const t of [...relAnchor, ...relCurrent]) {
    if (t && !seen.has(t.id)) { seen.add(t.id); pool.push(t) }
  }

  const fresh = filterByVibe(anchor, pool)
  state.currentQueue.push(...fresh)
  if (state.radio.active) renderRadioView()
}

async function refillRadio() {
  await refillAutoplay()
}

async function fetchRelated(trackId) {
  try {
    console.log(`[radio] Fetching related tracks for track ID: ${trackId}`)
    const result = await api.tracks.related(trackId)
    console.log(`[radio] Related tracks result:`, result)
    const tracks = result?.collection ?? result ?? []
    console.log(`[radio] Extracted ${tracks.length} related tracks`)
    return tracks
  } catch (e) {
    console.error(`[radio] Failed to fetch related tracks:`, e)
    return []
  }
}

// --- Autoplay "vibe" coherence ---------------------------------------------
// SoundCloud's /related endpoint drifts hard across genres (Lo-Fi -> Deathcore,
// Vaporwave -> Rap). Keep a session coherent by scoring candidates against a
// stable anchor (the seed) on genre + tags, and dropping the wild mismatches.

function _vibeTokens(track) {
  const genre = (track?.genre || '').toLowerCase().trim()
  // tag_list: space-separated; multi-word tags are quoted, e.g.  "lo-fi" chill hiphop
  const tags = new Set()
  const re = /"([^"]+)"|(\S+)/g
  let m
  while ((m = re.exec(track?.tag_list || '')) !== null) tags.add((m[1] || m[2]).toLowerCase())
  return { genre, tags }
}

function _vibeScore(anchor, cand) {
  const a = _vibeTokens(anchor)
  const c = _vibeTokens(cand)
  let score = 0
  if (a.genre && c.genre) {
    if (a.genre === c.genre) score += 3
    else if (a.genre.includes(c.genre) || c.genre.includes(a.genre)) score += 2
  }
  for (const t of c.tags) if (a.tags.has(t)) score += 1
  return score
}

// Keep candidates sharing the anchor's genre/tags; if too few match, top up with
// the best of the rest so autoplay never dead-ends. Returns them ranked.
function filterByVibe(anchor, candidates, minWanted = 8) {
  if (!anchor || !candidates.length) return candidates
  const scored = candidates
    .map(t => ({ t, s: _vibeScore(anchor, t) }))
    .sort((a, b) => b.s - a.s)
  const onVibe = scored.filter(x => x.s > 0)
  const kept = onVibe.length >= minWanted ? onVibe : scored.slice(0, Math.max(minWanted, onVibe.length))
  console.log(`[vibe] anchor "${anchor.title}" (${anchor.genre || 'no-genre'}) — ${onVibe.length}/${candidates.length} on-vibe, keeping ${kept.length}`)
  return kept.map(x => x.t)
}

function renderRadioView() {
  if (!state.radio.active || !state.radio.seedTrack) {
    $('radio-idle').classList.remove('hidden')
    $('radio-active').classList.add('hidden')
    return
  }

  $('radio-idle').classList.add('hidden')
  $('radio-active').classList.remove('hidden')

  // Seed track
  const seedEl = $('radio-seed')
  seedEl.innerHTML = ''
  seedEl.appendChild(makeTrackItem(state.radio.seedTrack, () => {
    state.queueIndex = 0
    playTrack(state.radio.seedTrack)
  }))

  // Upcoming tracks (everything after current position)
  const upcoming = state.currentQueue.slice(state.queueIndex + 1)
  const list = $('radio-list')
  list.innerHTML = ''
  upcoming.forEach((track, i) => {
    list.appendChild(makeTrackItem(track, () => {
      state.queueIndex = state.queueIndex + 1 + i
      playTrack(track)
    }))
  })
}

// --- Likes ---
async function toggleLike(trackId, btn) {
  const liked = state.likedIds.has(trackId)
  try {
    if (liked) {
      await api.likes.removeTrack(trackId)
      state.likedIds.delete(trackId)
    } else {
      await api.likes.addTrack(trackId)
      state.likedIds.add(trackId)
    }
    const nowLiked = state.likedIds.has(trackId)
    btn.innerHTML = nowLiked ? '&#9829;' : '&#9825;'
    btn.classList.toggle('liked', nowLiked)
  } catch { /* non-fatal */ }
}

async function toggleLikeCurrent() {
  if (!state.currentTrack) return
  const id = state.currentTrack.id
  const btn = $('btn-like-current')
  await toggleLike(id, btn)
  // Sync button in list
  document.querySelectorAll(`.btn-like[data-id="${id}"]`).forEach(el => {
    const liked = state.likedIds.has(id)
    el.innerHTML = liked ? '&#9829;' : '&#9825;'
    el.classList.toggle('liked', liked)
  })
  sendPlaybackState()
}

// --- Progress / Volume ---
let lastPlaybackStateUpdate = 0
let updateProgressCallCount = 0
function updateProgress() {
  updateProgressCallCount++
  if (updateProgressCallCount % 100 === 0) {
    console.log('[UI] updateProgress called', updateProgressCallCount, 'times, paused:', audio.paused, 'currentTime:', Math.floor(audio.currentTime))
  }

  // Video.js DRM path plays a dedicated element — read the clock from it so the
  // progress bar + time labels track (the shared <audio> is idle for DRM tracks).
  if (typeof vjsPlayer !== 'undefined' && vjsPlayer && needsDrm(state.currentTrack)) {
    const dur = vjsPlayer.duration() || 0
    if (!dur) return
    const ct = vjsPlayer.currentTime() || 0
    const totalTime = formatTime(dur)
    if ($('time-total').textContent !== totalTime) $('time-total').textContent = totalTime
    $('progress').value = (ct / dur) * 100
    $('time-current').textContent = formatTime(ct)
    drawWaveform()
    const now = Date.now()
    if (!vjsPlayer.paused() && now - lastPlaybackStateUpdate >= 1000) {
      lastPlaybackStateUpdate = now
      sendPlaybackState()
    }
    return
  }

  if (!audio.duration) return

  // Update total time from actual audio duration (more accurate than API metadata)
  const totalTime = formatTime(audio.duration)
  if ($('time-total').textContent !== totalTime) {
    $('time-total').textContent = totalTime
  }

  const pct = (audio.currentTime / audio.duration) * 100
  $('progress').value = pct
  $('time-current').textContent = formatTime(audio.currentTime)
  drawWaveform()

  // Send playback state update every second while playing (throttled)
  const now = Date.now()
  const timeSinceLastUpdate = now - lastPlaybackStateUpdate
  if (!audio.paused && timeSinceLastUpdate >= 1000) {
    lastPlaybackStateUpdate = now
    console.log('[UI] ✓ Sending playback state update, position:', Math.floor(audio.currentTime), 'paused:', audio.paused)
    sendPlaybackState()
  }
}

function seek() {
  if (!audio.duration) return
  audio.currentTime = (parseFloat($('progress').value) / 100) * audio.duration
}

// --- Waveform (SoundCloud waveform_url → canvas) ---
// SoundCloud serves per-track waveform data at track.waveform_url as JSON
// ({ width, height, samples:[…] }). We render it on a <canvas> as the seek
// surface and color the played portion with the theme accent — a native-looking
// waveform with no extra dependency and no bundler (this UI loads classic scripts).
const _wf = { samples: null, peak: 1, token: 0 }
let _wfProbe = null

// Resolve a CSS custom property to a concrete rgb()/rgba() the canvas accepts
// (getComputedStyle on a real property resolves var()/color-mix(); reading the
// custom property directly can return an unevaluated color-mix() string).
function _wfColor(cssVar, fallback) {
  if (!_wfProbe) {
    _wfProbe = document.createElement('span')
    _wfProbe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;pointer-events:none'
    document.body.appendChild(_wfProbe)
  }
  _wfProbe.style.color = `var(${cssVar}, ${fallback})`
  return getComputedStyle(_wfProbe).color || fallback
}

async function loadWaveform(track) {
  _wf.samples = null
  _wf.peak = 1
  drawWaveform()
  const url = track?.waveform_url
  if (!url || typeof url !== 'string') return
  const myToken = ++_wf.token
  try {
    const res = await fetch(url)
    if (!res.ok) return
    const data = await res.json()
    if (myToken !== _wf.token) return  // a newer track started — drop stale data
    const samples = data?.samples
    if (!Array.isArray(samples) || !samples.length) return
    let peak = 1, min = Infinity
    for (const s of samples) { if (s > peak) peak = s; if (s < min) min = s }
    _wf.samples = samples
    _wf.peak = peak
    _wf.height = data.height || peak   // SoundCloud's per-track ceiling: max sample === height
    // DEBUG: exactly what SoundCloud sends for this track (see DevTools console).
    // Remove once the look is dialed in.
    console.log(`[waveform] ${url}\n  → width:${data.width} height:${data.height} samples:${samples.length} range:${min}–${peak}`)
    drawWaveform()
  } catch (e) {
    console.warn('[waveform] load failed:', e)
  }
}

function drawWaveform() {
  const canvas = $('waveform')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const cssW = canvas.clientWidth
  const cssH = canvas.clientHeight || 30
  if (!cssW) return  // player bar hidden / not laid out yet
  const dpr = window.devicePixelRatio || 1
  const bw = Math.round(cssW * dpr), bh = Math.round(cssH * dpr)
  if (canvas.width !== bw) canvas.width = bw
  if (canvas.height !== bh) canvas.height = bh
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const played = _wfColor('--ink', '#ef4444')
  const unplayed = _wfColor('--text-muted', 'rgba(128,128,128,0.45)')
  const progress = audio.duration ? Math.min(1, Math.max(0, audio.currentTime / audio.duration)) : 0
  const mid = cssH / 2
  const samples = _wf.samples

  if (!samples) {
    // No waveform data → thin baseline (still a usable seek strip)
    ctx.fillStyle = unplayed
    ctx.fillRect(0, mid - 1, cssW, 2)
    ctx.fillStyle = played
    ctx.fillRect(0, mid - 1, cssW * progress, 2)
    return
  }

  // Bar geometry — a real GAP is what makes bars read as distinct instead of a
  // solid block. The previous step===barW (2/2) left zero gap, fusing every bar
  // into one slab (the screechy red bar). SoundCloud uses ~1:1 bar:gap.
  const barW = 1, gap = 1, step = barW + gap
  const bars = Math.max(1, Math.floor(cssW / step))

  // SoundCloud's samples are integers 0..height with the per-track loudest peak
  // == height (verified across real tracks). So take the PEAK per bucket — like
  // their data — and normalize by the JSON `height` ceiling. The loudest bar then
  // fills the strip and quieter sections read short, exactly as SoundCloud draws.
  const ceiling = _wf.height || 140
  const playedBars = progress * bars
  for (let i = 0; i < bars; i++) {
    const start = Math.floor((i / bars) * samples.length)
    const end = Math.max(start + 1, Math.floor(((i + 1) / bars) * samples.length))
    let peak = 0
    for (let j = start; j < end && j < samples.length; j++) if (samples[j] > peak) peak = samples[j]
    const h = Math.max(2, (peak / ceiling) * (cssH - 2))
    ctx.fillStyle = i < playedBars ? played : unplayed
    ctx.fillRect(i * step, mid - h / 2, barW, h)
  }

  // Thin playhead marker at the current position
  ctx.fillStyle = played
  ctx.fillRect(Math.min(progress * cssW, cssW - 1), 0, 1, cssH)
}

function _wfSeek(clientX) {
  const canvas = $('waveform')
  if (!canvas || !audio.duration) return
  const rect = canvas.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  audio.currentTime = ratio * audio.duration
  updateProgress()
  drawWaveform()
}

function setVolume() {
  const vol = parseFloat($('volume').value)
  audio.volume = vol
  // Sync volume to pre-buffer element
  const other = (audio.id === 'audio') ? $('audio-next') : $('audio')
  if (other) other.volume = vol
}

// --- Helpers ---

function isGoPlusOnly(track) {
	  if (!track) return false
	  if (track.monetization_model === 'SUB_HIGH_TIER') return true
	  if (track.policy === 'SNIP') return true
	  if (track.access === 'preview') return true
	  return false
	}


// Pick the best playable transcoding URL from a v2 track object.
// Prefers progressive (direct MP3) over HLS.
function bestTranscodingUrl(track) {
  const ts = track.media?.transcodings
  if (!ts?.length) return null
  const progressive = ts.find(t => t.format?.protocol === 'progressive')
  const hls = ts.find(t => t.format?.protocol === 'hls' && t.format?.mime_type?.includes('mpeg'))
  return (progressive ?? hls)?.url ?? null
}

function artwork(url, size = 't300x300') {
  if (!url) return ''
  return url.replace(/(large|t\d+x\d+|small|badge|tiny|crop|original)/, size)
}

function formatTime(secs) {
  if (!secs || isNaN(secs)) return '0:00'
  const s = Math.floor(secs % 60)
  const m = Math.floor(secs / 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function esc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function toggleQueuePanel(forceOpen) {
  const panel = $('queue-panel')
  const isHidden = panel.classList.contains('hidden')
  const open = forceOpen !== undefined ? forceOpen : isHidden
  if (open) {
    closeTrackMenu()
    closePlaylistMenu()
    $('profile-dropdown').classList.add('hidden')
    $('user-info').classList.remove('open')
  }
  panel.classList.toggle('hidden', !open)
  $('btn-queue').classList.toggle('active', open)
  if (open) renderQueuePanel()
}

function renderQueuePanel() {
  const list = $('queue-list')
  list.innerHTML = ''
  if (!state.currentQueue.length) {
    list.innerHTML = '<p style="padding:12px;opacity:0.5;font-size:13px">Queue is empty</p>'
    return
  }
  state.currentQueue.forEach((track, i) => {
    const div = document.createElement('div')
    div.className = 'queue-item' + (i === state.queueIndex ? ' active' : '')
    const art = artwork(track.artwork_url, 't67x67')
    div.innerHTML = `
      <img src="${art || ''}" alt="" ${!art ? 'style="visibility:hidden"' : ''} />
      <div class="queue-item-info">
        <div class="queue-item-title">${esc(track.title ?? '')}</div>
        <div class="queue-item-artist">${esc(track.user?.username ?? '')}</div>
      </div>
    `
    div.addEventListener('click', () => {
      state.queueIndex = i
      playTrack(state.currentQueue[i])
      renderQueuePanel()
    })
    list.appendChild(div)
  })
  // Scroll current track into view
  const activeEl = list.querySelector('.queue-item.active')
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest' })
}

function copyLink(url, btn) {
  if (!url) return
  navigator.clipboard.writeText(url).then(() => {
    const orig = btn.innerHTML
    btn.innerHTML = '&#10003;'
    btn.title = 'Copied!'
    setTimeout(() => { btn.innerHTML = orig; btn.title = 'Copy link' }, 1500)
  })
}

function toggleMoreBtn(id, show) {
  $(id).classList.toggle('hidden', !show)
}

// --- Track context menu ---
let menuTrack = null

function openTrackMenu(btn, track) {
  menuTrack = track
  const menu = $('track-menu')
  $('playlist-picker').classList.add('hidden')

  // Position near button
  const rect = btn.getBoundingClientRect()
  menu.style.top = `${rect.bottom + 4}px`
  menu.style.left = `${rect.left}px`
  menu.classList.remove('hidden')

  // Clamp to viewport
  requestAnimationFrame(() => {
    const mr = menu.getBoundingClientRect()
    if (mr.right > window.innerWidth) menu.style.left = `${window.innerWidth - mr.width - 8}px`
    if (mr.bottom > window.innerHeight) menu.style.top = `${rect.top - mr.height - 4}px`
  })
}

function closeTrackMenu() {
  $('track-menu').classList.add('hidden')
  $('playlist-picker').classList.add('hidden')
  menuTrack = null
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#track-menu') && !e.target.closest('#playlist-picker') && !e.target.closest('.btn-track-menu') && !e.target.closest('#btn-player-menu')) {
    closeTrackMenu()
    $('playlist-picker').classList.add('hidden')
  }
  if (!e.target.closest('#playlist-menu') && !e.target.classList.contains('btn-playlist-menu')) {
    closePlaylistMenu()
  }
  if (!e.target.closest('#user-info') && !e.target.closest('#profile-dropdown')) {
    $('profile-dropdown').classList.add('hidden')
    $('user-info').classList.remove('open')
  }
  if (!e.target.closest('#queue-panel') && !e.target.closest('#btn-queue')) {
    toggleQueuePanel(false)
  }
})

// --- Playlist context menu ---
let _pmenuPlaylist = null
let _pmenuCard = null

function openPlaylistMenu(btn, playlist, cardEl) {
  _pmenuPlaylist = playlist
  _pmenuCard = cardEl
  const menu = $('playlist-menu')
  const rect = btn.getBoundingClientRect()
  menu.style.top = `${rect.bottom + 4}px`
  menu.style.left = `${rect.left}px`
  menu.classList.remove('hidden')
  requestAnimationFrame(() => {
    const mr = menu.getBoundingClientRect()
    if (mr.right > window.innerWidth) menu.style.left = `${window.innerWidth - mr.width - 8}px`
    if (mr.bottom > window.innerHeight) menu.style.top = `${rect.top - mr.height - 4}px`
  })
}

function closePlaylistMenu() {
  $('playlist-menu').classList.add('hidden')
  _pmenuPlaylist = null
  _pmenuCard = null
}

$('pmenu-edit').addEventListener('click', () => {
  const pl = _pmenuPlaylist
  closePlaylistMenu()
  if (!pl) return
  openPlaylistModal({
    mode: 'edit',
    id: pl.id,
    title: pl.title,
    isPublic: pl.sharing === 'public',
  })
})

$('pmenu-delete').addEventListener('click', () => {
  const pl = _pmenuPlaylist
  const card = _pmenuCard
  closePlaylistMenu()
  if (!pl) return
  openDeleteConfirm(pl, card)
})

$('pmenu-copy').addEventListener('click', () => {
  const pl = _pmenuPlaylist
  closePlaylistMenu()
  if (pl?.permalink_url) {
    navigator.clipboard.writeText(pl.permalink_url)
    showToast('Link copied')
  }
})

// --- Delete playlist confirmation ---
let _deleteTarget = null
let _deleteCard = null

function openDeleteConfirm(playlist, cardEl) {
  _deleteTarget = playlist
  _deleteCard = cardEl
  $('delete-confirm-text').textContent = `Delete playlist "${playlist.title}"? This cannot be undone.`
  $('delete-confirm-overlay').classList.add('open')
}

$('delete-confirm-cancel').addEventListener('click', () => {
  $('delete-confirm-overlay').classList.remove('open')
})
$('delete-confirm-overlay').addEventListener('click', (e) => {
  if (e.target === $('delete-confirm-overlay')) $('delete-confirm-overlay').classList.remove('open')
})
$('delete-confirm-ok').addEventListener('click', async () => {
  if (!_deleteTarget) return
  $('delete-confirm-ok').disabled = true
  try {
    await api.playlists.delete(_deleteTarget.id)
    showToast(`Deleted "${_deleteTarget.title}"`)
    if (_deleteCard) _deleteCard.remove()
  } catch (e) {
    showToast('Failed to delete: ' + e.message, 'error')
  } finally {
    $('delete-confirm-ok').disabled = false
    $('delete-confirm-overlay').classList.remove('open')
  }
})

// Use capture phase so spacebar is intercepted before any focused button
// consumes it (buttons activate on space by default in browsers).
document.addEventListener('keydown', (e) => {
  if (e.key === ' ' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
    e.preventDefault()
    e.stopImmediatePropagation()
    togglePlay()
    return
  }
  if (e.key === 'Escape') {
    closeTrackMenu()
    closePlaylistMenu()
    // Close modals
    const modals = ['playlist-modal-overlay', 'delete-confirm-overlay']
    modals.forEach(id => { const el = $(id); if (el) el.classList.remove('open') })
  }
}, true)
// Also block keyup so the browser's built-in button-activation on space
// doesn't fire after our keydown handler.
document.addEventListener('keyup', (e) => {
  if (e.key === ' ' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
}, true)

$('menu-next-up').addEventListener('click', () => {
  if (!menuTrack) return
  const insertAt = state.queueIndex + 1
  state.currentQueue.splice(insertAt, 0, menuTrack)
  closeTrackMenu()
})

$('menu-station').addEventListener('click', () => {
  const track = menuTrack
  closeTrackMenu()
  startRadio(track)
})

// Add to Playlist Modal
let addPlaylistTrack = null
let allPlaylists = []

$('menu-add-playlist').addEventListener('click', async (e) => {
  e.stopPropagation()
  addPlaylistTrack = menuTrack
  closeTrackMenu()

  // Open modal
  $('add-to-playlist-overlay').classList.add('open')

  // Reset to "Add to playlist" tab
  $('tab-add-playlist').click()

  // Load playlists
  await loadPlaylistsForModal()
})

$('close-add-playlist').addEventListener('click', () => {
  $('add-to-playlist-overlay').classList.remove('open')
  addPlaylistTrack = null
})

$('add-to-playlist-overlay').addEventListener('click', (e) => {
  if (e.target === $('add-to-playlist-overlay')) {
    $('add-to-playlist-overlay').classList.remove('open')
    addPlaylistTrack = null
  }
})

$('tab-add-playlist').addEventListener('click', () => {
  $('tab-add-playlist').classList.add('active')
  $('tab-create-playlist').classList.remove('active')
  $('add-playlist-content').classList.remove('hidden')
  $('create-playlist-content').classList.add('hidden')
})

$('tab-create-playlist').addEventListener('click', () => {
  $('tab-create-playlist').classList.add('active')
  $('tab-add-playlist').classList.remove('active')
  $('create-playlist-content').classList.remove('hidden')
  $('add-playlist-content').classList.add('hidden')
  $('new-playlist-name').focus()
})

$('playlist-filter').addEventListener('input', (e) => {
  const query = e.target.value.toLowerCase()
  const filtered = query
    ? allPlaylists.filter(pl => pl.title.toLowerCase().includes(query))
    : allPlaylists
  renderPlaylistList(filtered)
})

$('cancel-new-playlist').addEventListener('click', () => {
  $('tab-add-playlist').click()
  $('new-playlist-name').value = ''
  $('new-playlist-public').checked = false
})

$('save-new-playlist').addEventListener('click', async () => {
  const name = $('new-playlist-name').value.trim()
  if (!name) {
    showToast('Enter a playlist name', 'error')
    return
  }

  const isPublic = $('new-playlist-public').checked

  try {
    const newPlaylist = await api.playlists.create(name, isPublic)
    if (addPlaylistTrack) {
      await api.playlists.addTrack(newPlaylist.id, addPlaylistTrack.id)
      showToast(`Created "${name}" and added track`)
    } else {
      showToast(`Created playlist "${name}"`)
    }

    $('add-to-playlist-overlay').classList.remove('open')
    $('new-playlist-name').value = ''
    $('new-playlist-public').checked = false
    addPlaylistTrack = null

    // Refresh playlists view if open
    if (state.currentView === 'playlists') {
      loadPlaylists()
    }
  } catch (e) {
    console.error('Failed to create playlist:', e)
    showToast('Failed to create playlist', 'error')
  }
})

async function loadPlaylistsForModal() {
  const container = $('playlist-list-container')
  container.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text2)">Loading...</div>'

  try {
    const result = await api.playlists.list()
    allPlaylists = Array.isArray(result) ? result : result.collection ?? []
    renderPlaylistList(allPlaylists)
  } catch (e) {
    console.error('Failed to load playlists:', e)
    container.innerHTML = '<div style="padding:24px;text-align:center;color:#f66">Failed to load playlists</div>'
  }
}

function renderPlaylistList(playlists) {
  const container = $('playlist-list-container')
  container.innerHTML = ''

  if (!playlists.length) {
    container.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text2)">No playlists found</div>'
    return
  }

  playlists.forEach(pl => {
    const item = document.createElement('div')
    item.className = 'playlist-item'

    const artwork = document.createElement('img')
    artwork.className = 'playlist-item-artwork'
    artwork.src = pl.artwork_url || (pl.tracks?.[0]?.artwork_url) || 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"%3E%3C/svg%3E'
    artwork.alt = pl.title

    const info = document.createElement('div')
    info.className = 'playlist-item-info'

    const name = document.createElement('div')
    name.className = 'playlist-item-name'
    name.textContent = pl.title

    const meta = document.createElement('div')
    meta.className = 'playlist-item-meta'

    const privacy = document.createElement('span')
    privacy.className = 'playlist-item-privacy'
    privacy.textContent = pl.sharing === 'public' ? 'public' : 'private'

    const trackCount = document.createElement('span')
    trackCount.textContent = `${pl.track_count || 0} track${pl.track_count === 1 ? '' : 's'}`

    meta.appendChild(privacy)
    meta.appendChild(trackCount)

    info.appendChild(name)
    info.appendChild(meta)

    const btn = document.createElement('button')
    btn.className = 'playlist-item-btn'
    btn.textContent = 'Add to Playlist'
    btn.addEventListener('click', async () => {
      if (!addPlaylistTrack) return

      btn.disabled = true
      btn.textContent = 'Adding...'

      try {
        await api.playlists.addTrack(pl.id, addPlaylistTrack.id)
        showToast(`Added to "${pl.title}"`)
        btn.classList.add('added')
        btn.textContent = 'Added'

        setTimeout(() => {
          $('add-to-playlist-overlay').classList.remove('open')
          addPlaylistTrack = null
        }, 800)
      } catch (e) {
        console.error('Failed to add track:', e)
        showToast('Failed to add track', 'error')
        btn.disabled = false
        btn.textContent = 'Add to Playlist'
      }
    })

    item.appendChild(artwork)
    item.appendChild(info)
    item.appendChild(btn)
    container.appendChild(item)
  })
}

$('menu-copy-link').addEventListener('click', () => {
  if (!menuTrack) return
  navigator.clipboard.writeText(menuTrack.permalink_url)
  showToast('Link copied')
  closeTrackMenu()
})

// --- Settings panel ---
let _pendingHotkeys = {}
let _tuneshinePendingDevices = []
// _currentSettings reserved for future settings diffing

function openSettingsPanel(settings) {
  if (!settings) return
  _pendingHotkeys = { ...(settings.hotkeys || {}) }
  void settings // reserved

  const set = (id, val) => { const el = $(id); if (el) el.checked = val }
  set('setting-notifications', settings.notificationsEnabled)
  set('setting-discord-rpc',   settings.discordRpc?.enabled || false)
  set('setting-tor',           settings.torEnabled || false)
  set('setting-lastfm-enabled', settings.lastfm?.enabled || false)

  const apiKeyEl = $('setting-lastfm-api-key')
  const apiSecEl = $('setting-lastfm-api-secret')
  if (apiKeyEl) apiKeyEl.value = settings.lastfm?.apiKey || ''
  if (apiSecEl) apiSecEl.value = settings.lastfm?.apiSecret || ''

  // Populate SoundCloud session fields
  if (isElectron && api.session?.get) {
    api.session.get().then(sess => {
      const oauthEl = $('settings-sc-oauth')
      const cidEl = $('settings-sc-cid')
      if (oauthEl) oauthEl.value = sess?.oauth_token || ''
      if (cidEl) cidEl.value = sess?.client_id || ''
    }).catch(() => {})
  }

  // ─── Last.FM auth UI ───────────────────────────────────────────────────────
  const renderLastfmAuth = () => {
    const status = $('lastfm-auth-status')
    const actions = $('lastfm-auth-actions')
    const completeWrap = $('lastfm-complete-auth')
    if (!status || !actions || !completeWrap) return

    const apiKey = (apiKeyEl?.value || '').trim()
    const apiSecret = (apiSecEl?.value || '').trim()
    const username = settings.lastfm?.username
    const connected = !!settings.lastfm?.sessionKey

    actions.innerHTML = ''
    completeWrap.style.display = 'none'

    if (connected) {
      status.textContent = `Connected as ${username}`
      const btn = document.createElement('button')
      btn.className = 'btn btn-ghost btn-sm text-error'
      btn.textContent = 'Disconnect Last.FM'
      btn.addEventListener('click', async () => {
        await api.saveSettings({ lastfm: { sessionKey: null, username: null } })
        settings.lastfm = { ...(settings.lastfm || {}), sessionKey: null, username: null }
        renderLastfmAuth()
      })
      actions.appendChild(btn)
      return
    }

    if (!apiKey || !apiSecret) {
      status.textContent = 'Enter your API key and secret above to connect.'
      return
    }

    status.textContent = 'Not connected.'
    const btn = document.createElement('button')
    btn.className = 'btn btn-primary btn-sm'
    btn.style.marginTop = '8px'
    btn.textContent = 'Connect Last.FM'
    btn.addEventListener('click', async () => {
      // Save key/secret first so they persist if the user cancels mid-flow
      await api.saveSettings({ lastfm: { apiKey, apiSecret } })
      btn.disabled = true
      btn.textContent = 'Opening browser…'
      const result = await api.lastfmGetAuthToken(apiKey, apiSecret)
      btn.disabled = false
      btn.textContent = 'Connect Last.FM'
      if (!result?.success) {
        status.textContent = `Error: ${result?.error || 'unknown'}`
        return
      }
      status.textContent = 'Authorize in your browser, then click Complete auth below.'
      completeWrap.style.display = 'block'
      const completeBtn = $('lastfm-complete-btn')
      if (completeBtn) {
        completeBtn.onclick = async () => {
          completeBtn.disabled = true
          completeBtn.textContent = 'Completing…'
          const c = await api.lastfmCompleteAuth(apiKey, apiSecret, result.token)
          completeBtn.disabled = false
          completeBtn.textContent = 'Complete auth'
          if (!c?.success) {
            status.textContent = `Error: ${c?.error || 'unknown'}`
            return
          }
          settings.lastfm = { ...(settings.lastfm || {}), sessionKey: 'set', username: c.username }
          renderLastfmAuth()
        }
      }
    })
    actions.appendChild(btn)
  }
  renderLastfmAuth()
  apiKeyEl?.addEventListener('input', renderLastfmAuth)
  apiSecEl?.addEventListener('input', renderLastfmAuth)

  // ─── Tuneshine UI ──────────────────────────────────────────────────────────
  set('setting-tuneshine-enabled', settings.tuneshine?.enabled || false)
  _tuneshinePendingDevices = (settings.tuneshine?.devices || []).map(d => ({ ...d }))

  const renderTuneshine = () => {
    const actions = $('tuneshine-actions')
    const list    = $('tuneshine-devices')
    if (!actions || !list) return
    actions.innerHTML = ''
    const scanBtn = document.createElement('button')
    scanBtn.className = 'btn btn-outline btn-sm'
    scanBtn.textContent = 'Scan for devices'
    scanBtn.addEventListener('click', async () => {
      console.log('[tuneshine] UI: scan button clicked')
      scanBtn.disabled = true
      scanBtn.textContent = 'Scanning…'
      const result = await api.tuneshineDiscover()
      console.log('[tuneshine] UI: scan result', result)
      scanBtn.disabled = false
      scanBtn.textContent = 'Scan for devices'
      if (!result?.success) {
        list.innerHTML = `<p class="setting-hint">Discovery failed: ${result?.error || 'unknown'}</p>`
        return
      }
      // Merge discovered with existing pending list (preserve enabled flags)
      const existingByUrl = new Map(_tuneshinePendingDevices.map(d => [d.url, d]))
      ;(result.devices || []).forEach(d => {
        if (!existingByUrl.has(d.url)) {
          console.log(`[tuneshine] UI: adding new device ${d.url}`)
          _tuneshinePendingDevices.push({ url: d.url, name: d.name, enabled: true })
        } else {
          existingByUrl.get(d.url).name = d.name
        }
      })
      renderDeviceList()
    })
    actions.appendChild(scanBtn)

    const addBtn = document.createElement('button')
    addBtn.className = 'btn btn-outline btn-sm'
    addBtn.style.marginLeft = '8px'
    addBtn.textContent = 'Add manually'
    actions.appendChild(addBtn)

    // Inline form (hidden until Add manually is clicked) — Electron disables
    // window.prompt by default, so we render our own input row instead.
    const form = document.createElement('div')
    form.style.display = 'none'
    form.style.marginTop = '8px'
    form.style.gap = '6px'
    form.style.alignItems = 'center'

    const input = document.createElement('input')
    input.type = 'text'
    input.placeholder = '192.168.1.168 or tuneshine-4A64.lan'
    input.className = 'setting-input'
    input.style.flex = '1'

    const status = document.createElement('span')
    status.className = 'setting-hint'
    status.style.marginLeft = '8px'

    const submit = document.createElement('button')
    submit.className = 'btn btn-primary btn-sm'
    submit.style.marginLeft = '8px'
    submit.textContent = 'Verify & add'

    const cancel = document.createElement('button')
    cancel.className = 'btn btn-ghost btn-sm'
    cancel.style.marginLeft = '4px'
    cancel.textContent = 'Cancel'

    form.append(input, submit, cancel, status)
    actions.appendChild(form)

    addBtn.addEventListener('click', () => {
      form.style.display = 'flex'
      addBtn.style.display = 'none'
      input.value = ''
      status.textContent = ''
      input.focus()
    })

    cancel.addEventListener('click', () => {
      form.style.display = 'none'
      addBtn.style.display = ''
    })

    const tryAdd = async () => {
      const raw = input.value.trim()
      if (!raw) { status.textContent = 'Enter an IP or hostname'; return }
      let host = raw.replace(/^https?:\/\//, '').replace(/\/$/, '')
      let port = 80
      const colonIdx = host.lastIndexOf(':')
      if (colonIdx > 0 && /^\d+$/.test(host.slice(colonIdx + 1))) {
        port = parseInt(host.slice(colonIdx + 1), 10)
        host = host.slice(0, colonIdx)
      }
      const url = `http://${host}:${port}`
      console.log(`[tuneshine] UI: manual add — verifying ${url}/health`)
      submit.disabled = true
      submit.textContent = 'Verifying…'
      status.textContent = ''
      const ok = await api.tuneshinePing(url)
      submit.disabled = false
      submit.textContent = 'Verify & add'
      if (!ok) {
        status.textContent = `Could not reach ${url}/health`
        return
      }
      if (!_tuneshinePendingDevices.find(d => d.url === url)) {
        _tuneshinePendingDevices.push({ url, name: host, enabled: true })
        console.log(`[tuneshine] UI: manually added ${url}`)
      }
      form.style.display = 'none'
      addBtn.style.display = ''
      renderDeviceList()
    }
    submit.addEventListener('click', tryAdd)
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryAdd() })

    renderDeviceList()
  }

  const renderDeviceList = () => {
    const list = $('tuneshine-devices')
    if (!list) return
    if (!_tuneshinePendingDevices.length) {
      list.innerHTML = '<p class="setting-hint">No devices yet — click Scan to discover.</p>'
      return
    }
    list.innerHTML = ''
    _tuneshinePendingDevices.forEach((d, i) => {
      const row = document.createElement('div')
      row.className = 'setting-row'
      row.style.gap = '8px'
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = d.enabled !== false
      cb.addEventListener('change', () => { d.enabled = cb.checked })
      const label = document.createElement('span')
      label.style.flex = '1'
      label.innerHTML = `<strong>${d.name}</strong> <span class="setting-hint">${d.url}</span>`
      const removeBtn = document.createElement('button')
      removeBtn.className = 'btn btn-ghost btn-sm text-error'
      removeBtn.textContent = 'Remove'
      removeBtn.addEventListener('click', () => {
        _tuneshinePendingDevices.splice(i, 1)
        renderDeviceList()
      })
      row.append(cb, label, removeBtn)
      list.appendChild(row)
    })
  }

  renderTuneshine()

  const notifTypeIds = ['nowPlaying','paused','liked','unliked','verificationRequired','torStarted','torStopped','torCrashed']
  const nt = settings.notificationTypes || {}
  notifTypeIds.forEach(id => {
    const el = $(`notif-${id}`)
    if (el) el.checked = nt[id] !== false
  })
  const notifTypes = $('notif-types')
  if (notifTypes) notifTypes.classList.toggle('disabled', !settings.notificationsEnabled)

  for (const [action, key] of Object.entries(settings.hotkeys || {})) {
    const input = $(`hotkey-${action}`)
    if (input) input.value = key || ''
  }

  const overlay = $('settings-overlay')
  if (overlay) overlay.classList.add('open')
}

 	// --- Themes ---
	let _activeThemePath = null
	
	function showThemeToast(name) {
	  const el = $('theme-notification')
	  if (!el) return
	  el.textContent = `Theme loaded: ${name}`
	  el.classList.add('visible')
	  clearTimeout(el._timer)
	  el._timer = setTimeout(() => el.classList.remove('visible'), 3000)
	}
	
	function showToast(msg, type = 'success') {
	  let container = document.getElementById('toast-container')
	  if (!container) {
	    container = document.createElement('div')
	    container.id = 'toast-container'
	    document.body.appendChild(container)
	  }
	  Object.assign(container.style, {
	    position: 'fixed', bottom: '90px', right: '20px',
	    top: 'auto', left: 'auto', zIndex: '10000',
	    display: 'flex', flexDirection: 'column-reverse', gap: '8px',
	    pointerEvents: 'none', maxWidth: 'calc(100vw - 40px)',
	  })
	  const el = document.createElement('div')
	  Object.assign(el.style, {
	    background: type === 'error' ? 'oklch(0.35 0.15 25)' : 'oklch(0.2 0 0)',
	    color: 'white', padding: '10px 16px', borderRadius: '8px',
	    fontSize: '13px', opacity: '0', transform: 'translateY(8px)',
	    transition: 'opacity .25s, transform .25s',
	    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
	  })
	  el.textContent = msg
	  container.appendChild(el)
	  requestAnimationFrame(() => { el.style.opacity = '1'; el.style.transform = 'translateY(0)' })
	  setTimeout(() => {
	    el.style.opacity = '0'; el.style.transform = 'translateY(8px)'
	    setTimeout(() => el.remove(), 300)
	  }, 3000)
	}
	
	function injectCss(css) {
	  // Extract embedded state comment to load any custom font
	  const stateMatch = css.match(/\/\* cs-state: ({.*?}) \*\//)
	  if (stateMatch) {
	    try {
	      const s = JSON.parse(stateMatch[1])
	      if (s.font) _tcEnsureFont(s.font)
	    } catch (_) {}
	  }
	  // Legacy single-font comment
	  const fontMatch = css.match(/\/\* cs-font: ([^*]+) \*\//)
	  if (fontMatch) _tcEnsureFont(fontMatch[1].trim())
	
	  let style = document.getElementById('custom-theme-style')
	  if (!style) {
	    style = document.createElement('style')
	    style.id = 'custom-theme-style'
	    document.head.appendChild(style)
	  }
	  style.textContent = css
	}
	
	function clearTheme() {
	  const style = document.getElementById('custom-theme-style')
	  if (style) style.remove()
	  _activeThemePath = null
	}
	
	async function openThemesPanel() {
	  if (!isElectron || !api.getThemes) return
	  const overlay = $('themes-overlay')
	  const list = $('themes-panel-list')
	  if (!overlay || !list) return
	
	  const themes = await api.getThemes()
	  list.innerHTML = ''
	
	  if (!themes.length) {
	    list.innerHTML = '<p class="setting-hint" style="padding:16px 24px">No themes loaded yet. Click "Create Theme…" to make one.</p>'
	  } else {
	    themes.forEach(theme => {
	      const item = document.createElement('div')
	      item.className = 'theme-item' + (theme.path === _activeThemePath ? ' active' : '')
	
	      const name = document.createElement('span')
	      name.textContent = theme.name
	      name.style.flex = '1'
	      item.appendChild(name)
	
	      // Edit button — only shown for themes that have embedded state (created by theme creator)
	      const editBtn = document.createElement('button')
	      editBtn.className = 'theme-item-delete'
	      editBtn.title = 'Edit theme'
	      editBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`
	      editBtn.addEventListener('click', async e => {
	        e.stopPropagation()
	        const loaded = await api.applyTheme(theme.path)
	        if (!loaded) return
	        const stateMatch = loaded.cssContent.match(/\/\* cs-state: ({.*?}) \*\//)
	        if (!stateMatch) {
	          showThemeToast('This theme was not created with the theme creator — open it as CSS instead.')
	          return
	        }
	        try {
	          const savedState = JSON.parse(stateMatch[1])
	          const themesOverlay2 = $('themes-overlay')
	          if (themesOverlay2) themesOverlay2.classList.remove('open')
	          openThemeCreator({ ...savedState, _path: theme.path })
	        } catch (_) {
	          showThemeToast('Could not parse theme state.')
	        }
	      })
	      item.appendChild(editBtn)
	
	      const del = document.createElement('button')
	      del.className = 'theme-item-delete'
	      del.title = 'Remove theme'
	      del.textContent = '×'
	      del.addEventListener('click', async e => {
	        e.stopPropagation()
	        await api.deleteTheme(theme.path)
	        if (_activeThemePath === theme.path) clearTheme()
	        openThemesPanel()
	      })
	      item.appendChild(del)
	
	      item.addEventListener('click', async () => {
	        const loaded = await api.applyTheme(theme.path)
	        if (!loaded) return
	        injectCss(loaded.cssContent)
	        _activeThemePath = theme.path
	        showThemeToast(theme.name)
	        openThemesPanel()
	      })
	
	      list.appendChild(item)
	    })
	  }
	
	  overlay.classList.add('open')
	}
	
	// Wire themes events after DOM is ready
	if (isElectron && api.getThemes) {
	  // "Load Theme…" button
	  const themesLoadBtn = $('themes-load-btn')
	  if (themesLoadBtn) themesLoadBtn.addEventListener('click', async () => {
	    const themePath = await api.loadTheme()
	    if (!themePath) return
	    const loaded = await api.applyTheme(themePath)
	    if (!loaded) return
	    injectCss(loaded.cssContent)
	    const name = themePath.split(/[\\/]/).pop()
	    _activeThemePath = themePath
	    showThemeToast(name)
	    await api.saveTheme(name, themePath)
	    openThemesPanel()
	  })
	
	  // "Default" button — clear theme
	  const themesDefaultBtn = $('themes-default-btn')
	  if (themesDefaultBtn) themesDefaultBtn.addEventListener('click', () => {
	    clearTheme()
	    openThemesPanel()
	  })
	
	  // "Close" button
	  const themesCloseBtn = $('themes-close-btn')
	  if (themesCloseBtn) themesCloseBtn.addEventListener('click', () => {
	    const overlay = $('themes-overlay')
	    if (overlay) overlay.classList.remove('open')
	  })
	
	  // Close on backdrop click
	  const themesOverlay = $('themes-overlay')
	  if (themesOverlay) themesOverlay.addEventListener('click', e => {
	    if (e.target === themesOverlay) themesOverlay.classList.remove('open')
	  })
	
	  // Main process pushed a theme (auto-apply last theme on startup)
	  if (api.onApplyTheme) api.onApplyTheme(({ cssContent, path }) => {
	    injectCss(cssContent)
	    _activeThemePath = path || null
	    const name = path ? path.split(/[\\/]/).pop() : 'Theme'
	    showThemeToast(name)
	  })
	
	  if (api.onClearTheme) api.onClearTheme(() => clearTheme())
	}
	
	// Themes button in titlebar
	const btnThemes = $('btn-themes')
	if (btnThemes) btnThemes.addEventListener('click', () => openThemesPanel())
	
	// Wire "Create Theme" button in themes panel
	const themesCreateBtn = $('themes-create-btn')
	if (themesCreateBtn) themesCreateBtn.addEventListener('click', () => {
	  const themesOverlay = $('themes-overlay')
	  if (themesOverlay) themesOverlay.classList.remove('open')
	  openThemeCreator()
	})
	
	// ─────────────────────────────────────────────────────────────────────────────
	// Theme Creator
	// ─────────────────────────────────────────────────────────────────────────────
	
	const TC_COLORS = [
	  { key: 'primary',           label: 'Primary',           default: '#ff5500' },
	  { key: 'primary-content',   label: 'Primary Content',   default: '#ffffff' },
	  { key: 'secondary',         label: 'Secondary',         default: '#ff7700' },
	  { key: 'secondary-content', label: 'Secondary Content', default: '#ffffff' },
	  { key: 'base-100',          label: 'Background',        default: '#ffffff' },
	  { key: 'base-200',          label: 'Surface',           default: '#f5f5f5' },
	  { key: 'base-300',          label: 'Border',            default: '#e8e8e8' },
	  { key: 'base-content',      label: 'Text',              default: '#1a1a1a' },
	  { key: 'icon',              label: 'Icon',              default: '#888888' },
	  { key: 'icon-hover',        label: 'Icon (Hover)',      default: '#1a1a1a' },
	  { key: 'icon-active',       label: 'Icon (Active)',     default: '#ff5500' },
	  { key: 'disabled-content',  label: 'Disabled Content',  default: '#f89766c4' }
	]
	
	const TC_FONTS = [
	  { label: 'System Default', value: '' },
	  { label: 'Inter',          value: 'Inter' },
	  { label: 'Poppins',        value: 'Poppins' },
	  { label: 'Nunito',         value: 'Nunito' },
	  { label: 'Raleway',        value: 'Raleway' },
	  { label: 'Lato',           value: 'Lato' },
	  { label: 'Roboto Mono',    value: 'Roboto Mono' },
	]
	
	const TC_PRESETS = [
	  { label: 'Sharp',   tl: 0,  tr: 0,  br: 0,  bl: 0  },
	  { label: 'Rounded', tl: 8,  tr: 8,  br: 8,  bl: 8  },
	  { label: 'Pill',    tl: 24, tr: 24, br: 24, bl: 24 },
	]
	
	let _tcState = {
	  name: '',
	  colors: Object.fromEntries(TC_COLORS.map(c => [c.key, c.default])),
	  font: '',
	  tl: 8, tr: 8, br: 8, bl: 8,
	}
	let _tcEditingPath = null   // non-null when editing an existing theme
	
	function _tcDefaultState() {
	  return {
	    name: '',
	    colors: Object.fromEntries(TC_COLORS.map(c => [c.key, c.default])),
	    font: '',
	    tl: 8, tr: 8, br: 8, bl: 8,
	  }
	}
	
	function generateThemeCss(state) {
	  // For local font files, embed @font-face directly. For Google Fonts, rely on <link> tag.
	  const fontFace = state._customFontFace ? state._customFontFace + '\n' : ''
	  const fontFamily = state.font
	    ? `'${state.font}', sans-serif`
	    : `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
	  const c = state.colors
	  const { tl, tr, br, bl } = state
	  const avg = Math.round((tl + tr + br + bl) / 4)
	  const radSm = Math.max(0, avg - 4)
	  const radLg = avg + 4
	  const brShorthand = `${tl}px ${tr}px ${br}px ${bl}px`
	  return `[data-theme="light"] {
	  --color-primary: ${c.primary};
	  --color-primary-content: ${c['primary-content']};
	  --color-secondary: ${c.secondary};
	  --color-secondary-content: ${c['secondary-content']};
	  --color-disabled-content: ${c['disabled-content']};
	  --color-base-100: ${c['base-100']};
	  --color-base-200: ${c['base-200']};
	  --color-base-300: ${c['base-300']};
	  --color-base-content: ${c['base-content']};
	}
	:root {
	  --cs-tl: ${tl}px;
	  --cs-tr: ${tr}px;
	  --cs-br: ${br}px;
	  --cs-bl: ${bl}px;
	  --radius-sm: ${radSm}px;
	  --radius:    ${avg}px;
	  --radius-lg: ${radLg}px;
	  --color-icon: ${c['icon']};
	  --color-icon-hover: ${c['icon-hover']};
	  --color-icon-active: ${c['icon-active']};
	}
	.btn-sm, .btn-more { border-radius: ${brShorthand}; }
	html, body { font-family: ${fontFamily}; }
	* { scrollbar-color: ${c.primary} transparent; }
	${fontFace}`
	}
	
	function _tcUpdatePreview() {
	  const s = _tcState
	  const win = $('tc-preview-win')
	  if (!win) return
	
	  const body = $('pv-body')
	  const navActive = $('pv-nav-active')
	  const navInactive = $('pv-nav-inactive')
	  const track = $('pv-track')
	  const art = $('pv-art')
	  const trackTitle = $('pv-track-title')
	  const trackArtist = $('pv-track-artist')
	  const btn = $('pv-btn')
	  const btnSecondary = $('pv-btn-secondary')
	  const btnDisabled = $('pv-btn-disabled')
	  const divider = $('pv-divider')
	
	  const br = `${s.tl}px ${s.tr}px ${s.br}px ${s.bl}px`
	  const fontFamily = s.font ? `'${s.font}', sans-serif` : `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
	
	  if (body) {
	    body.style.background = s.colors['base-100']
	    body.style.color = s.colors['base-content']
	    body.style.fontFamily = fontFamily
	  }
	  if (navActive) {
	    navActive.style.color = s.colors.primary
	    navActive.style.background = s.colors['base-200']
	    navActive.style.borderRadius = br
	  }
	  if (navInactive) {
	    navInactive.style.color = s.colors['base-content']
	    navInactive.style.background = 'transparent'
	    navInactive.style.borderRadius = br
	  }
	  if (divider) { divider.style.background = s.colors['base-300'] }
	  if (track) {
	    track.style.background = s.colors['base-200']
	    track.style.borderRadius = br
	  }
	  if (art) {
	    art.style.background = s.colors['base-300']
	    art.style.borderRadius = `calc(${s.tl}px * 0.75)`
	  }
	  if (trackTitle) { trackTitle.style.color = s.colors['base-content'] }
	  if (trackArtist) { trackArtist.style.color = s.colors.primary; trackArtist.style.opacity = '1' }
	  if (btn) {
	    btn.style.background = s.colors.primary
	    btn.style.color = s.colors['primary-content']
	    btn.style.borderRadius = br
	  }
	  if (btnSecondary) {
	    btnSecondary.style.background = s.colors.secondary
	    btnSecondary.style.color = s.colors['secondary-content']
	    btnSecondary.style.borderRadius = br
	  }
	  if (btnDisabled) {
	    btnDisabled.style.background = s.colors['disabled-content']
	    btnDisabled.style.color = s.colors['primary-content']
	    btnDisabled.style.borderColor = 'transparent'
	    btnDisabled.style.borderRadius = br
	  }
	
	  if (s.font) _tcEnsureFont(s.font)
	}
	
	function _tcBuildColorRows() {
	  const list = $('tc-color-list')
	  if (!list) return
	  list.innerHTML = ''
	  TC_COLORS.forEach(({ key, label }) => {
	    const row = document.createElement('div')
	    row.className = 'tc-color-row'
	
	    const lbl = document.createElement('span')
	    lbl.className = 'tc-color-label'
	    lbl.textContent = label
	
	    // Hidden native color picker
	    const native = document.createElement('input')
	    native.type = 'color'
	    native.className = 'tc-color-native'
	    native.value = _tcState.colors[key]
	
	    // Colored swatch (clickable → opens native picker)
	    const swatch = document.createElement('div')
	    swatch.className = 'tc-swatch'
	    swatch.style.background = _tcState.colors[key]
	    swatch.title = 'Pick color'
	    swatch.addEventListener('click', () => native.click())
	
	    // Hex text input
	    const hex = document.createElement('input')
	    hex.type = 'text'
	    hex.className = 'tc-hex'
	    hex.value = _tcState.colors[key]
	    hex.spellcheck = false
	
	    const sync = (val) => {
	      _tcState.colors[key] = val
	      swatch.style.background = val
	      hex.value = val
	      native.value = val
	      _tcUpdatePreview()
	    }
	
	    native.addEventListener('input', () => sync(native.value))
	    hex.addEventListener('change', () => {
	      const v = hex.value.trim()
	      if (/^#[0-9a-fA-F]{3,8}$/.test(v)) sync(v)
	    })
	    hex.addEventListener('blur', () => {
	      const v = hex.value.trim()
	      if (/^#[0-9a-fA-F]{3,8}$/.test(v)) sync(v)
	      else hex.value = _tcState.colors[key]
	    })
	
	    row.append(lbl, native, swatch, hex)
	    list.appendChild(row)
	  })
	}
	
	function _tcEnsureFont(family) {
	  if (!family) return
	  if (document.querySelector(`link[data-gf="${CSS.escape(family)}"]`)) return
	  const link = document.createElement('link')
	  link.rel = 'stylesheet'
	  link.dataset.gf = family
	  link.href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@400;500;600;700&display=swap`
	  document.head.appendChild(link)
	}
	
	function _tcBuildFontGrid() {
	  const grid = $('tc-font-grid')
	  if (!grid) return
	  grid.innerHTML = ''
	
	  // Pre-load all fonts so the preview cards render correctly
	  TC_FONTS.forEach(({ value }) => { if (value) _tcEnsureFont(value) })
	
	  TC_FONTS.forEach(({ label, value }) => {
	    const card = document.createElement('div')
	    card.className = 'tc-font-card' + (_tcState.font === value ? ' active' : '')
	    card.dataset.font = value
	
	    const sample = document.createElement('div')
	    sample.className = 'tc-font-sample'
	    sample.textContent = 'Aa'
	    sample.style.fontFamily = value ? `'${value}', sans-serif` : `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
	
	    const name = document.createElement('div')
	    name.className = 'tc-font-name'
	    name.textContent = label
	
	    card.append(sample, name)
	    card.addEventListener('click', () => {
	      _tcState.font = value
	      grid.querySelectorAll('.tc-font-card').forEach(c => c.classList.remove('active'))
	      card.classList.add('active')
	      _tcUpdatePreview()
	    })
	    grid.appendChild(card)
	  })
	}
	
	function _tcBuildCorners() {
	  const container = $('tc-corners')
	  if (!container) return
	  container.innerHTML = ''
	
	  const corners = [
	    { key: 'tl', label: 'Top left' },
	    { key: 'tr', label: 'Top right' },
	    { key: 'br', label: 'Bottom right' },
	    { key: 'bl', label: 'Bottom left' },
	  ]
	
	  corners.forEach(({ key, label }) => {
	    const row = document.createElement('div')
	    row.className = 'tc-corner-row'
	
	    const lbl = document.createElement('span')
	    lbl.className = 'tc-corner-label'
	    lbl.textContent = label
	
	    const slider = document.createElement('input')
	    slider.type = 'range'
	    slider.className = 'tc-corner-slider'
	    slider.min = 0; slider.max = 48; slider.step = 1
	    slider.value = _tcState[key]
	
	    const val = document.createElement('span')
	    val.className = 'tc-corner-val'
	    val.textContent = `${_tcState[key]}px`
	
	    slider.addEventListener('input', () => {
	      _tcState[key] = Number(slider.value)
	      val.textContent = `${slider.value}px`
	      _tcUpdatePreview()
	      _tcUpdatePresetHighlight()
	    })
	
	    row.append(lbl, slider, val)
	    container.appendChild(row)
	  })
	
	  // Presets
	  const presetsEl = $('tc-corner-presets')
	  if (presetsEl) {
	    presetsEl.innerHTML = ''
	    TC_PRESETS.forEach(p => {
	      const btn = document.createElement('button')
	      btn.className = 'tc-corner-preset'
	      btn.textContent = p.label
	      btn.dataset.preset = p.label
	      btn.addEventListener('click', () => {
	        _tcState.tl = p.tl; _tcState.tr = p.tr
	        _tcState.br = p.br; _tcState.bl = p.bl
	        _tcBuildCorners()
	        _tcUpdatePreview()
	      })
	      presetsEl.appendChild(btn)
	    })
	  }
	  _tcUpdatePresetHighlight()
	}
	
	function _tcUpdatePresetHighlight() {
	  const presetsEl = $('tc-corner-presets')
	  if (!presetsEl) return
	  presetsEl.querySelectorAll('.tc-corner-preset').forEach(btn => {
	    const p = TC_PRESETS.find(x => x.label === btn.dataset.preset)
	    const active = p && p.tl === _tcState.tl && p.tr === _tcState.tr &&
	                   p.br === _tcState.br && p.bl === _tcState.bl
	    btn.classList.toggle('active', !!active)
	  })
	}
	
	function _tcBuildTabs() {
	  const overlay = $('theme-creator-overlay')
	  if (!overlay) return
	  overlay.querySelectorAll('.tc-tab').forEach(tab => {
	    tab.addEventListener('click', () => {
	      overlay.querySelectorAll('.tc-tab').forEach(t => t.classList.remove('active'))
	      overlay.querySelectorAll('.tc-tab-content').forEach(c => {
	        c.classList.remove('active')
	        c.style.display = 'none'
	      })
	      tab.classList.add('active')
	      const content = overlay.querySelector(`.tc-tab-content[data-tab="${tab.dataset.tab}"]`)
	      if (content) {
	        content.classList.add('active')
	        content.style.display = ''
	      }
	    })
	  })
	}
	
	function openThemeCreator(existingState) {
	  _tcState = existingState ? { ...existingState } : _tcDefaultState()
	  _tcEditingPath = existingState?._path || null
	
	  const nameInput = $('tc-name')
	  if (nameInput) nameInput.value = _tcState.name
	
	  // Reset to colors tab
	  const overlay = $('theme-creator-overlay')
	  if (!overlay) return
	  overlay.querySelectorAll('.tc-tab').forEach(t => t.classList.remove('active'))
	  overlay.querySelectorAll('.tc-tab-content').forEach(c => {
	    c.classList.remove('active')
	    c.style.display = 'none'
	  })
	  const firstTab = overlay.querySelector('.tc-tab')
	  const firstContent = overlay.querySelector('.tc-tab-content')
	  if (firstTab) firstTab.classList.add('active')
	  if (firstContent) {
	    firstContent.classList.add('active')
	    firstContent.style.display = ''
	  }
	
	  _tcBuildColorRows()
	  _tcBuildFontGrid()
	  _tcBuildCorners()
	  _tcUpdatePreview()
	
	  const saveBtn = $('tc-save-btn')
	  if (saveBtn) saveBtn.textContent = _tcEditingPath ? 'Save Changes' : 'Create Theme'
	
	  overlay.classList.add('open')
	}
	
	// Wire up theme creator events (once)
	;(function wireTc() {
	  _tcBuildTabs()
	
	  const overlay = $('theme-creator-overlay')
	  if (!overlay) return
	
	  // Close / cancel
	  const closeBtn = $('tc-close-btn')
	  const cancelBtn = $('tc-cancel-btn')
	  const close = () => overlay.classList.remove('open')
	  if (closeBtn) closeBtn.addEventListener('click', close)
	  if (cancelBtn) cancelBtn.addEventListener('click', close)
	  overlay.addEventListener('click', e => { if (e.target === overlay) close() })
	
	  // Name input sync
	  const nameInput = $('tc-name')
	  if (nameInput) nameInput.addEventListener('input', () => { _tcState.name = nameInput.value })
	
	  // Save / Create
	  const saveBtn = $('tc-save-btn')
	  if (saveBtn) saveBtn.addEventListener('click', async () => {
	    const name = (_tcState.name || 'My Theme').trim()
	    // Embed full state as a JSON comment so themes can be edited later
	    const stateJson = JSON.stringify({ ..._tcState, name })
	    const css = `/* cs-state: ${stateJson} */\n` + generateThemeCss(_tcState)
	    if (_tcState.font) _tcEnsureFont(_tcState.font)
	    injectCss(css)
	    showThemeToast(name)
	    close()
	    if (isElectron && api.saveThemeInline) {
	      // Pass existing path when editing so the IPC handler overwrites in place
	      const savedPath = await api.saveThemeInline(name, css, _tcEditingPath || undefined)
	      if (savedPath) _activeThemePath = savedPath
	    }
	    openThemesPanel()
	  })
	
	  // Export to clipboard
	  const exportBtn = $('tc-export-btn')
	  if (exportBtn) exportBtn.addEventListener('click', () => {
	    const json = JSON.stringify({
	      name: _tcState.name,
	      colors: _tcState.colors,
	      font: _tcState.font,
	      corners: { tl: _tcState.tl, tr: _tcState.tr, br: _tcState.br, bl: _tcState.bl },
	    }, null, 2)
	    navigator.clipboard.writeText(json).then(() => showThemeToast('Theme JSON copied!'))
	  })
	
	  // Load font file (Electron only)
	  const loadFontBtn = $('tc-load-font-btn')
	  if (loadFontBtn) {
	    if (!isElectron || !api.loadFontDialog) {
	      loadFontBtn.style.display = 'none'
	    } else {
	      loadFontBtn.addEventListener('click', async () => {
	        const result = await api.loadFontDialog()
	        if (!result) return
	        const { fontName, dataUrl } = result
	        // Inject @font-face into the document
	        const faceId = `tc-custom-font-${fontName.replace(/\W/g, '_')}`
	        if (!document.getElementById(faceId)) {
	          const s = document.createElement('style')
	          s.id = faceId
	          s.textContent = `@font-face { font-family: '${fontName}'; src: url('${dataUrl}'); font-weight: 100 900; }`
	          document.head.appendChild(s)
	        }
	        // Store the @font-face CSS so it gets embedded in the saved theme
	        if (!TC_FONTS.find(f => f.value === fontName)) {
	          TC_FONTS.push({ label: fontName, value: fontName, dataUrl })
	        }
	        _tcState.font = fontName
	        _tcState._customFontFace = `@font-face { font-family: '${fontName}'; src: url('${dataUrl}'); font-weight: 100 900; }`
	        _tcBuildFontGrid()
	        _tcUpdatePreview()
	      })
	    }
	  }
	
	  // Add Google Font by name
	  const gfontInput = $('tc-gfont-input')
	  const gfontAddBtn = $('tc-gfont-add-btn')
	  const addGFont = () => {
	    const name = gfontInput?.value.trim()
	    if (!name) return
	    if (!TC_FONTS.find(f => f.value === name)) {
	      TC_FONTS.push({ label: name, value: name })
	    }
	    _tcEnsureFont(name)
	    _tcState.font = name
	    if (gfontInput) gfontInput.value = ''
	    _tcBuildFontGrid()
	    _tcUpdatePreview()
	  }
	  if (gfontAddBtn) gfontAddBtn.addEventListener('click', addGFont)
	  if (gfontInput) gfontInput.addEventListener('keydown', e => { if (e.key === 'Enter') addGFont() })
	
	  // Import from clipboard
	  const importBtn = $('tc-import-btn')
	  if (importBtn) importBtn.addEventListener('click', async () => {
	    try {
	      const text = await navigator.clipboard.readText()
	      const parsed = JSON.parse(text)
	      if (parsed.colors) _tcState.colors = { ..._tcDefaultState().colors, ...parsed.colors }
	      if (parsed.font !== undefined) _tcState.font = parsed.font
	      if (parsed.corners) {
	        _tcState.tl = parsed.corners.tl ?? 8
	        _tcState.tr = parsed.corners.tr ?? 8
	        _tcState.br = parsed.corners.br ?? 8
	        _tcState.bl = parsed.corners.bl ?? 8
	      }
	      if (parsed.name) { _tcState.name = parsed.name; if (nameInput) nameInput.value = parsed.name }
	      _tcBuildColorRows(); _tcBuildFontGrid(); _tcBuildCorners(); _tcUpdatePreview()
	      showThemeToast('Theme imported!')
	    } catch { showThemeToast('Could not import — check clipboard') }
	  })
	})()

// Kick off
init()
