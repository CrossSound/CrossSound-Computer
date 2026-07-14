import { contextBridge, ipcRenderer } from 'electron'

// Expose a safe API surface to the renderer/UI
contextBridge.exposeInMainWorld('sc', {
  log: (...args: any[]) => ipcRenderer.send('renderer-log', ...args),
  setWindowTitle: (title: string) => ipcRenderer.invoke('set-window-title', title),
  // Auth
  auth: {
    login:     () => ipcRenderer.invoke('auth:login'),
    logout:    () => ipcRenderer.invoke('auth:logout'),
    status:    () => ipcRenderer.invoke('auth:status'),
    onSuccess: (cb: () => void)          => ipcRenderer.on('auth:success', cb),
    onError:   (cb: (msg: string) => void) => ipcRenderer.on('auth:error', (_e, msg) => cb(msg)),
  },

  // Me
  me: () => ipcRenderer.invoke('api:me'),

  // Likes
  likes: {
    tracks:      (limit?: number, offset?: number) => ipcRenderer.invoke('api:likes:tracks', limit, offset),
    playlists:   (limit?: number, offset?: number) => ipcRenderer.invoke('api:likes:playlists', limit, offset),
    addTrack:    (id: number) => ipcRenderer.invoke('api:likes:track:add', id),
    removeTrack: (id: number) => ipcRenderer.invoke('api:likes:track:remove', id),
  },

  // Playlists
  playlists: {
    list:     () => ipcRenderer.invoke('api:playlists'),
    get:      (id: number) => ipcRenderer.invoke('api:playlist', id),
    create:   (title: string, trackIds: number[], isPublic: boolean) =>
      ipcRenderer.invoke('api:playlist:create', title, trackIds, isPublic),
    delete:   (id: number) => ipcRenderer.invoke('api:playlist:delete', id),
    update:   (id: number, data: { title?: string; sharing?: string; tracks?: { id: number }[] }) =>
      ipcRenderer.invoke('api:playlist:update', id, data),
    addTrack: (playlistId: number, trackId: number) => ipcRenderer.invoke('api:playlist:track:add', playlistId, trackId),
  },

  // Comments
  comments: {
    post: (trackId: number, body: string, timestamp?: number) =>
      ipcRenderer.invoke('api:comments:post', trackId, body, timestamp),
  },

  // Tracks
  tracks: {
    get:     (id: number) => ipcRenderer.invoke('api:track', id),
    getV2:   (id: number) => ipcRenderer.invoke('api:track:v2', id),
    batch:   (ids: number[]) => ipcRenderer.invoke('api:tracks:batch', ids),
    related: (id: number) => ipcRenderer.invoke('api:track:related', id),
  },

  // Users
  users: {
    get:       (id: number) => ipcRenderer.invoke('api:user', id),
    followings: () => ipcRenderer.invoke('api:followings'),
    followers:  () => ipcRenderer.invoke('api:followers'),
    follow:    (id: number) => ipcRenderer.invoke('api:follow', id),
    unfollow:  (id: number) => ipcRenderer.invoke('api:unfollow', id),
  },

  // Feed
  stream:  (limit?: number) => ipcRenderer.invoke('api:stream', limit),
  history: (limit?: number) => ipcRenderer.invoke('api:history', limit),

  // Stations
  stations: {
    list:   () => ipcRenderer.invoke('api:stations'),
    tracks: (urn: string) => ipcRenderer.invoke('api:station:tracks', urn),
  },

  // Suggested users
  suggestedUsers: () => ipcRenderer.invoke('api:users:suggested'),

  // Discover
  discover: {
    mixed:       (limit?: number) => ipcRenderer.invoke('api:discover:mixed', limit),
    playHistory: (limit?: number) => ipcRenderer.invoke('api:discover:history', limit),
  },

  // Search
  search: (query: string, kind?: string, limit?: number) => ipcRenderer.invoke('api:search', query, kind, limit),

  // Config / session
  config:  () => ipcRenderer.invoke('api:config'),
  session: {
    save:    (s: { oauth_token: string; client_id: string }) => ipcRenderer.invoke('api:session:save', s),
    has:     () => ipcRenderer.invoke('api:session:has'),
    get:     () => ipcRenderer.invoke('api:session:get'),
    clear:   () => ipcRenderer.invoke('api:session:clear'),
    extract: () => ipcRenderer.invoke('api:session:extract'),
  },

  // Pagination
  nextPage: (href: string) => ipcRenderer.invoke('api:page:next', href),

  // Stream URL resolution. forceFresh bypasses the main-process CDN-URL cache so a
  // 404'd (expired) URL gets re-signed instead of re-served from cache.
  resolveStreamUrl: (url: string, forceFresh?: boolean) =>
    ipcRenderer.invoke('api:stream:url', url, forceFresh),

  // DRM encrypted stream resolution — returns { url, licenseAuthToken }
  resolveDrmStream: (transcodingUrl: string, trackAuth?: string) =>
    ipcRenderer.invoke('api:stream:drm-info', transcodingUrl, trackAuth),

  // DRM license proxy (main process makes the request with proper Origin)
  drmLicenseRequest: (params: { url: string; body: number[]; oauthToken?: string; trackAuth?: string }) =>
    ipcRenderer.invoke('drm:license', params),

  // Window controls
  minimize:     () => ipcRenderer.send('window-minimize'),
  maximize:     () => ipcRenderer.send('window-maximize'),
  close:        () => ipcRenderer.send('window-close'),
  openExternal: (url: string) => ipcRenderer.send('open-external', url),

  // Settings
  getSettings:  () => ipcRenderer.invoke('get-settings'),
  saveSettings: (updates: Record<string, unknown>) => ipcRenderer.invoke('save-settings', updates),

  // Playback state → main (for tray/taskbar/Discord/Last.FM)
  sendPlaybackState: (state: Record<string, unknown>) => ipcRenderer.send('crosssound-playback-state', state),

  // Media actions ← main (hotkeys / tray)
  onMediaAction: (cb: (payload: { action: string }) => void) =>
    ipcRenderer.on('crosssound-media-action', (_e, payload) => cb(payload)),

  // Last.FM
  lastfmGetAuthToken:  (apiKey: string, apiSecret: string) =>
    ipcRenderer.invoke('lastfm-get-auth-token', { apiKey, apiSecret }),
  lastfmCompleteAuth:  (apiKey: string, apiSecret: string, token: string) =>
    ipcRenderer.invoke('lastfm-complete-auth', { apiKey, apiSecret, token }),

  // Tuneshine
  tuneshineDiscover: () => ipcRenderer.invoke('tuneshine:discover'),
  tuneshinePing:     (url: string) => ipcRenderer.invoke('tuneshine:ping', url),
  tuneshineState:    (url: string) => ipcRenderer.invoke('tuneshine:state', url),
  tuneshinePush:     (url: string, meta: { imageUrl: string; trackName: string; artistName: string; albumName?: string; serviceName?: string }) =>
    ipcRenderer.invoke('tuneshine:push', url, meta),
  tuneshineClear:    (url: string) => ipcRenderer.invoke('tuneshine:clear', url),

  // Themes
  getThemes:    () => ipcRenderer.invoke('get-themes'),
  getLastTheme: () => ipcRenderer.invoke('get-last-theme'),
  loadTheme:    () => ipcRenderer.invoke('load-theme-dialog'),
  applyTheme:   (themePath: string) => ipcRenderer.invoke('read-theme-css', themePath),
  saveTheme:    (name: string, themePath: string) => ipcRenderer.invoke('save-theme', { name, path: themePath }),
  saveThemeInline: (name: string, cssContent: string, existingPath?: string) => ipcRenderer.invoke('save-theme-inline', { name, cssContent, existingPath }),
  loadFontDialog:  () => ipcRenderer.invoke('load-font-dialog'),
  deleteTheme:  (themePath: string) => ipcRenderer.invoke('delete-theme', themePath),
  onApplyTheme: (cb: (data: { cssContent: string; path: string }) => void) =>
    ipcRenderer.on('apply-theme', (_e, data) => cb(data)),
  onClearTheme: (cb: () => void) => ipcRenderer.on('clear-theme', cb),

  // Playback state
  savePlaybackState: (state: Record<string, unknown>) => ipcRenderer.invoke('playback:save', state),
  loadPlaybackState: () => ipcRenderer.invoke('playback:load'),

  // Tor events
  onTorLog:          (cb: (line: string) => void) => ipcRenderer.on('tor-log', (_e, line) => cb(line)),
  onTorBootstrapped: (cb: () => void)             => ipcRenderer.on('tor-bootstrapped', cb),
  onTorStopped:      (cb: () => void)             => ipcRenderer.on('tor-process-stopped', cb),
  onTorProxyToggled: (cb: (enabled: boolean) => void) =>
    ipcRenderer.on('tor-proxy-toggled', (_e, enabled) => cb(enabled)),
  torGetStatus:    () => ipcRenderer.invoke('tor-get-status'),
  torStart:        () => ipcRenderer.invoke('tor-start'),
  torStop:         () => ipcRenderer.invoke('tor-stop'),
  torNewIdentity:  () => ipcRenderer.invoke('tor-new-identity'),
  torDownload:     () => ipcRenderer.invoke('tor-download'),
  torReadTorrc:    () => ipcRenderer.invoke('tor-read-torrc'),
  torWriteTorrc:   (content: string) => ipcRenderer.invoke('tor-write-torrc', content),
})
