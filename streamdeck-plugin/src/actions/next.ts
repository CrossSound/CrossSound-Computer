import { action, KeyDownEvent, SingletonAction } from "@elgato/streamdeck";
import { crosssound } from "../crosssound";

@action({ UUID: "com.redlintu16.crosssound.next" })
export class NextTrack extends SingletonAction {
	override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
		await crosssound.send("next");
	}
}
