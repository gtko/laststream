import type { PartyClient } from './client';
import { driftAction, expectedPosition, type DriftAction } from './sync';

export interface PlayerLike {
  ready(): boolean;
  time(): number;
  duration(): number;
  paused(): boolean;
  buffering(): boolean;
  rate(): number;
  play(): void;
  pause(): void;
  seek(to: number): void;
  setRate(rate: number): void;
  canRate: boolean;
  suspended?(): boolean;
}

export const HOST_SYNC_EVERY_MS = 5000;
const SEEK_JUMP_SEC = 1.5;
const SETTLE_MS = 1500;
const ECHO_WAIT_MS = 1500;
const SEEK_DONE_SEC = 0.5;
const SEEK_SEND_EVERY_MS = 500;
const FOLLOW_EVERY_MS = 500;
const END_MARGIN_SEC = 1.5;

interface Measure {
  paused: boolean;
  time: number;
  at: number;
}

interface Settling {
  paused: boolean;
  to: number | null;
  until: number;
}

interface Pending {
  rev: number;
  until: number;
}

type Action = 'play' | 'pause' | 'seek' | 'sync';

export class PartyController {
  private last: Measure | null = null;
  private lastSyncSent = 0;
  private settling: Settling | null = null;
  private pending: Pending | null = null;
  private lastFollow = 0;
  private correcting = false;
  private seekDue: number | null = null;
  private lastSeekSent = 0;
  private alignOnStart = false;
  private followedRev: number | null = null;
  private systemPaused = false;
  drift: number | null = null;
  readonly applied: string[] = [];

  constructor(private readonly client: PartyClient, private readonly now: () => number = () => Date.now()) {}

  reset(): void {
    this.last = null;
    this.settling = null;
    this.pending = null;
    this.seekDue = null;
    this.drift = null;
    this.followedRev = null;
    this.systemPaused = false;
  }

  release(player: PlayerLike | null): void {
    if (this.correcting && player) this.restoreRate(player);
    this.correcting = false;
  }

  arm(): void {
    this.alignOnStart = true;
  }

  tick(player: PlayerLike | null): void {
    if (!player || !this.client.state || this.client.status === 'closed') return;
    if (this.client.status !== 'open') {
      this.last = null;
      return;
    }
    if (!player.ready()) {
      this.last = null;
      return;
    }
    const now = this.now();
    const cur: Measure = { paused: player.paused(), time: player.time(), at: now };
    if (this.settling !== null) {
      if (this.isSettled(player, cur, this.settling)) this.settling = null;
      this.last = cur;
      return;
    }
    this.detect(player, cur);
    this.flushSeek(now);
    this.follow(player, now);
  }

  private flushSeek(now: number): void {
    if (this.seekDue === null || now - this.lastSeekSent < SEEK_SEND_EVERY_MS) return;
    const pos = this.seekDue;
    this.seekDue = null;
    this.lastSeekSent = now;
    this.send('seek', pos);
  }

  private isSettled(p: PlayerLike, cur: Measure, s: Settling): boolean {
    const reached = cur.paused === s.paused && !p.buffering() && (s.to === null || Math.abs(cur.time - s.to) < SEEK_DONE_SEC);
    return reached || cur.at >= s.until;
  }

  private detect(p: PlayerLike, cur: Measure): void {
    const prev = this.last;
    this.last = cur;
    if (p.duration() <= 0) {
      this.last = null;
      return;
    }
    if (prev === null) {
      if (this.client.isHost && this.alignOnStart) {
        this.alignOnStart = false;
        const st = this.client.state!;
        if (st.playing === cur.paused || Math.abs(expectedPosition(st, this.client.serverNow()) - cur.time) > 1) {
          this.send(cur.paused ? 'pause' : 'play', cur.time);
        }
      }
      return;
    }
    if (p.buffering() && !cur.paused) return;
    if (cur.paused !== prev.paused) {
      const dur = p.duration();
      if (cur.paused && cur.time >= dur - END_MARGIN_SEC) return;
      if (cur.paused && p.suspended?.()) { this.systemPaused = true; return; }
      if (!cur.paused && this.systemPaused) { this.systemPaused = false; return; }
      this.systemPaused = false;
      this.send(cur.paused ? 'pause' : 'play', cur.time);
      return;
    }
    const expected = prev.paused ? prev.time : prev.time + ((cur.at - prev.at) / 1000) * Math.max(0.25, p.rate());
    if (Math.abs(cur.time - expected) > SEEK_JUMP_SEC) {
      this.seekDue = cur.time;
      return;
    }
    const st = this.client.state!;
    if (this.client.isHost && !cur.paused && st.playing && (st.rev ?? 0) === this.followedRev && cur.at - this.lastSyncSent >= HOST_SYNC_EVERY_MS) this.send('sync', cur.time);
  }

