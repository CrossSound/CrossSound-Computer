// Load .env from project root in dev, or from app resources when packaged
import * as dotenv from 'dotenv'
;(function loadEnv() {
  const fs = require('fs') as typeof import('fs')
  const resourcesEnv = fs.existsSync(`${process.resourcesPath}/.env`)
    ? `${process.resourcesPath}/.env`
    : undefined
  dotenv.config(resourcesEnv ? { path: resourcesEnv } : {})
})()
import { app, BrowserWindow, ipcMain, shell, dialog, session, net, protocol } from 'electron'
import * as path from 'path'
import * as crypto from 'crypto'
import * as fsSync from 'fs'
import {
  buildAuthUrl,
  exchangeCode,
  generatePKCE,
  loadToken,
  saveToken,
  clearToken,
  loadSession,
  saveSession,
  clearSession,
  AUTH_CONFIG,
  type SessionData,
} from '../api/auth'
import { SoundCloudClient } from '../api/soundcloud'
import { Player } from '../api/player'
import { waitForCallback, stop as stopCallbackServer } from './callback-server'
import * as tuneshine from '../api/tuneshine'
import { initCdm, setupLicenseCors, registerLicenseProxy, registerDrmStreamHandler } from './drm'

// Fix EPIPE errors when console is detached in production builds
;(function patchConsole() {
  // Check if stdout/stderr are writable before logging
  const isWritable = (stream: NodeJS.WriteStream) => {
    return stream && !stream.destroyed && stream.writable
  }

  const safeLog = (method: 'log' | 'error' | 'warn' | 'info' | 'debug') => {
    const original = console[method]
    console[method] = (...args: any[]) => {
      // Only log if the stream is writable
      const targetStream = method === 'error' || method === 'warn'
        ? process.stderr
        : process.stdout

      if (!isWritable(targetStream)) {
        // Stream not writable, silently skip
        return
      }

      try {
        original.apply(console, args)
      } catch (err: any) {
        // Silently ignore EPIPE and other write errors
        if (err?.code !== 'EPIPE' && err?.code !== 'ERR_STREAM_DESTROYED') {
          // Still report unexpected errors (but don't throw)
          process.stderr?.write?.(`Console error: ${err}\n`)
        }
      }
    }
  }

  safeLog('log')
  safeLog('error')
  safeLog('warn')
  safeLog('info')
  safeLog('debug')
})()

