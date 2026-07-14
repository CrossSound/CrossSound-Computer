// DRM (Widevine) — PUBLIC STUB.
//
// The real Widevine integration (Video.js + videojs-contrib-eme setup, license
// proxy, encrypted transcoding handling) is kept out of the public repo. These
// no-ops keep the app building and running: needsDrm() returns false, so app.js
// never takes the DRM branch in playTrack(). Go+/MONETIZE tracks won't play in a
// public build, but every non-DRM track works normally.
//
// The real implementation lives on the private branch (videojs-eme). This file
// is pinned on the public branch via `.gitattributes` (merge=ours) so merges
// from private never overwrite it.

var vjsPlayer = null

function isDrmUrl(_url) { return false }
function needsDrm(_track) { return false }
function bestEncryptedTranscoding(_track) { return null }
function buildDrmHlsConfig(_trackAuth) { return {} }

function destroyDrmPlayer() {
  if (vjsPlayer) { try { vjsPlayer.dispose() } catch (e) {} vjsPlayer = null }
}

async function playDrmAudio() {
  throw new Error('DRM not available in this build')
}
