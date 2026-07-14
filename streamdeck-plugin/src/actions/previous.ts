import { action, KeyDownEvent, SingletonAction } from "@elgato/streamdeck";
import { crosssound } from "../crosssound";

@action({ UUID: "com.redlintu16.crosssound.previous" })
export class PreviousTrack extends SingletonAction {
	override async onKeyDown(_ev: KeyDownEvent): Promise<void> {
		await crosssound.send("prev");
	}
}
