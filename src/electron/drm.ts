// DRM (Widevine) — PUBLIC STUB.
//
// The real Widevine integration (castLabs CDM bootstrap, license-server CORS
// shim, license proxy, encrypted-stream resolver) is kept out of the public
// repo. These no-ops keep main.ts building and running; combined with the
// renderer stub (needsDrm() -> false), Go+/MONETIZE tracks won't play in a
// public build, but everything else works.
//
// The real implementation lives on the private branch. This file is pinned on
// the Public branch via `.gitattributes` (merge=ours) so merges from private
// never overwrite it.

export async function initCdm(): Promise<void> {}

export function setupLicenseCors(): void {}

export function registerLicenseProxy(): void {}

export function registerDrmStreamHandler(_getClient: () => unknown): void {}