  private send(action: Action, pos: number): void {
    const now = this.now();
    this.lastSyncSent = now;
    if (!this.client.control(action, pos)) return;
    if (action !== 'sync') this.pending = { rev: this.client.state?.rev ?? 0, until: now + ECHO_WAIT_MS };
  }

  private follow(p: PlayerLike, now: number): void {
    if (now - this.lastFollow < FOLLOW_EVERY_MS) return;
    this.lastFollow = now;
    const st = this.client.state!;
    if (this.pending !== null) {
      if ((st.rev ?? 0) <= this.pending.rev && now < this.pending.until) return;
      this.pending = null;
    }
    this.followedRev = st.rev ?? 0;
    const expected = expectedPosition(st, this.client.serverNow());
    const dur = p.duration();
    const target = dur > 0 ? Math.min(expected, Math.max(0, dur - (p.canRate ? 0.5 : 1))) : expected;
    const atEnd = dur > 0 && p.time() >= dur - END_MARGIN_SEC && target >= dur - END_MARGIN_SEC && (!p.canRate || p.paused());
    this.drift = p.buffering() ? this.drift : p.time() - target;
    if (!st.playing) {
      const seekTo = !atEnd && Math.abs(p.time() - target) >= 0.5 ? target : null;
      if (p.paused() && seekTo === null) {
        if (this.correcting) this.restoreRate(p);
        return;
      }
      if (!p.paused()) this.run(p, 'pause', () => p.pause());
      if (seekTo !== null) this.run(p, 'seek:' + seekTo.toFixed(1), () => p.seek(seekTo));
      this.settle(true, seekTo, now);
      if (this.correcting) this.restoreRate(p);
      return;
    }
    let touched: { paused: boolean; to: number | null } | null = null;
    if (p.paused() && (atEnd || p.suspended?.())) return;
    if (!this.correcting && Math.abs(p.rate() - 1) > 0.001) this.run(p, 'rate:1', () => p.setRate(1));
    if (p.paused()) {
      this.run(p, 'play', () => p.play());
      touched = { paused: false, to: null };
    }
    if (p.buffering()) {
      if (touched !== null) this.settle(touched.paused, touched.to, now);
      return;
    }
    const action: DriftAction = atEnd ? { kind: 'none' } : driftAction(p.time(), target, true, { canRate: p.canRate && !this.client.isHost, correcting: this.correcting });
    if (action.kind === 'none') {
      if (this.correcting) this.restoreRate(p);
    } else if (action.kind === 'rate') {
      if (Math.abs(p.rate() - action.rate) > 0.001) this.run(p, 'rate:' + action.rate, () => p.setRate(action.rate));
      this.correcting = true;
    } else {
      this.run(p, 'seek:' + action.to.toFixed(1), () => p.seek(action.to));
      touched = { paused: false, to: action.to };
      if (this.correcting) this.restoreRate(p);
    }
    if (touched !== null) this.settle(touched.paused, touched.to, now);
  }

  private settle(paused: boolean, to: number | null, now: number): void {
    this.settling = { paused, to, until: now + SETTLE_MS };
    this.seekDue = null;
  }

  private restoreRate(p: PlayerLike): void {
    this.correcting = false;
    if (Math.abs(p.rate() - 1) > 0.001) this.run(p, 'rate:1', () => p.setRate(1));
  }

  private run(_p: PlayerLike, label: string, fn: () => void): void {
    this.applied.push(label);
    if (this.applied.length > 50) this.applied.shift();
    try { fn(); } catch {}
  }
}
