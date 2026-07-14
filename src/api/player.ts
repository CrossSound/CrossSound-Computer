// Wraps node-soundcloud-downloader for desktop (Electron main process only).
// On Android, use the stream URL directly with the HTML5 Audio API instead.

import scdl from 'soundcloud-downloader'
import { PassThrough } from 'stream'

export class Player {
  /** Returns a readable stream for the given track URL. */
  getStream(trackUrl: string): ReturnType<typeof scdl.download> {
    return scdl.download(trackUrl)
  }

  /** Returns track info including stream URLs. */
  getInfo(trackUrl: string) {
    return scdl.getInfo(trackUrl)
  }

  /** Returns playlist/set info. */
  getSetInfo(setUrl: string) {
    return scdl.getSetInfo(setUrl)
  }

  /** Returns related tracks for a given track ID. */
  getRelated(trackId: number, limit = 10) {
    return scdl.related(trackId, limit)
  }

  /** Returns likes for a public profile URL. */
  getLikes(profileUrl: string) {
    return scdl.getLikes({ profileUrl })
  }

  /** Searches SoundCloud. resourceType: 'tracks' | 'playlists' | 'users' | 'albums' */
  search(query: string, resourceType: 'tracks' | 'playlists' | 'users' | 'albums' = 'tracks') {
    return scdl.search({ query, resourceType })
  }

  /**
   * Pipes an audio stream to a writable output (e.g. speaker, file).
   * Returns a PassThrough so callers can monitor events.
   */
  pipe(trackUrl: string, output: NodeJS.WritableStream): PassThrough {
    const pass = new PassThrough()
    this.getStream(trackUrl)
      .then(stream => stream.pipe(pass).pipe(output))
      .catch(err => pass.destroy(err))
    return pass
  }
}
