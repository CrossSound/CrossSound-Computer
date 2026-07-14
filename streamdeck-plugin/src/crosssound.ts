import streamDeck from "@elgato/streamdeck";

/** Now-playing snapshot as broadcast by CrossSound's renderer (see sendPlaybackState). */
export interface PlaybackState {
	isPlaying?: boolean;
	isLiked?: boolean;
	title?: string;
	artist?: string;
	artwork?: string;
	position?: number; // seconds (integer)
	currentTimeStr?: string;
	durationStr?: string;
	volume?: number; // 0..1
	queue?: Array<{ id: number; duration?: number }>;
	queueIndex?: number;
}

type Listener = (state: PlaybackState, connected: boolean) => void;

const BASE = "http://127.0.0.1:52124";
const POLL_MS = 1000;

/**
 * Singleton bridge to the running CrossSound desktop app. Polls `/state` once a
 * second and interpolates track position locally between polls so the countdown
 * and progress bar tick smoothly even though the renderer only broadcasts on
 * discrete events (play / pause / seek / track change).
 */
class CrossSoundConnection {
	private state: PlaybackState = {};
	private connected = false;
	private listeners = new Set<Listener>();
	private timer: NodeJS.Timeout | null = null;

	// Local interpolation anchors.
	private posBase = 0;
	private posAt = Date.now();

	subscribe(fn: Listener): () => void {
		this.listeners.add(fn);
		fn(this.state, this.connected);
		this.ensurePolling();
		return () => {
			this.listeners.delete(fn);
			if (this.listeners.size === 0) this.stopPolling();
		};
	}

	get current(): PlaybackState {
		return this.state;
	}

	get isConnected(): boolean {
		return this.connected;
	}

	/** Track position right now, in seconds — advanced locally while playing. */
	effectivePosition(): number {
		const elapsed = this.state.isPlaying ? (Date.now() - this.posAt) / 1000 : 0;
		return Math.max(0, this.posBase + elapsed);
	}

	/** Track duration in seconds (prefers the exact queue value, falls back to durationStr). */
	duration(): number {
		const q = this.state.queue;
		const i = this.state.queueIndex;
		if (q && typeof i === "number" && q[i]?.duration) {
			return Math.round((q[i]!.duration as number) / 1000);
		}
		return parseClock(this.state.durationStr);
	}

	async send(action: string, data: Record<string, unknown> = {}): Promise<void> {
		try {
			await fetch(`${BASE}/command`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ action, ...data }),
				signal: AbortSignal.timeout(2000),
			});
		} catch (e) {
			streamDeck.logger.warn(`command '${action}' failed: ${String(e)}`);
		}
	}

	private ensurePolling(): void {
		if (this.timer) return;
		const tick = async () => {
			try {
				const res = await fetch(`${BASE}/state`, { signal: AbortSignal.timeout(2000) });
				if (res.ok) {
					const next = (await res.json()) as PlaybackState;
					// Re-anchor interpolation whenever the reported position changes.
					if (typeof next.position === "number" && next.position !== this.state.position) {
						this.posBase = next.position;
						this.posAt = Date.now();
					}
					this.state = next;
					this.connected = true;
				} else {
					this.markOffline();
				}
			} catch {
				this.markOffline();
			}
			this.emit();
		};
		this.timer = setInterval(tick, POLL_MS);
		void tick();
	}

	private stopPolling(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	private markOffline(): void {
		this.connected = false;
		this.state = {};
	}

	private emit(): void {
		for (const fn of this.listeners) fn(this.state, this.connected);
	}
}

export const crosssound = new CrossSoundConnection();

/** "1:23" / "1:02:03" -> seconds. */
function parseClock(t?: string): number {
	if (!t) return 0;
	const parts = t.split(":").map((n) => parseInt(n, 10));
	if (parts.some(Number.isNaN)) return 0;
	return parts.reduce((acc, v) => acc * 60 + v, 0);
}

/** "-1:23" style remaining-time string. */
export function formatCountdown(sec: number): string {
	const s = Math.max(0, Math.round(sec));
	const m = Math.floor(s / 60);
	return `-${m}:${String(s % 60).padStart(2, "0")}`;
}

// --- Artwork -> base64 data URI (Stream Deck pixmaps need embedded images) ---
const artCache = new Map<string, string>();

export async function fetchArtwork(url?: string): Promise<string | null> {
	if (!url) return null;
	// Bump SoundCloud's default "-large" (100px) up to a crisp 200px square.
	const hi = url.replace(/-large(\.\w+)(\?.*)?$/, "-t200x200$1");
	if (artCache.has(hi)) return artCache.get(hi)!;
	try {
		const res = await fetch(hi, { signal: AbortSignal.timeout(4000) });
		if (!res.ok) return null;
		const mime = res.headers.get("content-type") || "image/jpeg";
		const b64 = Buffer.from(await res.arrayBuffer()).toString("base64");
		const uri = `data:${mime};base64,${b64}`;
		artCache.set(hi, uri);
		if (artCache.size > 30) artCache.delete(artCache.keys().next().value as string);
		return uri;
	} catch {
		return null;
	}
}