console.log('Client ID:', process.env.SC_CLIENT_ID)
console.log('Client Secret:', process.env.SC_CLIENT_SECRET)
console.log('Redirect URI:', process.env.SC_REDIRECT_URI)

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createSystemTray, updateTrayMenu }                          = require('../../features/systemtray.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { updateTaskbarButtons, registerMediaKeys, reregisterMediaKeys, unregisterMediaKeys } = require('../../features/playback.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadSettings, saveSettings, getSettings }                   = require('../../features/settings.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const notifications                                                  = require('../../features/notifications.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { checkForUpdates }                                           = require('../../features/updater.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadedThemes, loadSavedThemes, saveThemes, saveLastTheme, loadLastTheme } = require('../../features/themes.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const discordrpc                                                     = require('../../otherservices/discordrpc.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const lastfm                                                         = require('../../otherservices/lastfm.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const xboxgamebar                                                    = require('../../otherservices/xboxgamebar.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const streamdeck                                                     = require('../../otherservices/streamdeck.js')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const tor                                                            = require('../../features/tor.js')
const fsPromises = fsSync.promises

// Prevent ELECTRON_RUN_AS_NODE from breaking castLabs CDM updater child processes
delete (process.env as any).ELECTRON_RUN_AS_NODE

// ---------------------------------------------------------------------------
// File logger — writes auth/session/stream debug lines to a log file
// ---------------------------------------------------------------------------
const AUTH_LOG_FILE = path.join('C:\\Users\\RedLintu16', 'sc_auth.log')
let _logStream: fsSync.WriteStream | null = null

function _initFileLogger(): void {
  try {
    _logStream = fsSync.createWriteStream(AUTH_LOG_FILE, { flags: 'a' })
    _logStream.write(`\n=== SC Desktop auth log started ${new Date().toISOString()} ===\n`)
    console.log(`[authlog] writing to ${AUTH_LOG_FILE}`)
  } catch (e) {
    console.error(`[authlog] failed to open log file: ${e}`)
  }

  // Intercept console.log and console.warn to capture auth-related lines
  const origLog = console.log.bind(console)
  const origWarn = console.warn.bind(console)
  const authPrefixes = ['[auth:', '[API]', '[session]', '[prefetch]', '[play]', '[hls]', '[stall]', '[audio]', '[v2]', '[tuneshine]']

  function shouldCapture(args: unknown[]): boolean {
    if (args.length === 0) return false
    const first = String(args[0])
    return authPrefixes.some(p => first.startsWith(p))
  }

  function writeToFile(args: unknown[]): void {
    if (!_logStream) return
    const line = `[${new Date().toISOString()}] ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`
    try { _logStream.write(line) } catch {}
  }

  console.log = (...args: unknown[]) => {
    origLog(...args)
    if (shouldCapture(args)) writeToFile(args)
  }
  console.warn = (...args: unknown[]) => {
    origWarn(...args)
    if (shouldCapture(args)) writeToFile(['WARN', ...args])
  }
}

_initFileLogger()

let win: BrowserWindow | null = null
let client: SoundCloudClient
let player: Player

// --- PKCE state kept in memory during auth flow ---
let pkceVerifier = ''
let oauthState = ''

// Electron's own isolated browser partition — completely separate from Firefox/Chrome
const SC_PARTITION = 'persist:sc-auth'

// ---------------------------------------------------------------------------
// Session extraction using Electron's own partition.
// Opens soundcloud.com in a hidden window (same partition as the login window)
// and intercepts API request headers at the network level.
// This session is fully independent from any system browser.
// ---------------------------------------------------------------------------
let sessionRefreshTimer: ReturnType<typeof setInterval> | null = null

async function extractElectronSession(): Promise<SessionData | null> {
  const ses = session.fromPartition(SC_PARTITION)

  return new Promise((resolve) => {
    let captured: SessionData | null = null
    let extractWin: BrowserWindow | null = null

    const done = (result: SessionData | null) => {
      try { ses.webRequest.onSendHeaders(null as any) } catch {}
      clearTimeout(timer)
      try { extractWin?.close() } catch {}
      extractWin = null
      resolve(result)
    }

    const timer = setTimeout(() => {
      console.log('[session] extraction timed out')
      done(captured)
    }, 15000)

    ses.webRequest.onSendHeaders(
      { urls: ['https://api-v2.soundcloud.com/*', 'https://api.soundcloud.com/*'] },
      (details) => {
        if (captured) return
        const auth = (details.requestHeaders['Authorization'] ?? details.requestHeaders['authorization'] ?? '') as string
        if (!auth.startsWith('OAuth ')) return
        const oauthToken = auth.substring(6).trim()
        if (oauthToken.length < 8) return
        const url = new URL(details.url)
        const clientId = url.searchParams.get('client_id') || AUTH_CONFIG.clientId
        console.log('[session] captured oauth_token from Electron network layer')
        captured = { oauth_token: oauthToken, client_id: clientId }
        done(captured)
      }
    )

    extractWin = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: SC_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
      },
    })
    extractWin.loadURL('https://soundcloud.com')
    extractWin.webContents.on('did-fail-load', () => done(null))
  })
}

async function refreshElectronSession(): Promise<void> {
  console.log('[auth:session] refreshElectronSession — opening hidden BrowserWindow on persist:sc-auth partition')
  const data = await extractElectronSession()
  if (data) {
    console.log(`[auth:session] refreshElectronSession OK — oauth_token=${data.oauth_token.slice(0, 10)}… client_id=${data.client_id.slice(0, 8)}…`)
    saveSession(data)
    client.setSession(data)
  } else {
    console.log('[auth:session] refreshElectronSession — no token captured (session may be dead or SC not loaded)')
  }
}

// User-triggered extraction with a visible window. If the SC_PARTITION already
// has a valid session, the page loads logged-in and the token is captured
// immediately. If the session is dead, the user can log in right there.
async function extractV2SessionVisible(): Promise<SessionData | null> {
  const ses = session.fromPartition(SC_PARTITION)

  return new Promise((resolve) => {
    let captured: SessionData | null = null
    let extractWin: BrowserWindow | null = null
    let resolved = false

    const finish = (result: SessionData | null) => {
      if (resolved) return
      resolved = true
      try { ses.webRequest.onSendHeaders(null as any) } catch {}
      try { extractWin?.close() } catch {}
      extractWin = null
      resolve(result)
    }

    ses.webRequest.onSendHeaders(
      { urls: ['https://api-v2.soundcloud.com/*', 'https://api.soundcloud.com/*'] },
      (details) => {
        if (captured) return
        const auth = (details.requestHeaders['Authorization'] ?? details.requestHeaders['authorization'] ?? '') as string
        if (!auth.startsWith('OAuth ')) return
        const oauthToken = auth.substring(6).trim()
        if (oauthToken.length < 8) return
        const url = new URL(details.url)
        const clientId = url.searchParams.get('client_id') || AUTH_CONFIG.clientId
        console.log('[session] visible extract: captured oauth_token from network')
        captured = { oauth_token: oauthToken, client_id: clientId }
        finish(captured)
      }
    )

    extractWin = new BrowserWindow({
      width: 900,
      height: 700,
      title: 'SoundCloud — extract session',
      autoHideMenuBar: true,
      parent: win ?? undefined,
      webPreferences: {
        partition: SC_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
      },
    })
    extractWin.loadURL('https://soundcloud.com')
    extractWin.on('closed', () => finish(captured))
  })
}

// --- Notification debounce state ---
let initialized = false
let notificationTimer: ReturnType<typeof setTimeout> | null = null
let notificationBaseline: Record<string, unknown> | null = null
let lastNotificationState: Record<string, unknown> = {}

// --- Tor helpers ---
const TOR_CHECK_URLS = [
  { url: 'https://api.ipify.org?format=json', parse: (b: string) => ({ ip: JSON.parse(b).ip }) },
  { url: 'https://icanhazip.com',             parse: (b: string) => ({ ip: b.trim() }) },
]

function checkTorConnection(attempt = 1, maxAttempts = 5, delayMs = 3000, urlIndex = 0) {
  if (urlIndex >= TOR_CHECK_URLS.length) { console.warn('[tor] All check endpoints failed.'); return }
  const { url, parse } = TOR_CHECK_URLS[urlIndex]
  const req = net.request(url)
  let body = ''; let done = false
  function retry(reason: string) {
    if (done) return; done = true
    try { req.abort() } catch {}
    if (attempt < maxAttempts) setTimeout(() => checkTorConnection(attempt + 1, maxAttempts, delayMs, urlIndex), delayMs)
    else checkTorConnection(1, maxAttempts, delayMs, urlIndex + 1)
  }
  const timeout = setTimeout(() => retry('timed out'), 8000)
  req.on('response', (res: any) => {
    res.on('data', (chunk: any) => { body += chunk })
    res.on('end', () => {
      if (done) return; done = true; clearTimeout(timeout)
      try { const { ip } = parse(body); console.log(`[tor] Exit IP: ${ip}`) }
      catch { checkTorConnection(attempt, maxAttempts, delayMs, urlIndex + 1) }
    })
  })
  req.on('error', (err: Error) => retry(err.message))
  req.end()
}

function applyTorProxy(enabled: boolean) {
  const rules = enabled ? 'socks5://127.0.0.1:9050' : ''
  session.defaultSession.setProxy({ proxyRules: rules })
  console.log(`[tor] proxy ${enabled ? 'enabled' : 'disabled'}`)
}

function makeTorCallbacks() {
  return {
    newCircuit: async () => {
      if (!tor.isTorRunning()) return
      await tor.newIdentity()
      win?.webContents.send('crosssound-media-action', { action: '__reload__' })
    },
    toggleTor: () => {
      const s = getSettings()
      const enabling = !s.torEnabled
      if (enabling) {
        if (!tor.isTorInstalled()) return
        if (!tor.isTorRunning()) {
          tor.startTor(
            () => { saveSettings({ torEnabled: false }); applyTorProxy(false); notifications.showTorCrashed(); win?.webContents.send('tor-process-stopped') },
            () => { checkTorConnection(); win?.webContents.send('tor-bootstrapped') }
          )
        }
        applyTorProxy(true); saveSettings({ torEnabled: true }); notifications.showTorStarted()
        win?.webContents.send('tor-proxy-toggled', true)
      } else {
        applyTorProxy(false); saveSettings({ torEnabled: false }); notifications.showTorStopped()
        win?.webContents.send('tor-proxy-toggled', false)
      }
    },
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1100,
    height: 740,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    backgroundColor: '#1a1a2e',
    titleBarStyle: 'hidden',
    frame: false,
  })

  // Load UI via app:// secure protocol (required for EME/Widevine DRM)
  win.loadURL('app://./index.html')

  win.webContents.on('did-finish-load', () => {
    win?.webContents.insertCSS(`
      ::-webkit-scrollbar { width: 6px; height: 6px; }
      ::-webkit-scrollbar-track { background: transparent; }
      ::-webkit-scrollbar-thumb { background: #ef4444; border-radius: 99px; }
      ::-webkit-scrollbar-thumb:hover { background: #ff5500; }
    `)
  })

  updateTaskbarButtons(win, { isPlaying: false, isLiked: false })

  win.on('close', (event: Electron.Event) => {
    if (!(app as any).isQuitting) {
      event.preventDefault()
      win?.hide()
    }
  })

  const tray = createSystemTray(win)

  // Load and apply last theme
  const lastThemePath = loadLastTheme()
  if (lastThemePath) {
    fsPromises.readFile(lastThemePath, 'utf-8')
      .then((cssContent: string) => win?.webContents.send('apply-theme', { path: lastThemePath, cssContent }))
      .catch(() => {})
  }
}

