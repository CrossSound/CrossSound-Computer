import { TokenData, isExpired, refreshToken, saveToken, clearSession, AUTH_CONFIG, SessionData } from './auth'

const API = 'https://api.soundcloud.com'
const API_V2 = 'https://api-v2.soundcloud.com'
const SECURE = 'https://secure.soundcloud.com'

// --- Types ---

export interface User {
  id: number
  permalink: string
  username: string
  full_name: string
  avatar_url: string
  followers_count: number
  followings_count: number
  track_count: number
  playlist_count: number
}

export interface Track {
  id: number
  title: string
  permalink_url: string
  duration: number
  artwork_url: string | null
  stream_url: string
  user: User
  likes_count: number
  playback_count: number
  genre: string
  tag_list: string
}

export interface TrackStreams {
  hls_aac_160_url: string | null
  http_mp3_128_url: string | null
  hls_mp3_128_url: string | null
  preview_mp3_128_url: string | null
}

export interface Playlist {
  id: number
  title: string
  permalink_url: string
  artwork_url: string | null
  track_count: number
  duration: number
  user: User
  tracks: Track[]
  is_album: boolean
}

export interface Comment {
  id: number
  body: string
  timestamp: number
  created_at: string
  user: User
}

export interface Activity {
  type: string
  created_at: string
  origin: Track | Playlist
}

export interface SystemPlaylist {
  urn: string
  permalink_url: string
  title: string
  description: string | null
  short_description: string | null
  artwork_url: string | null
}

export interface MixedSelection {
  urn: string
  title: string
  tracking_feature_name: string
  items: { collection: SystemPlaylist[] }
}

export interface HistoryContext {
  played_at: number
  kind: 'system-playlist' | 'playlist' | 'station' | 'track'
  context_urn: string
  system_playlist: SystemPlaylist | null
  playlist: Playlist | null
  station: { title: string; artwork_url: string | null; urn: string } | null
}

export interface SearchResult<T> {
  collection: T[]
  next_href: string | null
  total_results?: number
}

export type SearchKind = 'tracks' | 'playlists' | 'albums' | 'users'

function trackUrn(id: number) { return `soundcloud:tracks:${id}` }
function playlistUrn(id: number) { return `soundcloud:playlists:${id}` }
function userUrn(id: number) { return `soundcloud:users:${id}` }

// Read the real expiry from a CloudFront-signed CDN URL.
// Falls back to 4 minutes if the URL doesn't carry expiry params.
function _parseCdnExpiry(cdnUrl: string): number {
  try {
    const p = new URL(cdnUrl).searchParams
    // CloudFront signed URLs: X-Amz-Date + X-Amz-Expires (relative seconds)
    const amzDate = p.get('X-Amz-Date')     // e.g. "20240101T120000Z"
    const amzExp  = p.get('X-Amz-Expires')  // seconds from signing
    if (amzDate && amzExp) {
      const signed = Date.parse(
        amzDate.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z')
      )
      if (!isNaN(signed)) return signed + parseInt(amzExp, 10) * 1000 - 30_000 // 30s safety margin
    }
    // Some URLs use a plain Unix timestamp `Expires` param
    const exp = p.get('Expires')
    if (exp) return parseInt(exp, 10) * 1000 - 30_000
  } catch {}
  return Date.now() + 4 * 60 * 1000 // 4-minute fallback
}

// --- Client ---

export class SoundCloudClient {
  private token: TokenData | null = null
  private session: SessionData | null = null
  private onTokenRefreshed?: (token: TokenData) => void
  // Deduplication map — concurrent resolveStreamUrl calls for the same URL
  // share a single in-flight promise instead of each making their own request.
  private _inflight = new Map<string, Promise<string>>()
  // Short-lived cache for resolved CDN URLs (2 min TTL). Prevents re-resolving
  // when playTrack fires shortly after a pre-resolve near end of previous track.
  private _streamCache = new Map<string, { url: string; expires: number }>()

