// DRM (Widevine) — PUBLIC STUB.
//
// The real Widevine integration (Shaka setup, license proxy, encrypted
// transcoding handling) is kept out of the public repo. These no-ops keep the
// app building and running: needsDrm() returns false, so app.js never takes the
// DRM branch in playTrack(). Go+/MONETIZE tracks won't play in a public build,
// but every non-DRM track works normally.
//
// The real implementation lives on the private branch. This file is pinned on
// the Public branch via `.gitattributes` (merge=ours) so merges from private
// never overwrite it.

var shakaPlayer = null

function isDrmUrl(_url) { return false }
function needsDrm(_track) { return false }
function bestEncryptedTranscoding(_track) { return null }
function buildDrmHlsConfig(_trackAuth) { return {} }

function destroyShakaPlayer() {
  if (shakaPlayer) { try { shakaPlayer.destroy() } catch (e) {} shakaPlayer = null }
}

async function playDrmAudio() {
  throw new Error('DRM not available in this build')
}