// Register app:// as a secure, privileged scheme (required for EME/Widevine)
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}])

app.whenReady().then(async () => {
  // Wait for the Widevine CDM component to be ready (castLabs Electron) — see drm.ts
  await initCdm()

  // Register app:// protocol handler to serve local UI files
  protocol.handle('app', (request) => {
    const url = new URL(request.url)
    const uiRoot = app.isPackaged
      ? path.join(__dirname, '../ui')
      : path.join(__dirname, '../../src/ui')
    const filePath = path.join(uiRoot, decodeURIComponent(url.pathname))
    return net.fetch(require('url').pathToFileURL(filePath).href)
  })

  // Spoof headers for SoundCloud requests — CloudFront rejects Chromium client-hint headers
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        'https://api.soundcloud.com/*',
        'https://api-v2.soundcloud.com/*',
        'https://secure.soundcloud.com/*',
        'https://license.media-streaming.soundcloud.cloud/*',
        'https://playback.media-streaming.soundcloud.cloud/*',
      ]
    },
    (details, callback) => {
      const headers = { ...details.requestHeaders }
      headers['Origin'] = 'https://soundcloud.com'
      headers['Referer'] = 'https://soundcloud.com/'
      headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0'
      headers['Accept-Language'] = 'en-US,en;q=0.9'
      headers['Accept-Encoding'] = 'gzip, deflate, br, zstd'
      delete headers['sec-ch-ua']
      delete headers['sec-ch-ua-mobile']
      delete headers['sec-ch-ua-platform']
      delete headers['Sec-CH-UA']
      delete headers['Sec-CH-UA-Mobile']
      delete headers['Sec-CH-UA-Platform']
      delete headers['priority']
      delete headers['Priority']
      callback({ requestHeaders: headers })
    }
  )

  // Inject CORS headers for the license server (renderer's Video.js + EME player
  // needs cross-origin access) — see drm.ts
  setupLicenseCors()

  // Init SoundCloud client + player
  console.log('[auth:init] loading saved credentials…')
  const savedToken = loadToken()
  const savedSession = loadSession()
  console.log(`[auth:init] PKCE token: ${savedToken ? `YES (access_token=${savedToken.access_token.slice(0, 8)}… expires_in=${Math.round((savedToken.expires_at - Date.now()) / 1000)}s)` : 'NONE'}`)
  console.log(`[auth:init] V2 session: ${savedSession ? `YES (oauth_token=${savedSession.oauth_token.slice(0, 10)}… client_id=${savedSession.client_id.slice(0, 8)}…)` : 'NONE'}`)
  client = new SoundCloudClient(savedToken ?? undefined, (t) => {
    console.log(`[auth:callback] onTokenRefreshed — new access_token=${t.access_token.slice(0, 8)}… expires_in=${Math.round((t.expires_at - Date.now()) / 1000)}s`)
    saveToken(t)
  }, savedSession ?? undefined)
  player = new Player()

  loadSettings()
  loadSavedThemes()

  createWindow()

  // If already logged in, refresh the Electron session immediately and then
  // every 25 minutes — independent of the system browser.
  if (savedToken) {
    console.log('[auth:init] PKCE token present — scheduling Electron session refresh')
    refreshElectronSession()
    if (sessionRefreshTimer) clearInterval(sessionRefreshTimer)
    sessionRefreshTimer = setInterval(() => {
      console.log('[auth:refresh] periodic session refresh (25min interval)')
      refreshElectronSession()
    }, 25 * 60 * 1000)
  } else {
    console.log('[auth:init] no PKCE token — skipping session refresh')
  }

  // Also refresh when the window regains focus (user comes back to the app)
  app.on('browser-window-focus', () => {
    if (loadToken()) refreshElectronSession()
  })

  const s = getSettings()
  registerMediaKeys(win, s.hotkeys, makeTorCallbacks())

  if (s.discordRpc?.enabled) discordrpc.connect()

  xboxgamebar.start(
    (action: string, data: Record<string, unknown>) => {
      win?.webContents.send('crosssound-media-action', { action, ...data })
    },
    client  // Pass SoundCloud API client for /discover and /search endpoints
  )

  // Elgato Stream Deck bridge (local REST API on 127.0.0.1:52124)
  streamdeck.start((action: string, data: Record<string, unknown>) => {
    win?.webContents.send('crosssound-media-action', { action, ...data })
  }, client)

  if (s.torEnabled && tor.isTorInstalled()) {
    tor.startTor(
      () => { saveSettings({ torEnabled: false }); applyTorProxy(false); notifications.showTorCrashed(); win?.webContents.send('tor-process-stopped') },
      () => { checkTorConnection(); win?.webContents.send('tor-bootstrapped') }
    )
    applyTorProxy(true)
  }

  tor.onLog((line: string) => win?.webContents.send('tor-log', line))

  checkForUpdates()
})

