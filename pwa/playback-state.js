// One authoritative track snapshot drives audio, title and lyrics.
export function trackKey(track) {
  return track ? [track.source, track.id, track.url, track.playbackRevision ?? 0].join('|') : '';
}
export class PlaybackState {
  revision = -1;
  key = '';
  track = null;
  accept(track, revision = track?.playbackRevision ?? 0) {
    const nextRevision = Number(revision) || 0;
    if (nextRevision < this.revision) return { accepted: false, changed: false };
    const key = trackKey(track);
    // Equal-revision conflicts are stale/inconsistent responses, not a new song.
    if (nextRevision === this.revision && key !== this.key) return { accepted: false, changed: false };
    const changed = key !== this.key;
    this.revision = nextRevision; this.key = key; this.track = track;
    return { accepted: true, changed };
  }
}
