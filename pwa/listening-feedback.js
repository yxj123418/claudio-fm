// Count actual listening time, never seek position, as evidence of completion.
export class ListeningSession {
  seconds = 0;
  last = null;
  running = false;
  sample(now, running) {
    if (this.running && this.last !== null) this.seconds += Math.max(0, (now - this.last) / 1000);
    this.last = now;
    this.running = running;
    return this.seconds;
  }
  reset(now) { this.seconds = 0; this.last = now; this.running = false; }
  event(type, track, revision, duration = 0) {
    if (!track?.id || this.seconds <= 0) return null;
    if (type === 'track_skipped_early' && this.seconds >= 20) return null;
    if (type === 'track_completed' && (!Number.isFinite(duration) || duration <= 0 || this.seconds < duration * 0.8)) return null;
    return {type, trackId: track.id, playbackRevision: revision, playedSeconds: this.seconds};
  }
}