app.on('will-quit', () => {
  stopCallbackServer()
  unregisterMediaKeys()
  discordrpc.destroy()
  lastfm.destroy()
  xboxgamebar.stop()
  streamdeck.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    ;(app as any).isQuitting = true
    app.quit()
  }
})

// --- IPC: Window controls ---
ipcMain.on('window-minimize', () => win?.minimize())
ipcMain.on('window-maximize', () => { if (win?.isMaximized()) win.unmaximize(); else win?.maximize() })
ipcMain.on('window-close',    () => { ;(app as any).isQuitting = true; win?.close() })
ipcMain.on('open-external',   (_e, url: string) => shell.openExternal(url))
ipcMain.on('renderer-log', (_e, ...args) => console.log('[renderer]', ...args))

// --- IPC: Playback state from renderer ---
ipcMain.on('crosssound-playback-state', (_e, state: Record<string, unknown>) => {
  if (!win) return

  updateTaskbarButtons(win, state)
  updateTrayMenu(win, state)

  const s = getSettings()
  if (s.discordRpc?.enabled) discordrpc.update(state)
  lastfm.update(state, s)
  xboxgamebar.update(state)
  streamdeck.update(state)

  // Suppress first notification on startup
  if (!initialized && state.title && state.artist) {
    initialized = true
    lastNotificationState = { ...state }
    return
  }
  if (!initialized) return
  if (!getSettings().notificationsEnabled) { lastNotificationState = { ...state }; return }

  const titleChanged = state.title && state.title !== lastNotificationState.title
  const playChanged  = state.isPlaying !== lastNotificationState.isPlaying
  const likeChanged  = state.isLiked   !== lastNotificationState.isLiked

  if (titleChanged || playChanged || likeChanged) {
    if (!notificationTimer) notificationBaseline = { ...lastNotificationState }
    clearTimeout(notificationTimer!)
    const snap = { ...state }
    notificationTimer = setTimeout(() => {
      notificationTimer = null
      const tc = snap.title && snap.title !== notificationBaseline?.title
      const pc = snap.isPlaying !== notificationBaseline?.isPlaying
      const lc = snap.isLiked   !== notificationBaseline?.isLiked
      notificationBaseline = null
      if (tc) {
        notifications.showNowPlaying(snap.title, snap.artist)
      } else if (pc) {
        if (snap.isPlaying) notifications.showNowPlaying(snap.title, snap.artist)
        else notifications.showPaused(snap.title, snap.artist)
      } else if (lc) {
        if (snap.isLiked) notifications.showLiked(snap.title, snap.artist)
        else notifications.showUnliked(snap.title, snap.artist)
      }
    }, 2000)
  }

  lastNotificationState = { ...state }
})

