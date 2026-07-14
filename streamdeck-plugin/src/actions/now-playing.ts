import {
	action,
	DialDownEvent,
	DialRotateEvent,
	DidReceiveSettingsEvent,
	SingletonAction,
	TouchTapEvent,
	WillAppearEvent,
	WillDisappearEvent,
} from "@elgato/streamdeck";
import { crosssound, fetchArtwork, formatCountdown, PlaybackState } from "../crosssound";

const VOLUME_STEP = 0.02; // per rotation tick (~50 ticks across the full range)

// Touch-strip geometry: the strip is 800px wide but each of the 4 dial slots
// only gets its own 200px canvas. A full-width bar is the SAME bar drawn into
// all four zones, each rendering only its 200px slice of the overall fill.
const STRIP_PX = 800;
const ZONE_PX = 200;

/** Minimal structural type for a dial/touchscreen action's feedback surface. */
type DialFeedback = {
	id: string;
	setFeedback(feedback: Record<string, unknown>): Promise<void>;
};

/**
 * Stream Deck+ encoder. Drop this action onto ALL FOUR dials. Per-slot content:
 *   slot 0 = album cover, slot 1 = artist, slot 2 = song title, slot 3 = countdown.
 * The progress bar spans the full strip (each zone renders its own 200px slice).
 * Each dial still controls volume; press / tap toggles play/pause.
 *
 * Each instance knows its slot index (0–3), auto-detected from the dial's
 * column, or overridden via the Property Inspector "position" field.
 */
@action({ UUID: "com.redlintu16.crosssound.nowplaying" })
export class NowPlaying extends SingletonAction {
	private unsub = new Map<string, () => void>();
	private lastArt = new Map<string, string>();
	private volume = new Map<string, number>();
	private zone = new Map<string, number>(); // dial.id -> effective slot index 0..3
	private autoZone = new Map<string, number>(); // dial.id -> column-detected index 0..3

	override onWillAppear(ev: WillAppearEvent): void {
		const dial = ev.action as unknown as DialFeedback;
		if (typeof dial.setFeedback !== "function") return; // encoder only

		// Auto-detect the slot from the dial's column (0..3 on the Stream Deck+ row).
		const col = Number((ev.payload as { coordinates?: { column?: number } }).coordinates?.column);
		this.autoZone.set(dial.id, Number.isInteger(col) ? clampZone(col) : 0);
		this.zone.set(dial.id, this.computeZone(dial.id, ev.payload.settings));

		const render = (s: PlaybackState) => {
			if (typeof s.volume === "number") this.volume.set(dial.id, s.volume);
			void this.paint(dial, s);
		};
		this.unsub.set(dial.id, crosssound.subscribe(render));
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.unsub.get(ev.action.id)?.();
		this.unsub.delete(ev.action.id);
		this.lastArt.delete(ev.action.id);
		this.volume.delete(ev.action.id);
		this.zone.delete(ev.action.id);
		this.autoZone.delete(ev.action.id);
	}

	/** Property Inspector changed the manual "position" override — recompute + repaint. */
	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		const dial = ev.action as unknown as DialFeedback;
		if (typeof dial.setFeedback !== "function") return;
		this.zone.set(dial.id, this.computeZone(dial.id, ev.payload.settings));
		void this.paint(dial, crosssound.current);
	}

	override async onDialRotate(ev: DialRotateEvent): Promise<void> {
		const cur = this.volume.get(ev.action.id) ?? crosssound.current.volume ?? 1;
		const next = clamp01(cur + ev.payload.ticks * VOLUME_STEP);
		this.volume.set(ev.action.id, next);
		await crosssound.send("volume", { value: next });
		// Surface the level briefly on the turned dial; the next tick restores its content.
		await ev.action.setFeedback({ title: `Volume  ${Math.round(next * 100)}%` });
	}

	override async onDialDown(_ev: DialDownEvent): Promise<void> {
		await crosssound.send("playpause");
	}

	override async onTouchTap(_ev: TouchTapEvent): Promise<void> {
		await crosssound.send("playpause");
	}

	/** Manual PI override (position 1–4) wins; otherwise the auto-detected column. */
	private computeZone(id: string, settings: unknown): number {
		const pos = Number((settings as { position?: unknown } | undefined)?.position);
		if (Number.isInteger(pos) && pos >= 1 && pos <= 4) return pos - 1;
		return this.autoZone.get(id) ?? 0;
	}

	private async paint(dial: DialFeedback, s: PlaybackState): Promise<void> {
		const index = this.zone.get(dial.id) ?? 0;

		if (!crosssound.isConnected) {
			await this.setZoned(dial, index, { label: "CrossSound offline", timer: "", progress: 0 });
			return;
		}
		if (!s.title) {
			await this.setZoned(dial, index, { label: "Nothing playing", timer: "", progress: 0 });
			return;
		}

		const pos = crosssound.effectivePosition();
		const dur = crosssound.duration();
		const progress = dur > 0 ? clamp01(pos / dur) : 0; // 0..1 across the WHOLE strip

		// Per-zone fill: how much of THIS 200px window is covered by the overall fill.
		const filledPx = progress * STRIP_PX;
		const localPx = Math.max(0, Math.min(ZONE_PX, filledPx - index * ZONE_PX));
		const zoneValue = Math.round((localPx / ZONE_PX) * 100);

		// One shared text item, fed different content per dial:
		//   slot 1 = artist, slot 2 = song title. (Slot 0 is art, slot 3 is the timer.)
		let label = "";
		if (index === 1) label = s.artist ?? "";
		else if (index === 2) label = s.title ?? "";

		const timer = dur > 0 ? formatCountdown(dur - pos) : "";

		const feedback: Record<string, unknown> = {
			progress: zoneValue,
			title: label,
			timer: index === 3 ? timer : "",
		};

		// Album art in slot 0 only; blank it (once) in every other slot.
		if (index === 0) {
			if (s.artwork && s.artwork !== this.lastArt.get(dial.id)) {
				this.lastArt.set(dial.id, s.artwork);
				const uri = await fetchArtwork(s.artwork);
				if (uri) feedback.art = uri;
			}
		} else if (this.lastArt.get(dial.id) !== "") {
			this.lastArt.set(dial.id, "");
			feedback.art = "";
		}

		await dial.setFeedback(feedback);
	}

	/** Feedback for the offline / nothing-playing states; status text goes in the artist slot. */
	private async setZoned(dial: DialFeedback, index: number, f: { label: string; timer: string; progress: number }): Promise<void> {
		const out: Record<string, unknown> = {
			progress: f.progress,
			title: index === 1 ? f.label : "",
			timer: index === 3 ? f.timer : "",
		};
		if (index === 0 && this.lastArt.get(dial.id) !== "") {
			this.lastArt.set(dial.id, "");
			out.art = "";
		}
		await dial.setFeedback(out);
	}
}

function clamp01(v: number): number {
	return Math.max(0, Math.min(1, v));
}

function clampZone(v: number): number {
	return Math.max(0, Math.min(3, v));
}