  constructor(token?: TokenData, onTokenRefreshed?: (token: TokenData) => void, session?: SessionData) {
    this.token = token ?? null
    this.session = session ?? null
    this.onTokenRefreshed = onTokenRefreshed
  }

  setToken(token: TokenData): void {
    console.log(`[auth:client] setToken — access_token=${token.access_token.slice(0, 8)}… expires_in=${Math.round((token.expires_at - Date.now()) / 1000)}s`)
    this.token = token
  }

  setSession(session: SessionData | null): void {
    if (session) {
      console.log(`[auth:client] setSession — oauth_token=${session.oauth_token.slice(0, 10)}… client_id=${session.client_id.slice(0, 8)}…`)
    } else {
      console.log('[auth:client] setSession — cleared (null)')
    }
    this.session = session
  }

  private async getValidToken(): Promise<string> {
    if (!this.token) {
      // No PKCE token — fall back to session credentials if available
      if (this.session) return this.session.oauth_token
      throw new Error('Not authenticated')
    }
    const expired = isExpired(this.token)
    if (expired) {
      const secsLeft = Math.round((this.token.expires_at - Date.now()) / 1000)
      console.log(`[auth:token] getValidToken — EXPIRED (${secsLeft}s past), refreshing via PKCE refresh_token…`)
      try {
        this.token = await refreshToken(this.token)
        saveToken(this.token)
        this.onTokenRefreshed?.(this.token)
        console.log(`[auth:token] refreshed OK — new access_token=${this.token.access_token.slice(0, 8)}… expires_in=${Math.round((this.token.expires_at - Date.now()) / 1000)}s`)
      } catch (err: any) {
        // If SoundCloud's refresh endpoint is down (5xx), fall back to the
        // existing access token — it may still be accepted by the API.
        if (!err.serverError) throw err
        console.warn('[auth:token] Token refresh returned server error, retrying with existing token')
      }
    }
    return this.token.access_token
  }

  private async forceRefreshToken(): Promise<string> {
    if (!this.token) throw new Error('Not authenticated')
    console.log('[auth:token] forceRefreshToken — forcing PKCE refresh')
    this.token = await refreshToken(this.token)
    saveToken(this.token)
    this.onTokenRefreshed?.(this.token)
    console.log(`[auth:token] forceRefresh OK — new access_token=${this.token.access_token.slice(0, 8)}… expires_in=${Math.round((this.token.expires_at - Date.now()) / 1000)}s`)
    return this.token.access_token
  }

  private async get<T>(url: string, params?: Record<string, string>): Promise<T> {
    const buildUrl = (useSession: boolean) => {
      const full = new URL(url)
      if (params) Object.entries(params).forEach(([k, v]) => full.searchParams.set(k, v))
      if (useSession && this.session) {
        full.searchParams.set('client_id', this.session.client_id)
      } else if (url.startsWith(API_V2)) {
        full.searchParams.set('client_id', AUTH_CONFIG.clientId)
      }
      return full.toString()
    }

    // Use session credentials when: (a) it's a v2 URL and we have session, or
    // (b) we have no PKCE token and session is our only auth
    const usingSession = !!this.session && (url.startsWith(API_V2) || !this.token)
    let authToken: string
    if (usingSession) {
      authToken = this.session!.oauth_token
    } else {
      authToken = await this.getValidToken()
    }

    const urlStr = buildUrl(usingSession)
    console.log(`[API] GET ${urlStr}`)
    const res = await fetch(urlStr, { headers: { Authorization: `OAuth ${authToken}` } })
    console.log(`[API] ${res.status} ${urlStr}`)

    if (res.status === 401) {
      console.log(`[auth:recovery] 401 on ${url} — attempting token recovery`)
      console.log(`[auth:recovery] current auth mode: ${usingSession ? 'V2 session' : 'PKCE'} hasPkce=${!!this.token} hasSession=${!!this.session}`)
      let retryToken: string | null = null
      if (usingSession) {
        // Session token expired — clear it and fall back to PKCE
        console.log('[auth:recovery] V2 session rejected — clearing session, falling back to PKCE')
        clearSession()
        this.session = null
        if (this.token) {
          retryToken = await this.getValidToken()
          console.log(`[auth:recovery] PKCE fallback token: ${retryToken.slice(0, 8)}…`)
        } else {
          console.warn('[auth:recovery] no PKCE token available — cannot retry')
        }
      } else if (this.token) {
        // PKCE access token rejected — force refresh and retry
        console.log('[auth:recovery] PKCE token rejected — forcing refresh')
        try {
          retryToken = await this.forceRefreshToken()
          console.log(`[auth:recovery] PKCE force-refresh OK — new token: ${retryToken.slice(0, 8)}…`)
        } catch (refreshErr) {
          console.warn('[auth:recovery] PKCE force-refresh FAILED:', refreshErr)
        }
      }
      if (retryToken !== null) {
        const retryUrlStr = buildUrl(false)
        const retryRes = await fetch(retryUrlStr, { headers: { Authorization: `OAuth ${retryToken}` } })
        console.log(`[auth:recovery] retry ${retryRes.status} ${url}`)
        if (!retryRes.ok) throw new Error(`API error ${retryRes.status}: ${await retryRes.text()}`)
        return retryRes.json() as Promise<T>
      }
    }

    if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
    return res.json() as Promise<T>
  }

