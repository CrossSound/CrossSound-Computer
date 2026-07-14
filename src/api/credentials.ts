// Placeholder credentials for the public build — contains NO real secret.
// `npm run encode-creds` (run automatically by `npm run build`) regenerates this
// file from your .env with your own SoundCloud app credentials. These empty
// arrays are the safe default that ships in the public repo, so the project
// compiles out of the box; auth simply won't work until you supply your creds.
const _K: number[] = [0x4B, 0x7E, 0x23, 0x91, 0x5A, 0x3F, 0xC2, 0x8D]
export function _cx(e: number[]): string {
  return e.map((c, i) => String.fromCharCode(c ^ _K[i % _K.length])).join('')
}
export const _EI: number[] = [] // SC_CLIENT_ID
export const _ES: number[] = [] // SC_CLIENT_SECRET
export const _ER: number[] = [] // SC_REDIRECT_URI