// --- IPC: Settings ---
ipcMain.handle('get-settings', () => getSettings())

ipcMain.handle('save-settings', (_e, updates: Record<string, unknown>) => {
  const prev = getSettings()
  const s = saveSettings(updates)
  reregisterMediaKeys(win, s.hotkeys, makeTorCallbacks())

  if (s.discordRpc?.enabled && !prev.discordRpc?.enabled) discordrpc.connect()
  else if (!s.discordRpc?.enabled && prev.discordRpc?.enabled) discordrpc.destroy()

  if (s.torEnabled !== prev.torEnabled) applyTorProxy(s.torEnabled)
  return s
})

// --- IPC: Auth ---

ipcMain.handle('auth:login', async () => {
  const { verifier, challenge } = generatePKCE()
  pkceVerifier = verifier
  oauthState = crypto.randomBytes(16).toString('hex')
  const authUrl = buildAuthUrl(challenge, oauthState)

  try {
    // Open auth in Electron's own BrowserWindow — NOT the system browser.
    // This gives us an isolated cookie store (SC_PARTITION) that is completely
    // independent from Firefox/Chrome, so logging out of the web browser never
    // affects this app's session.
    const code = await new Promise<string>((resolve, reject) => {
      const authWindow = new BrowserWindow({
        width: 900,
        height: 700,
        title: 'Log in with SoundCloud',
        autoHideMenuBar: true,
        parent: win ?? undefined,
        modal: false,
        webPreferences: {
          partition: SC_PARTITION,
          nodeIntegration: false,
          contextIsolation: true,
        },
      })

      authWindow.loadURL(authUrl)

      const handleUrl = (url: string) => {
        if (!url.startsWith('http://127.0.0.1:52123/callback')) return
        try { authWindow.close() } catch {}
        const params = new URL(url).searchParams
        const code = params.get('code')
        const state = params.get('state')
        if (state !== oauthState) { reject(new Error('State mismatch — possible CSRF')); return }
        if (!code) { reject(new Error('No code in callback')); return }
        resolve(code)
      }

      // Intercept redirect to callback URI before it tries to actually load
      authWindow.webContents.on('will-navigate', (event, url) => {
        if (url.startsWith('http://127.0.0.1:52123/callback')) {
          event.preventDefault()
          handleUrl(url)
        }
      })
      // Fallback: catch it if navigation already happened
      authWindow.webContents.on('did-navigate', (_event, url) => handleUrl(url))
      authWindow.on('closed', () => reject(new Error('Login cancelled')))
    })

    const token = await exchangeCode(code, pkceVerifier)
    saveToken(token)
    client.setToken(token)

    // Extract V2 session from Electron's own partition.
    // Loads soundcloud.com in a hidden window (same SC_PARTITION) and captures
    // the Authorization header from API calls via network-level interception.
    const sessionData = await extractElectronSession()
    if (sessionData) {
      saveSession(sessionData)
      client.setSession(sessionData)
      console.log('[auth] V2 session extracted from Electron partition')
    } else {
      console.log('[auth] V2 session not found — PKCE fallback will be used')
    }

    // Start periodic session refresh every 25 minutes
    if (sessionRefreshTimer) clearInterval(sessionRefreshTimer)
    sessionRefreshTimer = setInterval(() => refreshElectronSession(), 25 * 60 * 1000)

    win?.webContents.send('auth:success')
    win?.focus()
  } catch (err) {
    win?.webContents.send('auth:error', String(err))
  }
})

