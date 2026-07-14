import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { _cx, _EI, _ES, _ER } from './credentials'

export interface TokenData {
  access_token: string
  refresh_token: string
  expires_at: number
  scope: string
}

const TOKEN_FILE = path.join(os.homedir(), '.sc-client', 'token.json')
const SESSION_FILE = path.join(os.homedir(), '.sc-client', 'session.json')
const AUTH_URL = 'https://secure.soundcloud.com/authorize'
const TOKEN_URL = 'https://secure.soundcloud.com/oauth/token'

export const AUTH_CONFIG = {
  clientId:     process.env.SC_CLIENT_ID      || _cx(_EI),
  clientSecret: process.env.SC_CLIENT_SECRET  || _cx(_ES),
  redirectUri:  process.env.SC_REDIRECT_URI   || _cx(_ER),
}

// PKCE helpers
function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

export function generatePKCE(): { verifier: string; challenge: string } {
  const verifier = base64url(crypto.randomBytes(32))
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}

export function buildAuthUrl(challenge: string, state: string, mobile = false): string {
  const params = new URLSearchParams({
    client_id: AUTH_CONFIG.clientId,
    redirect_uri: AUTH_CONFIG.redirectUri,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: '*',
    state,
  })
  if (mobile) params.set('display', 'popup')
  return `${AUTH_URL}?${params}`
}


export async function exchangeCode(code: string, verifier: string): Promise<TokenData> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: AUTH_CONFIG.clientId,
    client_secret: AUTH_CONFIG.clientSecret,
    redirect_uri: AUTH_CONFIG.redirectUri,
    code,
    code_verifier: verifier,
  })

  console.log('[auth] exchangeCode request', {
    url: TOKEN_URL,
    redirect_uri: AUTH_CONFIG.redirectUri,
    code_length: code.length,
    verifier_length: verifier.length,
    client_id: AUTH_CONFIG.clientId,
  })

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'accept': 'application/json; charset=utf-8',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })

  const text = await res.text()
  console.log('[auth] exchangeCode response', res.status, res.ok ? 'OK' : text)

  if (!res.ok) throw new Error(`Token exchange failed: ${res.status} ${text}`)
  const data = JSON.parse(text) as { access_token: string; refresh_token: string; expires_in: number; scope: string }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope,
  }
}

export async function refreshToken(token: TokenData): Promise<TokenData> {
  const secsLeft = Math.round((token.expires_at - Date.now()) / 1000)
  console.log(`[auth:pkce] refreshToken — current token expires in ${secsLeft}s, refresh_token=${token.refresh_token.slice(0, 8)}…`)
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'accept': 'application/json; charset=utf-8',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: AUTH_CONFIG.clientId,
      client_secret: AUTH_CONFIG.clientSecret,
      refresh_token: token.refresh_token,
    }),
  })
  console.log(`[auth:pkce] refreshToken response: ${res.status}`)
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.warn(`[auth:pkce] refreshToken FAILED: ${res.status} — ${body}`)
    // 5xx = SoundCloud server error — throw a typed error so caller can fall back
    if (res.status >= 500) throw Object.assign(new Error(`Token refresh failed: ${res.status}`), { serverError: true })
    throw new Error(`Token refresh failed: ${res.status}`)
  }
  const data = await res.json() as { access_token: string; refresh_token: string; expires_in: number; scope: string }
  console.log(`[auth:pkce] refreshToken OK — new access_token=${data.access_token.slice(0, 8)}… expires_in=${data.expires_in}s scope=${data.scope}`)
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? token.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope,
  }
}

export function saveToken(token: TokenData): void {
  console.log(`[auth:pkce] saveToken — access_token=${token.access_token.slice(0, 8)}… expires_at=${new Date(token.expires_at).toISOString()} scope=${token.scope}`)
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true })
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(token), 'utf8')
}

export function loadToken(): TokenData | null {
  try {
    const token = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) as TokenData
    const secsLeft = Math.round((token.expires_at - Date.now()) / 1000)
    const expired = isExpired(token)
    console.log(`[auth:pkce] loadToken — access_token=${token.access_token.slice(0, 8)}… expires_in=${secsLeft}s expired=${expired} scope=${token.scope}`)
    return token
  } catch {
    console.log('[auth:pkce] loadToken — no saved token found')
    return null
  }
}

export function clearToken(): void {
  console.log('[auth:pkce] clearToken — removing PKCE token file')
  try { fs.unlinkSync(TOKEN_FILE) } catch { /* already gone */ }
}

export function isExpired(token: TokenData): boolean {
  return Date.now() >= token.expires_at - 60_000 // 1 minute buffer
}

export interface SessionData {
  oauth_token: string
  client_id: string
}

export function saveSession(session: SessionData): void {
  console.log(`[auth:v2] saveSession — oauth_token=${session.oauth_token.slice(0, 10)}… client_id=${session.client_id.slice(0, 8)}…`)
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true })
  fs.writeFileSync(SESSION_FILE, JSON.stringify(session), 'utf8')
}

export function loadSession(): SessionData | null {
  try {
    const session = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as SessionData
    console.log(`[auth:v2] loadSession — oauth_token=${session.oauth_token.slice(0, 10)}… client_id=${session.client_id.slice(0, 8)}…`)
    return session
  } catch {
    console.log('[auth:v2] loadSession — no saved session found')
    return null
  }
}

export function clearSession(): void {
  console.log('[auth:v2] clearSession — removing V2 session file')
  try { fs.unlinkSync(SESSION_FILE) } catch { /* already gone */ }
}