  private async post<T>(url: string, body?: unknown): Promise<T> {
    const token = await this.getValidToken()
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `OAuth ${token}`,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
    return res.json() as Promise<T>
  }

  private async put(url: string): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(url, {
      method: 'PUT',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  private async del(url: string): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  // --- Me ---

  getMe(): Promise<User> {
    // Use v2 when session is available; fall back to v1 with PKCE token
    return this.session ? this.get(`${API_V2}/me`) : this.get(`${API}/me`)
  }

  // --- Feed ---

  getActivities(limit = 50): Promise<SearchResult<Activity>> {
    return this.get(`${API}/me/activities`, {
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  getFeedTracks(limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/me/feed/tracks`, {
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  getFollowingsTracks(limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/me/followings/tracks`, {
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  // --- Likes ---

  getLikedTracks(limit = 50, offset = 0): Promise<SearchResult<Track>> {
    return this.get(`${API}/me/likes/tracks`, {
      limit: String(limit),
      offset: String(offset),
      linked_partitioning: '1',
    })
  }

  getLikedPlaylists(limit = 50, offset = 0): Promise<SearchResult<Playlist>> {
    return this.get(`${API}/me/likes/playlists`, {
      limit: String(limit),
      offset: String(offset),
      linked_partitioning: '1',
    })
  }

  likeTrack(trackId: number): Promise<void> {
    return this.del(`${API}/likes/tracks/${trackUrn(trackId)}`)
      .catch(() => {}) // ignore if already liked; use post below
      .then(() => {}) as Promise<void>
  }

  async likeTrackPost(trackId: number): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(`${API}/likes/tracks/${trackUrn(trackId)}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  unlikeTrack(trackId: number): Promise<void> {
    return this.del(`${API}/likes/tracks/${trackUrn(trackId)}`)
  }

  async likePlaylist(playlistId: number): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(`${API}/likes/playlists/${playlistUrn(playlistId)}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  unlikePlaylist(playlistId: number): Promise<void> {
    return this.del(`${API}/likes/playlists/${playlistUrn(playlistId)}`)
  }

  // --- Reposts ---

  getMyRepostedTracks(limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/me/reposts/tracks`, { limit: String(limit), linked_partitioning: '1' })
  }

  getMyRepostedPlaylists(limit = 50): Promise<SearchResult<Playlist>> {
    return this.get(`${API}/me/reposts/playlists`, { limit: String(limit), linked_partitioning: '1' })
  }

  async repostTrack(trackId: number): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(`${API}/reposts/tracks/${trackUrn(trackId)}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  unRepostTrack(trackId: number): Promise<void> {
    return this.del(`${API}/reposts/tracks/${trackUrn(trackId)}`)
  }

  async repostPlaylist(playlistId: number): Promise<void> {
    const token = await this.getValidToken()
    const res = await fetch(`${API}/reposts/playlists/${playlistUrn(playlistId)}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${token}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
  }

  unRepostPlaylist(playlistId: number): Promise<void> {
    return this.del(`${API}/reposts/playlists/${playlistUrn(playlistId)}`)
  }

  getUserRepostedTracks(userId: number, limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/users/${userUrn(userId)}/reposts/tracks`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserRepostedPlaylists(userId: number, limit = 50): Promise<SearchResult<Playlist>> {
    return this.get(`${API}/users/${userUrn(userId)}/reposts/playlists`, { limit: String(limit), linked_partitioning: '1' })
  }

  // --- Playlists ---

  getMyPlaylists(limit = 50): Promise<Playlist[]> {
    return this.get(`${API}/me/playlists`, { limit: String(limit) })
  }

  getPlaylist(id: number): Promise<Playlist> {
    return this.get(`${API}/playlists/${playlistUrn(id)}`)
  }

  getPlaylistTracks(id: number, limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/playlists/${playlistUrn(id)}/tracks`, { limit: String(limit), linked_partitioning: '1' })
  }

  getPlaylistReposters(id: number, limit = 50): Promise<SearchResult<User>> {
    return this.get(`${API}/playlists/${playlistUrn(id)}/reposters`, { limit: String(limit), linked_partitioning: '1' })
  }

  createPlaylist(title: string, trackIds: number[], isPublic = false): Promise<Playlist> {
    return this.post(`${API}/playlists`, {
      playlist: {
        title,
        sharing: isPublic ? 'public' : 'private',
        tracks: trackIds.map(id => ({ id })),
      },
    })
  }

  async updatePlaylist(id: number, data: Partial<{ title: string; sharing: string; tracks: { id: number }[] }>): Promise<Playlist> {
    const token = await this.getValidToken()
    const params = new URLSearchParams()
    if (data.title) params.append('playlist[title]', data.title)
    if (data.sharing) params.append('playlist[sharing]', data.sharing)
    if (data.tracks) {
      for (const t of data.tracks) params.append('playlist[tracks][][id]', String(t.id))
    }
    const res = await fetch(`${API}/playlists/${playlistUrn(id)}`, {
      method: 'PUT',
      headers: { Authorization: `OAuth ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
    return res.json() as Promise<Playlist>
  }

  deletePlaylist(id: number): Promise<void> {
    return this.del(`${API}/playlists/${playlistUrn(id)}`)
  }

  // --- Tracks ---

  getTrack(id: number): Promise<Track> {
    return this.get(`${API}/tracks/${trackUrn(id)}`)
  }

  // v2 track includes media.transcodings with full-stream URLs
  getTrackV2(id: number): Promise<Track & { media?: { transcodings: Array<{ url: string; format: { protocol: string; mime_type: string } }> } }> {
    return this.get(`${API_V2}/tracks/${id}`)
  }

  // Batch-fetch multiple tracks via v2 in one request (up to 50 per call).
  async getTracksBatch(ids: number[]): Promise<Track[]> {
    if (!ids.length) return []
    const results: Track[] = []
    // SoundCloud v2 accepts up to 50 ids per request
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50)
      const data = await this.get<Track[]>(`${API_V2}/tracks`, { ids: chunk.join(',') })
      if (Array.isArray(data)) results.push(...data)
    }
    return results
  }

  async updateTrack(id: number, data: Partial<{ title: string; description: string; sharing: string; genre: string; tag_list: string }>): Promise<Track> {
    const token = await this.getValidToken()
    const res = await fetch(`${API}/tracks/${trackUrn(id)}`, {
      method: 'PUT',
      headers: { Authorization: `OAuth ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ track: data }),
    })
    if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`)
    return res.json() as Promise<Track>
  }

  deleteTrack(id: number): Promise<void> {
    return this.del(`${API}/tracks/${trackUrn(id)}`)
  }

  getTrackStreams(id: number): Promise<TrackStreams> {
    return this.get(`${API}/tracks/${trackUrn(id)}/streams`)
  }

  getTrackComments(id: number, limit = 50): Promise<SearchResult<Comment>> {
    return this.get(`${API}/tracks/${trackUrn(id)}/comments`, { limit: String(limit), linked_partitioning: '1' })
  }

  postTrackComment(id: number, body: string, timestamp?: number): Promise<Comment> {
    return this.post(`${API}/tracks/${trackUrn(id)}/comments`, {
      comment: { body, ...(timestamp !== undefined ? { timestamp } : {}) }
    })
  }

  getTrackFavoriters(id: number, limit = 50): Promise<SearchResult<User>> {
    return this.get(`${API}/tracks/${trackUrn(id)}/favoriters`, { limit: String(limit), linked_partitioning: '1' })
  }

  getTrackReposters(id: number, limit = 50): Promise<SearchResult<User>> {
    return this.get(`${API}/tracks/${trackUrn(id)}/reposters`, { limit: String(limit), linked_partitioning: '1' })
  }

  getRelatedTracks(id: number, limit = 20): Promise<SearchResult<Track>> {
    return this.get(`${API}/tracks/${trackUrn(id)}/related`, { limit: String(limit) })
  }

  getMyTracks(limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/me/tracks`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserTracks(userId: number, limit = 50): Promise<Track[]> {
    return this.get(`${API}/users/${userUrn(userId)}/tracks`, { limit: String(limit) })
  }

  // --- Users ---

  getUser(id: number): Promise<User> {
    return this.get(`${API}/users/${userUrn(id)}`)
  }

  getUserPlaylists(userId: number, limit = 50): Promise<Playlist[]> {
    return this.get(`${API}/users/${userUrn(userId)}/playlists`, { limit: String(limit) })
  }

  getUserLikedTracks(userId: number, limit = 50): Promise<SearchResult<Track>> {
    return this.get(`${API}/users/${userUrn(userId)}/likes/tracks`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserLikedPlaylists(userId: number, limit = 50): Promise<SearchResult<Playlist>> {
    return this.get(`${API}/users/${userUrn(userId)}/likes/playlists`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserFollowers(userId: number, limit = 200): Promise<SearchResult<User>> {
    return this.get(`${API}/users/${userUrn(userId)}/followers`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserFollowings(userId: number, limit = 200): Promise<SearchResult<User>> {
    return this.get(`${API}/users/${userUrn(userId)}/followings`, { limit: String(limit), linked_partitioning: '1' })
  }

  getUserWebProfiles(userId: number): Promise<{ collection: Array<{ url: string; title: string; network: string }> }> {
    return this.get(`${API}/users/${userUrn(userId)}/web-profiles`)
  }

  getFollowings(limit = 200): Promise<SearchResult<User>> {
    return this.get(`${API}/me/followings`, {
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  getFollowers(limit = 200): Promise<SearchResult<User>> {
    return this.get(`${API}/me/followers`, {
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  followUser(userId: number): Promise<void> {
    return this.put(`${API}/me/followings/${userUrn(userId)}`)
  }

  unfollowUser(userId: number): Promise<void> {
    return this.del(`${API}/me/followings/${userUrn(userId)}`)
  }

  // --- Search ---

  search(query: string, kind: SearchKind = 'tracks', limit = 20): Promise<SearchResult<Track | Playlist | User>> {
    const endpoint = kind === 'tracks' ? `${API_V2}/search/tracks`
      : kind === 'playlists' ? `${API_V2}/search/playlists`
      : kind === 'albums' ? `${API_V2}/search/albums`
      : `${API_V2}/search/users`
    return this.get(endpoint, {
      q: query,
      limit: String(limit),
      linked_partitioning: '1',
    })
  }

  // --- Stations (v2, requires session) ---

  getStations(limit = 20): Promise<SearchResult<SystemPlaylist>> {
    return this.get(`${API_V2}/me/library/stations`, { limit: String(limit) })
  }

  getStationTracks(urn: string, limit = 20): Promise<SearchResult<Track>> {
    return this.get(`${API_V2}/stations/${encodeURIComponent(urn)}/tracks`, { limit: String(limit) })
  }

  getSuggestedUsers(limit = 20): Promise<SearchResult<User>> {
    return this.get(`${API_V2}/me/suggested/users/who_to_follow`, { limit: String(limit) })
  }

  // --- Discover (v2 only) ---

  getMixedSelections(limit = 10): Promise<SearchResult<MixedSelection>> {
    return this.get(`${API_V2}/mixed-selections`, { limit: String(limit) })
  }

  getPlayHistory(limit = 20): Promise<SearchResult<HistoryContext>> {
    return this.get(`${API_V2}/me/play-history/contexts`, { limit: String(limit) })
  }


  // --- Resolve ---

  resolve(url: string): Promise<Track | Playlist | User> {
    return this.get(`${API}/resolve`, { url })
  }

  // --- Sign out ---

  async signOut(): Promise<void> {
    if (!this.token) return
    const token = this.token.access_token
    this.token = null
    await fetch(`${SECURE}/sign-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
    }).catch(() => {})
  }

  // --- Stream URL resolution ---

  /** Resolves a SoundCloud stream/transcoding URL to a playable CDN URL.
   *  Deduplicates concurrent calls for the same URL — only one network request
   *  is made, and all callers share the result.
   *  Handles 429 rate-limiting with exponential backoff (up to 3 retries).
   *  Handles 401 with auth fallback (session → PKCE, or force-refresh). */
  async resolveStreamUrl(streamUrl: string, forceFresh = false): Promise<string> {
    // forceFresh: a prior resolve 404'd at playback — drop the cached CDN URL so we
    // re-sign a fresh one below instead of handing back the same dead entry.
    if (forceFresh) this._streamCache.delete(streamUrl)
    // Check short-lived cache first (pre-resolved URLs from end-of-track prefetch)
    const cached = this._streamCache.get(streamUrl)
    if (cached && cached.expires > Date.now()) {
      console.log(`[auth:stream] cache hit for ${new URL(streamUrl).pathname}`)
      return cached.url
    }
    this._streamCache.delete(streamUrl) // expired

    // Deduplicate: if there's already an in-flight request for this exact URL,
    // return the same promise instead of making another network call.
    const existing = this._inflight.get(streamUrl)
    if (existing) {
      console.log(`[auth:stream] dedup — joining existing request for ${new URL(streamUrl).pathname}`)
      return existing
    }
    const promise = this._resolveStreamUrlInner(streamUrl)
    this._inflight.set(streamUrl, promise)
    try {
      const cdnUrl = await promise
      // Read expiry from the CDN URL itself; fall back to 4 minutes if not present
      const ttl = _parseCdnExpiry(cdnUrl)
      this._streamCache.set(streamUrl, { url: cdnUrl, expires: ttl })
      return cdnUrl
    } finally {
      this._inflight.delete(streamUrl)
    }
  }

  private async _resolveStreamUrlInner(streamUrl: string): Promise<string> {
    const MAX_RETRIES = 3
    let lastError: Error | null = null

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      // On retry, wait with exponential backoff: 1s, 2s, 4s
      if (attempt > 0) {
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 4000)
        console.log(`[auth:stream] retry ${attempt}/${MAX_RETRIES} after ${delay}ms`)
        await new Promise(r => setTimeout(r, delay))
      }

      const isV2 = streamUrl.startsWith(API_V2)
      const url = new URL(streamUrl)
      let authToken: string
      let usingSession = false

      if (isV2 && this.session) {
        url.searchParams.set('client_id', this.session.client_id)
        authToken = this.session.oauth_token
        usingSession = true
      } else {
        authToken = await this.getValidToken()
        if (isV2) url.searchParams.set('client_id', AUTH_CONFIG.clientId)
      }

      const t0 = Date.now()
      const res = await fetch(url.toString(), {
        headers: { Authorization: `OAuth ${authToken}` },
        redirect: 'manual',
      })
      const ms = Date.now() - t0
      console.log(`[API] STREAM ${res.status} (${ms}ms) ${url.pathname}`)

      // Redirect → CDN URL
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        return res.headers.get('location') ?? streamUrl
      }

      // Success → parse JSON for CDN URL
      if (res.ok) {
        try {
          const j = await res.json()
          if (j.url) return j.url
        } catch { /* body wasn't JSON, fall through */ }
        return streamUrl
      }

      // 429 Too Many Requests → backoff and retry
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after')
        const wait = retryAfter ? parseInt(retryAfter, 10) * 1000 : null
        console.warn(`[auth:stream] 429 rate-limited (${ms}ms), retry-after=${retryAfter ?? 'none'}`)
        if (wait && wait > 0 && wait <= 10000) {
          await new Promise(r => setTimeout(r, wait))
        }
        lastError = new Error(`Stream resolve rate-limited: HTTP 429`)
        continue
      }

      // 401 Unauthorized → try auth recovery once, then continue retry loop
      if (res.status === 401) {
        console.warn(`[auth:stream] 401 on stream resolve — recovering auth`)
        if (usingSession) {
          console.log('[auth:stream] clearing V2 session, falling back to PKCE')
          clearSession()
          this.session = null
        } else if (this.token) {
          try {
            await this.forceRefreshToken()
          } catch (e) {
            console.warn('[auth:stream] force refresh failed:', e)
          }
        }
        lastError = new Error(`Stream resolve unauthorized: HTTP 401`)
        continue
      }

      // Other errors — don't retry
      console.warn(`[auth:stream] FAILED ${res.status} (${ms}ms)`)
      throw new Error(`Stream resolve failed: HTTP ${res.status}`)
    }

    throw lastError ?? new Error('Stream resolve failed after retries')
  }

  // --- DRM encrypted stream resolution ---

  /**
   * Resolves an encrypted transcoding URL and returns both the manifest URL
   * and the licenseAuthToken needed for Widevine DRM license acquisition.
   */
  async resolveEncryptedStream(
    transcodingUrl: string,
    trackAuth?: string
  ): Promise<{ url: string; licenseAuthToken: string }> {
    const url = new URL(transcodingUrl)
    let authToken: string
    if (this.session) {
      url.searchParams.set('client_id', this.session.client_id)
      authToken = this.session.oauth_token
    } else {
      authToken = await this.getValidToken()
      url.searchParams.set('client_id', AUTH_CONFIG.clientId)
    }
    if (trackAuth) url.searchParams.set('track_authorization', trackAuth)
    console.log(`[STREAM] resolve encrypted transcoding URL:`)
    console.log(`  → ${url.toString()}`)
    const res = await fetch(url.toString(), {
      headers: { Authorization: `OAuth ${authToken}` },
    })
    console.log(`[STREAM] resolve encrypted → ${res.status}`)
    if (!res.ok) throw new Error(`DRM stream resolve failed: HTTP ${res.status}`)
    const json = await res.json() as { url?: string; licenseAuthToken?: string }
    if (!json.url || !json.licenseAuthToken) {
      throw new Error('Missing url or licenseAuthToken in DRM stream response')
    }
    console.log(`[STREAM] ✓ Fetched DRM manifest URL:`)
    console.log(`  → ${json.url}`)
    console.log(`  → License auth token: ${json.licenseAuthToken.slice(0, 40)}...`)
    return { url: json.url, licenseAuthToken: json.licenseAuthToken }
  }

  // --- Pagination ---

  async fetchNextPage<T>(nextHref: string): Promise<SearchResult<T>> {
    const url = new URL(nextHref)
    let authToken: string
    if (nextHref.startsWith(API_V2) && this.session) {
      url.searchParams.set('client_id', this.session.client_id)
      authToken = this.session.oauth_token
    } else {
      authToken = await this.getValidToken()
      if (nextHref.startsWith(API_V2)) url.searchParams.set('client_id', AUTH_CONFIG.clientId)
    }
    const res = await fetch(url.toString(), {
      headers: { Authorization: `OAuth ${authToken}` },
    })
    if (!res.ok) throw new Error(`API error ${res.status}`)
    return res.json() as Promise<SearchResult<T>>
  }
}