ipcMain.handle('auth:logout', () => {
  clearToken()
  clearSession()
  client.setSession(null)
  if (sessionRefreshTimer) { clearInterval(sessionRefreshTimer); sessionRefreshTimer = null }
  // Clear Electron's own browser session so the next login starts fresh
  session.fromPartition(SC_PARTITION).clearStorageData()
})
ipcMain.handle('auth:status', () => loadToken() !== null || loadSession() !== null)

// --- IPC: API ---

ipcMain.handle('api:config', () => ({ clientId: AUTH_CONFIG.clientId }))

ipcMain.handle('api:session:save', (_e, s: SessionData) => {
  saveSession(s)
  client.setSession(s)
})

ipcMain.handle('api:session:has',   () => loadSession() !== null)
ipcMain.handle('api:session:clear', () => { clearSession(); client.setSession(null) })

ipcMain.handle('api:session:extract', async () => {
  const data = await extractV2SessionVisible()
  if (data) {
    saveSession(data)
    client.setSession(data)
    return { success: true, oauth_token: data.oauth_token, client_id: data.client_id }
  }
  return { success: false }
})
ipcMain.handle('api:me', () => client.getMe())

ipcMain.handle('api:likes:tracks',    (_e, limit?: number, offset?: number) => client.getLikedTracks(limit, offset))
ipcMain.handle('api:likes:playlists', (_e, limit?: number, offset?: number) => client.getLikedPlaylists(limit, offset))
ipcMain.handle('api:likes:track:add',    (_e, id: number) => client.likeTrackPost(id))
ipcMain.handle('api:likes:track:remove', (_e, id: number) => client.unlikeTrack(id))

ipcMain.handle('api:playlists',  () => client.getMyPlaylists())
ipcMain.handle('api:playlist',   (_e, id: number) => client.getPlaylist(id))
ipcMain.handle('api:playlist:create', (_e, title: string, trackIds: number[], isPublic: boolean) =>
  client.createPlaylist(title, trackIds, isPublic))
ipcMain.handle('api:playlist:delete', (_e, id: number) => client.deletePlaylist(id))
ipcMain.handle('api:playlist:update', (_e, id: number, data: { title?: string; sharing?: string; tracks?: { id: number }[] }) =>
  client.updatePlaylist(id, data))
ipcMain.handle('api:playlist:track:add', async (_e, playlistId: number, trackId: number) => {
  const pl = await client.getPlaylist(playlistId)
  const ids = (pl.tracks ?? []).map((t: { id: number }) => ({ id: t.id }))
  ids.push({ id: trackId })
  return client.updatePlaylist(playlistId, { tracks: ids })
})

ipcMain.handle('api:comments:post', (_e, trackId: number, body: string, timestamp?: number) =>
  client.postTrackComment(trackId, body, timestamp))

ipcMain.handle('api:track',         (_e, id: number) => client.getTrack(id))
ipcMain.handle('api:track:v2',      (_e, id: number) => client.getTrackV2(id))
ipcMain.handle('api:tracks:batch',  (_e, ids: number[]) => client.getTracksBatch(ids))
ipcMain.handle('api:track:related', (_e, id: number) => client.getRelatedTracks(id))

ipcMain.handle('api:user',       (_e, id: number) => client.getUser(id))
ipcMain.handle('api:followings', () => client.getFollowings())
ipcMain.handle('api:followers',  () => client.getFollowers())
ipcMain.handle('api:follow',     (_e, id: number) => client.followUser(id))
ipcMain.handle('api:unfollow',   (_e, id: number) => client.unfollowUser(id))

