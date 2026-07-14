#!/usr/bin/env node
'use strict'
// Production build step: copies renderer files to dist/ui/, obfuscates the JS,
// and minifies the compiled main-process / API modules in dist/.
const fs                   = require('fs')
const path                 = require('path')
const JavaScriptObfuscator = require('javascript-obfuscator')
const { minify }           = require('terser')

const root   = path.join(__dirname, '..')
const srcUi  = path.join(root, 'src/ui')
const distUi = path.join(root, 'dist/ui')

// ── 1. Copy static renderer files ────────────────────────────────────────────
// Everything index.html <script>-loads except the JS we obfuscate below.
fs.mkdirSync(distUi, { recursive: true })
for (const f of ['index.html', 'hls.min.js', 'style.css', 'shaka-player.compiled.js', 'secure.js', 'secure-log.js']) {
  fs.copyFileSync(path.join(srcUi, f), path.join(distUi, f))
}
console.log('[build-prod] copied src/ui → dist/ui')

// ── 2. Obfuscate our renderer JS into dist/ui/ (source is never modified) ─────
// drm.js carries the real Widevine logic, so it gets the same treatment as app.js.
const obfOptions = {
  compact:                      true,
  stringArray:                  true,
  stringArrayEncoding:          ['base64'],
  stringArrayThreshold:         0.75,
  rotateStringArray:            true,
  shuffleStringArray:           true,
  splitStrings:                 true,
  splitStringsChunkLength:      10,
  identifierNamesGenerator:     'hexadecimal',
  selfDefending:                false, // must be false in Electron renderer
  disableConsoleOutput:         false,
  deadCodeInjection:            false, // keep bundle size reasonable
  target:                       'browser',
}
for (const jsFile of ['app.js', 'drm.js']) {
  const src = fs.readFileSync(path.join(srcUi, jsFile), 'utf8')
  const obf = JavaScriptObfuscator.obfuscate(src, obfOptions)
  fs.writeFileSync(path.join(distUi, jsFile), obf.getObfuscatedCode(), 'utf8')
  console.log(`[build-prod] obfuscated dist/ui/${jsFile}`)
}

// ── 3. Minify compiled main-process + API modules ────────────────────────────
async function minifyDir(dir) {
  if (!fs.existsSync(dir)) return
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const fp   = path.join(dir, file)
    const code = fs.readFileSync(fp, 'utf8')
    const result = await minify(code, {
      compress: { passes: 2 },
      mangle:   true,
    })
    if (result.code) {
      fs.writeFileSync(fp, result.code, 'utf8')
      console.log(`[build-prod] minified ${path.relative(root, fp)}`)
    }
  }
}

;(async () => {
  await minifyDir(path.join(root, 'dist/electron'))
  await minifyDir(path.join(root, 'dist/api'))
  console.log('[build-prod] done')
})().catch(err => { console.error('[build-prod] error:', err); process.exit(1) })
