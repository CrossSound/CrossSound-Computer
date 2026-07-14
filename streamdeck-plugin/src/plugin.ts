import streamDeck, { LogLevel } from "@elgato/streamdeck";

import { PlayPause } from "./actions/play-pause";
import { NextTrack } from "./actions/next";
import { PreviousTrack } from "./actions/previous";
import { LikeToggle } from "./actions/like";
import { NowPlaying } from "./actions/now-playing";

streamDeck.logger.setLevel(LogLevel.INFO);

streamDeck.actions.registerAction(new PlayPause());
streamDeck.actions.registerAction(new NextTrack());
streamDeck.actions.registerAction(new PreviousTrack());
streamDeck.actions.registerAction(new LikeToggle());
streamDeck.actions.registerAction(new NowPlaying());

streamDeck.connect();