ipcMain.handle('api:stream',           (_e, limit?: number) => client.getActivities(limit))
ipcMain.handle('api:stream:followings',(_e, limit?: number) => client.getFollowingsTracks(limit))
ipcMain.handle('api:history',          (_e, limit?: number) => client.getMyTracks(limit))
ipcMain.handle('api:discover:mixed',   (_e, limit?: number) => client.getMixedSelections(limit))
ipcMain.handle('api:discover:history', (_e, limit?: number) => client.getPlayHistory(limit))
ipcMain.handle('api:track:streams',    (_e, id: number)     => client.getTrackStreams(id))
ipcMain.handle('api:stations',         () => client.getStations())
ipcMain.handle('api:station:tracks',   (_e, urn: string)    => client.getStationTracks(urn))
ipcMain.handle('api:users:suggested',  () => client.getSuggestedUsers())
ipcMain.handle('api:resolve',          (_e, url: string)    => client.resolve(url))
ipcMain.handle('api:search',           (_e, query: string, kind?: string, limit?: number) =>
  client.search(query, kind as Parameters<typeof client.search>[1], limit))
ipcMain.handle('api:page:next',  (_e, nextHref: string) => client.fetchNextPage(nextHref))
ipcMain.handle('api:stream:url', (_e, streamUrl: string, forceFresh?: boolean) => client.resolveStreamUrl(streamUrl, forceFresh))
// DRM encrypted-stream resolver — registered in drm.ts (client read lazily)
registerDrmStreamHandler(() => client)
ipcMain.handle('api:session:get', () => loadSession())

// DRM license proxy — registered in drm.ts (POSTs from the main process with the
// proper Origin header)
registerLicenseProxy()

// --- IPC: Player ---
ipcMain.handle('player:info',    (_e, url: string)                           => player.getInfo(url))
ipcMain.handle('player:set',     (_e, url: string)                           => player.getSetInfo(url))
ipcMain.handle('player:related', (_e, id: number, limit?: number)            => player.getRelated(id, limit))
ipcMain.handle('player:search',  (_e, query: string, kind: string)           =>
  player.search(query, kind as Parameters<typeof player.search>[1]))
ipcMain.handle('player:likes',   (_e, profileUrl: string)                    => player.getLikes(profileUrl))

