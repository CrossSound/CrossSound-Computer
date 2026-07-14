import { action, KeyDownEvent, SingletonAction, WillAppearEvent, WillDisappearEvent } from "@elgato/streamdeck";
import { crosssound, PlaybackState } from "../crosssound";

/** Toggles playback. State 0 shows the play glyph (paused), state 1 the pause glyph (playing). */
@action({ UUID: "com.redlintu16.crosssound.playpause" })
export class PlayPause extends SingletonAction {
	private unsub = new Map<string, () => void>();

	override onWillAppear(ev: WillAppearEvent): void {
		const apply = (s: PlaybackState) => {
			// Keypad-only action; narrow the DialAction | KeyAction union to KeyAction.
			if ("setState" in ev.action) void ev.action.setState(s.isPlaying ? 1 : 0);
		};
		this.unsub.set(ev.action.id, crosssound.subscribe(apply));
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.unsub.get(ev.action.id)?.();
		this.unsub.delete(ev.action.id);
	}

	override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
		await crosssound.send("playpause");
	}
}
