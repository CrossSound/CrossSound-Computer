// Tuneshine LAN API client (firmware 2.3.0+).
// Discovers devices via mDNS (_tuneshine._tcp) and pushes track metadata + image.

import { Bonjour, type Service } from 'bonjour-service'

export interface TuneshineDevice {
  name: string  // e.g. "tuneshine-4A64"
  host: string  // resolved IP address
  port: number
  url: string   // http://host:port
}

export interface TuneshineMetadata {
  imageUrl: string
  trackName: string
  artistName: string
  albumName?: string
  serviceName?: string
}

let bonjour: Bonjour | null = null

function ensureBonjour(): Bonjour {
  if (!bonjour) bonjour = new Bonjour()
  return bonjour
}

export function discoverDevices(timeoutMs = 6000): Promise<TuneshineDevice[]> {
  console.log(`[tuneshine] discover: starting mDNS browse for _tuneshine._tcp.local (timeout=${timeoutMs}ms)`)
  return new Promise((resolve) => {
    const found = new Map<string, TuneshineDevice>()
    const bonjourInstance = ensureBonjour()

    // Hook into the underlying mDNS instance to surface socket errors that are
    // otherwise swallowed (Windows Firewall blocking 5353/UDP, no multicast on
    // the active interface, etc.)
    const mdns = (bonjourInstance as any)._mdns ?? (bonjourInstance as any).mdns
    if (mdns?.on) {
      mdns.on('error', (err: Error) => console.warn('[tuneshine] mDNS socket error:', err.message))
      mdns.on('warning', (msg: string) => console.warn('[tuneshine] mDNS warning:', msg))
    }

    const browser = bonjourInstance.find({ type: 'tuneshine', protocol: 'tcp' }, (service: Service) => {
      const addr =
        (service as any).referer?.address ||
        (service.addresses && service.addresses.find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a))) ||
        service.host
      console.log(`[tuneshine] discover: service "${service.name}" port=${service.port} addresses=${JSON.stringify(service.addresses)} resolved=${addr}`)
      if (!addr) return
      const url = `http://${addr}:${service.port}`
      found.set(url, { name: service.name, host: addr, port: service.port, url })
    })
    ;(browser as any).on?.('error', (err: Error) => console.warn('[tuneshine] browser error:', err.message))
    ;(browser as any).on?.('up', (s: Service) => console.log(`[tuneshine] browser: up "${s.name}"`))
    ;(browser as any).on?.('down', (s: Service) => console.log(`[tuneshine] browser: down "${s.name}"`))

    setTimeout(() => {
      try { browser.stop() } catch {}
      const list = Array.from(found.values())
      console.log(`[tuneshine] discover: done — ${list.length} device(s):`, list.map(d => d.url))
      if (list.length === 0) {
        console.log('[tuneshine] discover: no devices. If the Tuneshine is on your LAN, try Add manually with its IP. ' +
          'Possible causes: Windows Firewall blocking UDP 5353, IoT VLAN isolation, or the device not advertising mDNS yet.')
      }
      resolve(list)
    }, timeoutMs)
  })
}

export function stopDiscovery(): void {
  try { bonjour?.destroy() } catch {}
  bonjour = null
}

export async function pushNowPlaying(deviceUrl: string, meta: TuneshineMetadata): Promise<void> {
  const body: Record<string, unknown> = {
    imageUrl: meta.imageUrl,
    trackName: meta.trackName,
    artistName: meta.artistName,
    contentType: 'track',
  }
  if (meta.albumName)   body.albumName   = meta.albumName
  if (meta.serviceName) body.serviceName = meta.serviceName

  console.log(`[tuneshine] push -> ${deviceUrl}/image — track="${meta.trackName}" artist="${meta.artistName}" img=${meta.imageUrl}`)
  const t0 = Date.now()
  const res = await fetch(`${deviceUrl}/image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const ms = Date.now() - t0
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    console.warn(`[tuneshine] push FAILED ${res.status} (${ms}ms): ${text}`)
    throw new Error(`Tuneshine push failed: ${res.status} ${text}`)
  }
  console.log(`[tuneshine] push OK (${ms}ms)`)
}

export async function clearNowPlaying(deviceUrl: string): Promise<void> {
  console.log(`[tuneshine] clear -> ${deviceUrl}/image`)
  try {
    const res = await fetch(`${deviceUrl}/image`, { method: 'DELETE' })
    console.log(`[tuneshine] clear ${res.ok ? 'OK' : 'failed'} ${res.status}`)
  } catch (err: any) {
    console.warn(`[tuneshine] clear error: ${err?.message ?? err}`)
  }
}

export async function getState(deviceUrl: string): Promise<unknown> {
  console.log(`[tuneshine] getState -> ${deviceUrl}/state`)
  const res = await fetch(`${deviceUrl}/state`)
  if (!res.ok) {
    console.warn(`[tuneshine] getState failed ${res.status}`)
    throw new Error(`Tuneshine state failed: ${res.status}`)
  }
  const data = await res.json()
  console.log(`[tuneshine] getState OK — imageSource=${(data as any)?.imageSource} fw=${(data as any)?.firmwareVersion}`)
  return data
}

export async function ping(deviceUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${deviceUrl}/health`, { signal: AbortSignal.timeout(2000) })
    console.log(`[tuneshine] ping ${deviceUrl} -> ${res.status}`)
    return res.ok
  } catch (err: any) {
    console.warn(`[tuneshine] ping ${deviceUrl} FAILED: ${err?.message ?? err}`)
    return false
  }
}