// --- IPC: Last.FM ---
ipcMain.handle('lastfm-get-auth-token', async (_e, { apiKey, apiSecret }: { apiKey: string; apiSecret: string }) => {
  try {
    const token = await lastfm.getToken(apiKey, apiSecret)
    shell.openExternal(`https://www.last.fm/api/auth/?api_key=${apiKey}&token=${token}`)
    return { success: true, token }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('lastfm-complete-auth', async (_e, { apiKey, apiSecret, token }: { apiKey: string; apiSecret: string; token: string }) => {
  try {
    const sess = await lastfm.getSession(apiKey, apiSecret, token)
    saveSettings({ lastfm: { sessionKey: sess.key, username: sess.name } })
    return { success: true, username: sess.name }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

// --- IPC: Tuneshine ---
let lastTuneshinePush: { trackName: string; artistName: string } | null = null

ipcMain.handle('tuneshine:discover', async () => {
  try {
    const devices = await tuneshine.discoverDevices()
    return { success: true, devices }
  } catch (err: any) {
    return { success: false, error: err.message, devices: [] }
  }
})

ipcMain.handle('tuneshine:ping', async (_e, url: string) => {
  return await tuneshine.ping(url)
})

ipcMain.handle('tuneshine:state', async (_e, url: string) => {
  try {
    return { success: true, state: await tuneshine.getState(url) }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('tuneshine:push', async (_e, url: string, meta: tuneshine.TuneshineMetadata) => {
  try {
    await tuneshine.pushNowPlaying(url, meta)
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('tuneshine:clear', async (_e, url: string) => {
  try {
    await tuneshine.clearNowPlaying(url)
    lastTuneshinePush = null
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

// --- IPC: Playback state persistence (AES-256-GCM, key baked into binary) ---
const playbackStatePath = path.join(app.getPath('userData'), 'playback-state.dat')
// Key is derived from app credentials — never stored in a config file
const _pbKey = crypto.createHash('sha256')
  .update(AUTH_CONFIG.clientId + AUTH_CONFIG.clientSecret)
  .digest()

function _encryptState(plain: string): Buffer {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', _pbKey, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, ct]) // 12 + 16 + ciphertext
}

function _decryptState(buf: Buffer): string {
  const iv  = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const ct  = buf.subarray(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', _pbKey, iv)
  decipher.setAuthTag(tag)
  return decipher.update(ct) + decipher.final('utf-8')
}

ipcMain.handle('playback:save', async (_e, state) => {
  try {
    const enc = _encryptState(JSON.stringify(state))
    await fsPromises.writeFile(playbackStatePath, enc)
  } catch (err: any) { console.error('[main] Failed to save playback state:', err.message) }
})
ipcMain.handle('playback:load', async () => {
  try {
    const buf = await fsPromises.readFile(playbackStatePath)
    return JSON.parse(_decryptState(buf))
  } catch { return null }
})

// --- IPC: Themes ---
ipcMain.handle('get-themes', () => [...loadedThemes])

ipcMain.handle('get-last-theme', async () => {
  const lastThemePath = loadLastTheme()
  if (!lastThemePath) return null
  try {
    const cssContent = await fsPromises.readFile(lastThemePath, 'utf-8')
    return { path: lastThemePath, cssContent }
  } catch {
    return null
  }
})

ipcMain.handle('load-theme-dialog', async () => {
  if (!win) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Select a theme CSS file',
    properties: ['openFile'],
    filters: [{ name: 'CSS Files', extensions: ['css'] }],
  })
  return canceled || !filePaths.length ? null : filePaths[0]
})

ipcMain.handle('read-theme-css', async (_e, themePath: string) => {
  try {
    const cssContent = await fsPromises.readFile(themePath, 'utf-8')
    return { path: themePath, cssContent }
  } catch { return null }
})

ipcMain.handle('save-theme', (_e, { name, path: themePath }: { name: string; path: string }) => {
  if (!loadedThemes.find((t: any) => t.path === themePath)) {
    loadedThemes.push({ name, path: themePath })
    saveThemes()
  }
  saveLastTheme(themePath)
})

ipcMain.handle('load-font-dialog', async () => {
  if (!win) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Select a font file',
    properties: ['openFile'],
    filters: [{ name: 'Font Files', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
  })
  if (canceled || !filePaths.length) return null
  const filePath = filePaths[0]
  const fontName = path.basename(filePath, path.extname(filePath))
  const data = await fsPromises.readFile(filePath)
  const b64 = data.toString('base64')
  const ext = path.extname(filePath).slice(1).toLowerCase()
  const mime = ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff' : ext === 'otf' ? 'font/otf' : 'font/ttf'
  return { fontName, dataUrl: `data:${mime};base64,${b64}` }
})

ipcMain.handle('save-theme-inline', async (_e, { name, cssContent, existingPath }: { name: string; cssContent: string; existingPath?: string }) => {
  const themesDir = path.join(app.getPath('userData'), 'themes')
  await fsPromises.mkdir(themesDir, { recursive: true })
  const filePath = existingPath || (() => {
    const safeName = name.replace(/[^a-z0-9_\-]/gi, '_') || 'theme'
    return path.join(themesDir, `${safeName}_${Date.now()}.css`)
  })()
  await fsPromises.writeFile(filePath, cssContent, 'utf-8')
  const existing = loadedThemes.find((t: any) => t.path === filePath)
  if (existing) {
    existing.name = name
    saveThemes()
  } else {
    loadedThemes.push({ name, path: filePath })
    saveThemes()
  }
  saveLastTheme(filePath)
  return filePath
})

ipcMain.handle('delete-theme', (_e, themePath: string) => {
  const idx = loadedThemes.findIndex((t: any) => t.path === themePath)
  if (idx !== -1) {
    loadedThemes.splice(idx, 1)
    saveThemes()
    if (loadLastTheme() === themePath) saveLastTheme(null)
    if (loadedThemes.length === 0 && win) win.webContents.send('clear-theme')
  }
})

// --- IPC: Tor ---
ipcMain.handle('tor-get-status', () => ({ installed: tor.isTorInstalled(), running: tor.isTorRunning() }))

ipcMain.handle('tor-start', () => {
  tor.startTor(
    () => { saveSettings({ torEnabled: false }); applyTorProxy(false); notifications.showTorCrashed(); win?.webContents.send('tor-process-stopped') },
    () => { checkTorConnection(); win?.webContents.send('tor-bootstrapped') }
  )
  saveSettings({ torEnabled: true }); applyTorProxy(true); notifications.showTorStarted()
})

ipcMain.handle('tor-stop', async () => {
  await tor.stopTor()
  saveSettings({ torEnabled: false }); applyTorProxy(false); notifications.showTorStopped()
  win?.webContents.send('tor-process-stopped')
})

ipcMain.handle('tor-new-identity', async () => {
  await tor.newIdentity()
  setTimeout(() => checkTorConnection(), 1000)
})

ipcMain.handle('tor-read-torrc',  () => tor.readTorrc())
ipcMain.handle('tor-write-torrc', async (_e, content: string) => {
  tor.writeTorrc(content)
  if (tor.isTorRunning()) await tor.stopTor()
  tor.clearState()
  tor.startTor(
    () => { saveSettings({ torEnabled: false }); applyTorProxy(false); notifications.showTorCrashed(); win?.webContents.send('tor-process-stopped') },
    () => { checkTorConnection(); win?.webContents.send('tor-bootstrapped') }
  )
  applyTorProxy(true); saveSettings({ torEnabled: true })
})

ipcMain.handle('tor-download', async (event) => {
  await tor.downloadAndInstall((pct: number) => event.sender.send('tor-download-progress', pct))
})

ipcMain.handle('tor-get-pt-path',    () => tor.getPluggableTransportPath())
ipcMain.handle('tor-open-torrc-dir', () => shell.showItemInFolder(tor.getTorrcPath()))

ipcMain.handle('set-window-title', (_e, title: string) => {
  win?.setTitle(title)
})