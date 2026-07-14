import { action, KeyDownEvent, SingletonAction, WillAppearEvent, WillDisappearEvent } from "@elgato/streamdeck";
import { crosssound, PlaybackState } from "../crosssound";

/** Likes/unlikes the current track. State 0 = not liked, state 1 = liked. */
@action({ UUID: "com.redlintu16.crosssound.like" })
export class LikeToggle extends SingletonAction {
	private unsub = new Map<string, () => void>();

	override onWillAppear(ev: WillAppearEvent): void {
		const apply = (s: PlaybackState) => {
			// Keypad-only action; narrow the DialAction | KeyAction union to KeyAction.
			if ("setState" in ev.action) void ev.action.setState(s.isLiked ? 1 : 0);
		};
		this.unsub.set(ev.action.id, crosssound.subscribe(apply));
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.unsub.get(ev.action.id)?.();
		this.unsub.delete(ev.action.id);
	}

	override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
		await crosssound.send("like");
	}
}
