import { cleanReportText, filterChat } from './filter.js';
import {
  CHAT_HISTORY,
  CLOSE,
  DEFAULT_SETTINGS,
  GUEST_NAMES_MAX,
  INVITES_PER_WINDOW,
  INVITE_WINDOW_MS,
  type ChatLine,
  type ClientMessage,
  type Fingerprint,
  EMPTY_ROOM_TTL_MS,
  ENTRIES_PER_WINDOW,
  ENTRY_WINDOW_MS,
  RESERVATION_MS,
  GUEST_NAME_MAX,
  HOST_GRACE_MS,
  type Identity,
  MAX_GUESTS,
  MAX_REPORTS,
  PARTY_RESUME_AHEAD_SEC,
  type PartySettings,
  type Participant,
  type PrepState,
  type StoredChatLine,
  type PlaybackState,
  REACTIONS,
  ROOM_MAX_AGE_MS,
  RTC_MAX_DATA_BYTES,
  type ReportEntry,
  type RoomData,
  type RoomInfo,
  type RtcRelay,
  type ServerMessage,
  type TurnCredentials,
  type VoteInput,
  type VoteOption,
  type VoteState,
  type VoteView,
  WAIT_LATE_MS,
} from './protocol.js';
import { GUEST_KEY_PREFIX } from './guest.js';
import { accountOf } from './keys.js';
import { canonicalName } from './names.js';
import { expectedPosition } from './sync.js';

export type Effect =
  | { kind: 'send'; to: string; msg: ServerMessage }
  | { kind: 'broadcast'; msg: ServerMessage; except?: string }
  | { kind: 'close'; to: string; code: number; reason: string }
  | { kind: 'peer'; peerId: string; msg: RtcRelay }
  | { kind: 'end' };

export type StoreKey = 'room' | 'chat' | 'reports';

export interface Member extends Identity {
  connId: string;
  joinedAt: number;
}

export type JoinCheck = 'ok' | 'room_full' | 'banned' | 'guest_limit' | 'name_taken' | 'name_changed';

export type LinkVerdict = { ok: true; epoch: number; exp: number } | { ok: false; reason: 'forbidden' | 'not_found' | 'rate_limited' };

export type EntryVerdict = { ok: true; name: string; exp: number } | { ok: false; reason: 'link_revoked' | 'room_full' | 'guest_limit' | 'rate_limited' | 'not_found' | 'name_taken' | 'name_banned' };

export type InviteVerdict = 'ok' | 'forbidden' | 'not_found' | 'guests_full' | 'rate_limited';

export function guestRefusal(check: JoinCheck): { code: number; reason: string } | undefined {
  switch (check) {
    case 'ok':
      return undefined;
    case 'banned':
      return { code: CLOSE.banned, reason: 'banned' };
    case 'room_full':
      return { code: CLOSE.full, reason: 'full' };
    case 'guest_limit':
      return { code: CLOSE.full, reason: 'guest_limit' };
    case 'name_taken':
      return { code: CLOSE.nameTaken, reason: 'name_taken' };
    case 'name_changed':
      return { code: CLOSE.nameChanged, reason: 'name_changed' };
  }
}

function waitView(who: string[], since: number, maxMs: number): ServerMessage {
  return { t: 'wait', who, since, maxMs, resumeAhead: PARTY_RESUME_AHEAD_SEC };
}

function prepMsg(user: string, prep: PrepState): ServerMessage {
  return { t: 'prep', user, ready: prep.ready, quality: prep.quality, status: prep.status };
}

function publicLine(line: StoredChatLine): ChatLine {
  return { id: line.id, from: line.from, text: line.text, at: line.at, ...(line.pos === undefined ? {} : { pos: line.pos }) };
}

const LIMITS: Readonly<Record<string, { max: number; windowMs: number }>> = {
  ping: { max: 20, windowMs: 10_000 },
  sync: { max: 10, windowMs: 10_000 },
  ctl: { max: 30, windowMs: 10_000 },
  chat: { max: 5, windowMs: 10_000 },
  react: { max: 10, windowMs: 10_000 },
  prep: { max: 20, windowMs: 10_000 },
  vote: { max: 10, windowMs: 10_000 },
  report: { max: 5, windowMs: 60_000 },
  admin: { max: 20, windowMs: 10_000 },
  rtc: { max: 60, windowMs: 10_000 },
  mesh: { max: 200, windowMs: 10_000 },
  buf: { max: 20, windowMs: 10_000 },
};

const HOST_SYNC_TOLERANCE_SEC = 0.75;

export class RoomCore {
  readonly members = new Map<string, Member>();
  readonly dirty = new Set<StoreKey>();
  readonly fresh: { entry: ReportEntry; againstId: string }[] = [];
  private readonly hits = new Map<string, number[]>();
  private inviteHits: number[] = [];
  private seq = 0;

  constructor(
    readonly data: RoomData,
    readonly chat: StoredChatLine[],
    readonly reports: ReportEntry[],
    private readonly clock: () => number,
  ) {}

  get hostId(): string {
    return this.data.meta.hostId;
  }

  removeMessage(messageId: string): { removed: boolean; effects: Effect[] } {
    const index = this.chat.findIndex((line) => line.id === messageId);
    if (index === -1) return { removed: false, effects: [] };
    this.chat.splice(index, 1);
    this.dirty.add('chat');
    const kept = this.reports.filter((report) => report.messageId !== messageId);
    if (kept.length !== this.reports.length) {
      this.reports.splice(0, this.reports.length, ...kept);
      this.dirty.add('reports');
    }
    return { removed: true, effects: [{ kind: 'broadcast', msg: { t: 'removed', messageId } }] };
  }

  info(): RoomInfo {
    const { meta } = this.data;
    return {
      id: meta.id,
      visibility: meta.visibility,
      title: meta.title,
      poster: meta.poster,
      language: meta.language,
      media: meta.media,
      fingerprint: meta.fingerprint,
      host: meta.hostName,
      participants: this.members.size,
      maxParticipants: meta.maxParticipants,
      createdAt: meta.createdAt,
    };
  }

  private roomView(): Omit<RoomInfo, 'participants'> {
    const { participants: _count, ...view } = this.info();
    void _count;
    return view;
  }

  canJoin(key: string, username?: string): JoinCheck {
    if (this.data.banned.includes(accountOf(key))) return 'banned';
    if (username !== undefined && this.keyMode() === 'profile') {
      const wanted = canonicalName(username);
      if (wanted === canonicalName(this.data.meta.hostName) && key !== this.hostId) return 'name_taken';
      for (const member of this.members.values()) {
        if (member.guest !== true && member.accountId !== key && canonicalName(member.username) === wanted) return 'name_taken';
      }
    }
    if (!this.members.has(key) && this.members.size >= this.data.meta.maxParticipants) return 'room_full';
    return 'ok';
  }

  keyMode(): 'profile' | 'account' {
    return this.data.meta.memberKeys === 'profile' ? 'profile' : 'account';
  }

  isHostAccount(accountId: string): boolean {
    return accountOf(this.hostId) === accountOf(accountId);
  }

  guestCount(): number {
    let count = 0;
    for (const member of this.members.values()) if (member.guest === true) count += 1;
    return count;
  }

  canJoinGuest(identity: Identity): JoinCheck {
    if (this.data.banned.includes(identity.accountId)) return 'banned';
    if (this.data.bannedNames?.includes(canonicalName(identity.username))) return 'banned';
    const known = this.data.guestNames?.[identity.accountId];
    if (known !== undefined && known !== identity.username) return 'name_changed';
    const reconnect = this.members.has(identity.accountId);
    const pending = this.pendingKeys().filter((key) => key !== identity.accountId).length;
    if (!reconnect && this.guestCount() + pending >= MAX_GUESTS) return 'guest_limit';
    if (!reconnect && this.members.size + pending >= this.data.meta.maxParticipants) return 'room_full';
    const wanted = canonicalName(identity.username);
    if (wanted === canonicalName(this.data.meta.hostName) && identity.accountId !== this.hostId) return 'name_taken';
    for (const member of this.members.values()) {
      if (member.accountId !== identity.accountId && canonicalName(member.username) === wanted) return 'name_taken';
    }
    return 'ok';
  }

  settings(): PartySettings {
    return this.data.settings ?? DEFAULT_SETTINGS;
  }

  private waitMaxMs(): number {
    return WAIT_LATE_MS[this.settings().waitLate];
  }

  private prepOf(accountId: string): PrepState {
    return this.data.prep?.[accountId] ?? { ready: false, quality: null, status: 'searching' };
  }

  private setPrep(accountId: string, prep: PrepState): void {
    this.data.prep = { ...this.data.prep, [accountId]: prep };
    this.dirty.add('room');
  }

  private voteViews(vote: VoteState): VoteView[] {
    const counts = new Map<string, number>();
    for (const option of Object.values(vote.choices)) counts.set(option, (counts.get(option) ?? 0) + 1);
    return vote.options.map((option) => ({ ...option, votes: counts.get(option.id) ?? 0 }));
  }

  private voteState(): VoteView[] | null {
    const vote = this.data.vote;
    return vote ? this.voteViews(vote) : null;
  }

  private forgetParticipant(accountId: string): Effect[] {
    const effects: Effect[] = [];
    if (this.data.prep?.[accountId] !== undefined) {
      const { [accountId]: _gone, ...rest } = this.data.prep;
      void _gone;
      this.data.prep = rest;
      this.dirty.add('room');
    }
    const vote = this.data.vote;
    if (vote && vote.choices[accountId] !== undefined) {
      const { [accountId]: _choice, ...choices } = vote.choices;
      void _choice;
      const next: VoteState = { ...vote, choices };
      this.data.vote = next;
      this.dirty.add('room');
      effects.push({ kind: 'broadcast', msg: { t: 'vote', options: this.voteViews(next), open: true } });
    }
    return effects;
  }

  private participant(member: Member): Participant {
    const prep = this.prepOf(member.accountId);
    return {
      username: member.username,
      avatarColor: member.avatarColor,
      ...(member.avatar ? { avatar: member.avatar } : {}),
      host: member.accountId === this.hostId,
      muted: this.data.muted.includes(member.accountId),
      joinedAt: member.joinedAt,
      peerId: member.connId,
      ...(member.guest === true ? { guest: true as const } : {}),
      ready: prep.ready,
      quality: prep.quality,
      status: prep.status,
    };
  }

  isConnected(accountId: string): boolean {
    for (const member of this.members.values()) if (member.guest !== true && accountOf(member.accountId) === accountId) return true;
    return false;
  }

  join(member: Member, turn: TurnCredentials | null = null): Effect[] {
    const effects: Effect[] = [];
    const previous = this.members.get(member.accountId);
    this.members.set(member.accountId, member);
    if (member.guest === true) this.rememberGuest(member);
    this.data.emptySince = null;
    if (member.accountId === this.hostId) this.data.hostAbsentSince = null;
    else if (previous === undefined && member.guest !== true && !this.members.has(this.hostId) && !this.hasSuccessor(member.accountId)) {
      this.data.hostAbsentSince = this.clock();
    }
    this.dirty.add('room');
    const displaced = member.guest === true ? [] : this.displaceNamesakes(member);
    const waitEffects = member.guest === true ? this.setBuffering(member.accountId, true, member.username) : [];
    const now = this.clock();
    effects.push({
      kind: 'send',
      to: member.accountId,
      msg: {
        t: 'welcome',
        you: { username: member.username, host: member.accountId === this.hostId, muted: this.data.muted.includes(member.accountId), peerId: member.connId },
        room: member.guest === true ? { ...this.roomView(), poster: null, fingerprint: null } : this.roomView(),
        state: this.data.state,
        serverTime: now,
        participants: [...this.members.values()].map((m) => this.participant(m)),
        chat: this.chat.map(publicLine),
        settings: this.settings(),
        countdownAt: this.data.countdownAt ?? null,
        vote: this.voteState(),
        ...(turn === null ? {} : { turn }),
      },
    });
    effects.push(...displaced);
    if (waitEffects.length === 0 && this.waitingIds().length > 0) effects.push({ kind: 'send', to: member.accountId, msg: this.waitMsg() });
    effects.push(...waitEffects);
    effects.push({ kind: 'broadcast', msg: { t: 'join', participant: this.participant(member) }, except: member.accountId });
    if (previous === undefined) {
      effects.push({ kind: 'broadcast', msg: { t: 'event', kind: 'join', by: member.username, pos: this.positionNow(now) }, except: member.accountId });
    }
    return effects;
  }

  private displaceNamesakes(member: Member): Effect[] {
    const wanted = canonicalName(member.username);
    const effects: Effect[] = [];
    for (const guest of Array.from(this.members.values())) {
      if (guest.guest !== true || canonicalName(guest.username) !== wanted) continue;
      this.members.delete(guest.accountId);
      this.forgetTimedOut(guest.accountId);
      effects.push(
        { kind: 'close', to: guest.accountId, code: CLOSE.nameTaken, reason: 'name_taken' },
        { kind: 'broadcast', msg: { t: 'leave', user: guest.username }, except: member.accountId },
        ...this.forgetParticipant(guest.accountId),
        ...this.setBuffering(guest.accountId, false, guest.username),
      );
    }
    return effects;
  }

  private hasSuccessor(except?: string): boolean {
    for (const member of this.members.values()) if (member.guest !== true && member.accountId !== except) return true;
    return false;
  }

  private positionNow(now: number): number {
    return expectedPosition(this.data.state, now);
  }

  leave(accountId: string, connId: string): Effect[] {
    const member = this.members.get(accountId);
    if (member === undefined || member.connId !== connId) return [];
    this.members.delete(accountId);
    this.forgetTimedOut(accountId);
    const now = this.clock();
    if (accountId === this.hostId) this.data.hostAbsentSince = now;
    if (this.members.size === 0) this.data.emptySince = now;
    this.dirty.add('room');
    const forgotten = this.forgetParticipant(accountId);
    return [
      { kind: 'broadcast', msg: { t: 'leave', user: member.username } },
      { kind: 'broadcast', msg: { t: 'event', kind: 'leave', by: member.username, pos: this.positionNow(now) } },
      ...forgotten,
      ...this.setBuffering(accountId, false, member.username),
    ];
  }

  private rememberGuest(member: Member): void {
    const names: Record<string, string> = { ...this.data.guestNames };
    delete names[member.accountId];
    names[member.accountId] = member.username;
    this.data.guestNames = this.trimGuestNames(names);
    if (this.data.guestReserved?.[member.accountId] !== undefined) {
      const { [member.accountId]: _done, ...rest } = this.data.guestReserved;
      void _done;
      this.data.guestReserved = rest;
    }
  }

  private trimGuestNames(names: Record<string, string>): Record<string, string> {
    const protectedKeys = new Set<string>([...this.members.keys(), ...this.pendingKeys()]);
    for (const key of Object.keys(names)) {
      if (Object.keys(names).length <= GUEST_NAMES_MAX) break;
      if (!protectedKeys.has(key)) delete names[key];
    }
    return names;
  }

  private pendingKeys(): string[] {
    const now = this.clock();
    return Object.entries(this.data.guestReserved ?? {})
      .filter(([key, at]) => now - at < RESERVATION_MS && !this.members.has(key))
      .map(([key]) => key);
  }

  private pruneReservations(): void {
    const reserved = this.data.guestReserved;
    if (reserved === undefined) return;
    const now = this.clock();
    const kept: Record<string, number> = {};
    const names = { ...this.data.guestNames };
    let changed = false;
    for (const [key, at] of Object.entries(reserved)) {
      if (now - at < RESERVATION_MS || this.members.has(key)) {
        if (now - at < RESERVATION_MS) kept[key] = at;
        continue;
      }
      delete names[key];
      changed = true;
    }
    if (!changed && Object.keys(kept).length === Object.keys(reserved).length) return;
    this.data.guestReserved = kept;
    this.data.guestNames = names;
    this.dirty.add('room');
  }

  inviteVerdict(requesterId: string): InviteVerdict {
    if (!this.isHostAccount(requesterId) || !this.members.has(this.hostId)) return 'forbidden';
    if (this.guestCount() >= MAX_GUESTS) return 'guests_full';
    const now = this.clock();
    const recent = this.inviteHits.filter((at) => now - at < INVITE_WINDOW_MS);
    this.inviteHits = recent;
    if (recent.length >= INVITES_PER_WINDOW) return 'rate_limited';
    recent.push(now);
    return 'ok';
  }

  linkExpiry(): number {
    return this.data.meta.createdAt + ROOM_MAX_AGE_MS;
  }

  inviteLink(requesterId: string, rotate: boolean): LinkVerdict {
    if (!this.isHostAccount(requesterId) || !this.members.has(this.hostId)) return { ok: false, reason: 'forbidden' };
    if (rotate) {
      const now = this.clock();
      const recent = this.inviteHits.filter((at) => now - at < INVITE_WINDOW_MS);
      this.inviteHits = recent;
      if (recent.length >= INVITES_PER_WINDOW) return { ok: false, reason: 'rate_limited' };
      recent.push(now);
      this.data.inviteEpoch = (this.data.inviteEpoch ?? 0) + 1;
      this.dirty.add('room');
    }
    return { ok: true, epoch: this.data.inviteEpoch ?? 0, exp: this.linkExpiry() };
  }

  enterGuest(guestId: string, wanted: string, epoch: number): EntryVerdict {
    if (epoch !== (this.data.inviteEpoch ?? 0)) return { ok: false, reason: 'link_revoked' };
    this.pruneReservations();
    const pending = this.pendingKeys().length;
    if (this.members.size + pending >= this.data.meta.maxParticipants) return { ok: false, reason: 'room_full' };
    if (this.guestCount() + pending >= MAX_GUESTS) return { ok: false, reason: 'guest_limit' };
    const now = this.clock();
    const recent = (this.data.entryHits ?? []).filter((at) => now - at < ENTRY_WINDOW_MS);
    if (recent.length >= ENTRIES_PER_WINDOW) return { ok: false, reason: 'rate_limited' };
    recent.push(now);
    this.data.entryHits = recent;
    this.dirty.add('room');
    const wantedKey = canonicalName(wanted);
    if (this.data.bannedNames?.includes(wantedKey)) return { ok: false, reason: 'name_banned' };
    if (wantedKey === canonicalName(this.data.meta.hostName)) return { ok: false, reason: 'name_taken' };
    for (const member of this.members.values()) if (member.guest !== true && canonicalName(member.username) === wantedKey) return { ok: false, reason: 'name_taken' };
    const taken = new Set<string>();
    for (const member of this.members.values()) taken.add(canonicalName(member.username));
    for (const name of Object.values(this.data.guestNames ?? {})) taken.add(canonicalName(name));
    let name = wanted;
    for (let n = 2; taken.has(canonicalName(name)); n += 1) {
      const suffix = ` ${n}`;
      name = `${Array.from(wanted)
        .slice(0, GUEST_NAME_MAX - suffix.length)
        .join('')
        .trimEnd()}${suffix}`;
    }
    const names: Record<string, string> = { ...this.data.guestNames };
    names[`${GUEST_KEY_PREFIX}${guestId}`] = name;
    this.data.guestNames = this.trimGuestNames(names);
    this.data.guestReserved = { ...this.data.guestReserved, [`${GUEST_KEY_PREFIX}${guestId}`]: now };
    this.data.linkGuests = [...(this.data.linkGuests ?? []).filter((key) => key !== `${GUEST_KEY_PREFIX}${guestId}`), `${GUEST_KEY_PREFIX}${guestId}`].slice(-GUEST_NAMES_MAX);
    this.dirty.add('room');
    return { ok: true, name, exp: this.linkExpiry() };
  }

  private allow(accountId: string, kind: keyof typeof LIMITS): 'ok' | 'limited' | 'abusive' {
    const limit = LIMITS[kind];
    if (limit === undefined) return 'ok';
    const now = this.clock();
    const key = `${accountId}|${kind}`;
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < limit.windowMs);
    recent.push(now);
    this.hits.set(key, recent);
    if (recent.length > limit.max * 2) return 'abusive';
    return recent.length > limit.max ? 'limited' : 'ok';
  }

  private err(to: string, code: string): Effect[] {
    return [{ kind: 'send', to, msg: { t: 'error', code } }];
  }

  private nextState(playing: boolean, pos: number): PlaybackState {
    return { playing, pos, at: this.clock(), rev: this.data.state.rev + 1 };
  }

  private waitingIds(): string[] {
    return this.data.waiting ?? [];
  }

  private timedOutIds(): string[] {
    return this.data.waitTimedOut ?? [];
  }

  private markTimedOut(ids: string[]): void {
    if (ids.length === 0) return;
    const timedOut = this.timedOutIds();
    this.data.waitTimedOut = [...timedOut, ...ids.filter((id) => !timedOut.includes(id))];
    this.dirty.add('room');
  }

  private forgetTimedOut(accountId: string): void {
    const timedOut = this.timedOutIds();
    if (!timedOut.includes(accountId)) return;
    this.data.waitTimedOut = timedOut.filter((id) => id !== accountId);
    this.dirty.add('room');
  }

  private waitDeadline(): number | null {
    const since = this.data.waitSince ?? null;
    return since === null ? null : since + this.waitMaxMs();
  }

  private waitMsg(): ServerMessage {
    const who: string[] = [];
    for (const id of this.waitingIds()) {
      const name = this.members.get(id)?.username;
      if (name !== undefined) who.push(name);
    }
    return waitView(who, this.data.waitSince ?? 0, this.waitMaxMs());
  }

  private setBuffering(accountId: string, buffering: boolean, by: string): Effect[] {
    if (buffering && this.waitMaxMs() === 0) return [];
    if (buffering && this.timedOutIds().includes(accountId)) return [];
    const waiting = this.waitingIds();
    if (waiting.includes(accountId) === buffering) return [];
    this.dirty.add('room');
    if (buffering) {
      const opening = waiting.length === 0;
      this.data.waiting = [...waiting, accountId];
      const effects: Effect[] = opening ? this.openWait(by) : [];
      return [...effects, { kind: 'broadcast', msg: this.waitMsg() }];
    }
    this.data.waiting = waiting.filter((id) => id !== accountId);
    if (this.data.waiting.length === 0) return this.closeWait(by);
    return [{ kind: 'broadcast', msg: this.waitMsg() }];
  }

  private openWait(by: string): Effect[] {
    const now = this.clock();
    this.data.waitSince = now;
    const current = this.data.state;
    if (!current.playing) {
      this.data.heldByWait = false;
      return [];
    }
    this.data.heldByWait = true;
    this.data.state = this.nextState(false, expectedPosition(current, now));
    return [{ kind: 'broadcast', msg: { t: 'state', state: this.data.state, serverTime: now, by } }];
  }

  private closeWait(by: string): Effect[] {
    const since = this.data.waitSince ?? 0;
    const held = this.data.heldByWait === true;
    this.data.waiting = [];
    this.data.waitSince = null;
    this.data.heldByWait = false;
    this.dirty.add('room');
    const effects: Effect[] = [{ kind: 'broadcast', msg: waitView([], since, this.waitMaxMs()) }];
    if (held) {
      this.data.state = this.nextState(true, this.data.state.pos);
      effects.push({ kind: 'broadcast', msg: { t: 'state', state: this.data.state, serverTime: this.clock(), by } });
    }
    return effects;
  }

  private findByName(username: string): Member | undefined {
    let guest: Member | undefined;
    for (const member of this.members.values()) {
      if (member.username !== username) continue;
      if (member.guest !== true) return member;
      guest ??= member;
    }
    return guest;
  }

  handle(accountId: string, message: ClientMessage): Effect[] {
    const member = this.members.get(accountId);
    if (member === undefined) return [];
    const kind = rateKind(message);
    const verdict = this.allow(accountId, kind);
    if (verdict === 'abusive') return [{ kind: 'close', to: accountId, code: CLOSE.rateLimited, reason: 'rate_limited' }];
    if (verdict === 'limited') return this.err(accountId, 'rate_limited');
    const now = this.clock();
    const isHost = accountId === this.hostId;

    switch (message.t) {
      case 'ping':
        return [{ kind: 'send', to: accountId, msg: { t: 'pong', c: message.c, s: now } }];
      case 'sync':
        return [{ kind: 'send', to: accountId, msg: { t: 'state', state: this.data.state, serverTime: now, by: this.data.meta.hostName } }];
      case 'ctl': {
        const action = message.action;
        if (action !== 'sync' && this.settings().control === 'host' && !isHost) return this.err(accountId, 'not_host');
        const current = this.data.state;
        const before = expectedPosition(current, now);
        const waiting = this.waitingIds().length > 0;
        if (action === 'seek') this.forgetTimedOut(accountId);
        if (action === 'sync') {
          if (!isHost) return this.err(accountId, 'not_host');
          if (Math.abs(message.pos - expectedPosition(current, now)) <= HOST_SYNC_TOLERANCE_SEC) return [];
          this.data.state = this.nextState(current.playing, message.pos);
        } else if (waiting && action === 'play') {
          this.data.state = this.nextState(false, message.pos);
          this.data.heldByWait = true;
        } else {
          this.data.state = this.nextState(action === 'seek' ? current.playing : action === 'play', message.pos);
          if (action === 'pause') this.data.heldByWait = false;
        }
        this.dirty.add('room');
        const effects: Effect[] = [{ kind: 'broadcast', msg: { t: 'state', state: this.data.state, serverTime: now, by: member.username } }];
        if (action !== 'sync') {
          effects.push(...this.cancelCountdown(member.username));
          const delta = action === 'seek' ? Math.round((message.pos - before) * 10) / 10 : undefined;
          effects.push({ kind: 'broadcast', msg: { t: 'event', kind: action, by: member.username, pos: message.pos, ...(delta === undefined ? {} : { delta }) } });
        }
        return effects;
      }
      case 'buf':
        if (message.ready) this.forgetTimedOut(accountId);
        return this.setBuffering(accountId, !message.ready, member.username);
      case 'episode': {
        if (!isHost) return this.err(accountId, 'not_host');
        const meta = this.data.meta;
        if (meta.media.type !== 'series') return this.err(accountId, 'not_series');
        meta.media = { ...meta.media, season: message.season, episode: message.episode };
        meta.fingerprint = message.fingerprint;
        this.data.state = this.nextState(false, 0);
        this.data.heldByWait = false;
        this.dirty.add('room');
        const media: Extract<ServerMessage, { t: 'media' }> = { t: 'media', media: meta.media, fingerprint: meta.fingerprint, state: this.data.state, serverTime: now };
        return [...this.members.values()].map((m): Effect => ({ kind: 'send', to: m.accountId, msg: m.guest === true ? { ...media, fingerprint: null } : media }));
      }
      case 'source': {
        if (!isHost) return this.err(accountId, 'not_host');
        const meta = this.data.meta;
        const language = message.language ?? meta.language;
        if (sameFingerprint(meta.fingerprint, message.fingerprint) && language === meta.language) return [];
        meta.fingerprint = message.fingerprint;
        meta.language = language;
        this.dirty.add('room');
        return [...this.members.values()].map((m): Effect => ({ kind: 'send', to: m.accountId, msg: { t: 'source', fingerprint: m.guest === true ? null : message.fingerprint, language: language ?? '', by: member.username } }));
      }
      case 'chat': {
        if (this.data.muted.includes(accountId)) return this.err(accountId, 'muted');
        const filtered = filterChat(message.text);
        if (!filtered.ok) return this.err(accountId, 'empty_message');
        const line: StoredChatLine = {
          id: `${now.toString(36)}${(this.seq++).toString(36)}`,
          from: member.username,
          fromId: accountId,
          text: filtered.text,
          at: now,
          ...(message.pos === null ? {} : { pos: message.pos }),
        };
        this.chat.push(line);
        if (this.chat.length > CHAT_HISTORY) this.chat.splice(0, this.chat.length - CHAT_HISTORY);
        this.dirty.add('chat');
        return [{ kind: 'broadcast', msg: { t: 'chat', line: publicLine(line) } }];
      }
      case 'react': {
        if (this.data.muted.includes(accountId)) return this.err(accountId, 'muted');
        if (this.settings().reactions === 'off') return this.err(accountId, 'reactions_off');
        if (!(REACTIONS as readonly string[]).includes(message.emoji)) return this.err(accountId, 'invalid_reaction');
        return [{ kind: 'broadcast', msg: { t: 'react', user: member.username, by: member.username, emoji: message.emoji, at: now, pos: message.pos } }];
      }
      case 'settings': {
        if (!isHost) return this.err(accountId, 'not_host');
        const patch: Partial<PartySettings> = {};
        if (message.control !== undefined) patch.control = message.control;
        if (message.waitLate !== undefined) patch.waitLate = message.waitLate;
        if (message.reactions !== undefined) patch.reactions = message.reactions;
        this.data.settings = { ...this.settings(), ...patch };
        this.dirty.add('room');
        const effects: Effect[] = [{ kind: 'broadcast', msg: { t: 'settings', settings: this.data.settings, by: member.username } }];
        if (this.waitingIds().length > 0) {
          if (this.waitMaxMs() === 0) effects.push(...this.closeWait(member.username));
          else effects.push({ kind: 'broadcast', msg: this.waitMsg() });
        }
        return effects;
      }
      case 'ready': {
        const before = this.prepOf(accountId);
        if (before.ready === message.ready && before.quality === message.quality) return [];
        const next: PrepState = { ready: message.ready, quality: message.quality, status: before.status };
        this.setPrep(accountId, next);
        return [{ kind: 'broadcast', msg: prepMsg(member.username, next) }];
      }
      case 'status': {
        const before = this.prepOf(accountId);
        if (before.status === message.status) return [];
        const next: PrepState = { ...before, status: message.status };
        this.setPrep(accountId, next);
        return [{ kind: 'broadcast', msg: prepMsg(member.username, next) }];
      }
      case 'start': {
        if (!isHost) return this.err(accountId, 'not_host');
        if (this.data.state.playing) return this.err(accountId, 'already_playing');
        const at = now + message.countdown * 1000;
        this.data.countdownAt = at;
        this.dirty.add('room');
        return [{ kind: 'broadcast', msg: { t: 'countdown', at, by: member.username } }];
      }
      case 'vote_open': {
        if (!isHost) return this.err(accountId, 'not_host');
        if (this.data.vote) return this.err(accountId, 'vote_already_open');
        const options: VoteOption[] = message.options.map((option, index) => ({ id: `o${index}`, ...option }));
        const opened: VoteState = { options, choices: {} };
        this.data.vote = opened;
        this.dirty.add('room');
        return [{ kind: 'broadcast', msg: { t: 'vote', options: this.voteViews(opened), open: true } }];
      }
      case 'vote': {
        const vote = this.data.vote;
        if (!vote) return this.err(accountId, 'no_vote');
        if (!vote.options.some((option) => option.id === message.optionId)) return this.err(accountId, 'invalid_option');
        const next: VoteState = { ...vote, choices: { ...vote.choices, [accountId]: message.optionId } };
        this.data.vote = next;
        this.dirty.add('room');
        return [{ kind: 'broadcast', msg: { t: 'vote', options: this.voteViews(next), open: true } }];
      }
      case 'vote_close': {
        if (!isHost) return this.err(accountId, 'not_host');
        const vote = this.data.vote;
        if (!vote) return this.err(accountId, 'no_vote');
        const tally = this.voteViews(vote);
        this.data.vote = null;
        this.dirty.add('room');
        const effects: Effect[] = [{ kind: 'broadcast', msg: { t: 'vote', options: tally, open: false } }];
        const total = tally.reduce((sum, option) => sum + option.votes, 0);
        if (total > 0) {
          const winner = tally.reduce((best, option) => (option.votes > best.votes ? option : best), tally[0] as VoteView);
          effects.push(...this.cancelCountdown(member.username), ...this.changeTitle(winner));
        }
        return effects;
      }
      case 'report': {
        const line = this.chat.find((entry) => entry.id === message.messageId);
        if (line === undefined) return this.err(accountId, 'message_not_found');
        if (line.fromId === accountId) return this.err(accountId, 'cannot_report_self');
        const already = this.reports.some((r) => r.messageId === line.id && r.by === member.username);
        if (!already) {
          const entry: ReportEntry = {
            messageId: line.id,
            by: member.username,
            against: line.from,
            text: cleanReportText(line.text),
            reason: message.reason === null ? null : cleanReportText(message.reason) || null,
            at: now,
          };
          this.reports.push(entry);
          this.fresh.push({ entry, againstId: accountOf(line.fromId) });
          if (this.reports.length > MAX_REPORTS) this.reports.splice(0, this.reports.length - MAX_REPORTS);
          this.dirty.add('reports');
        }
        const effects: Effect[] = [{ kind: 'send', to: accountId, msg: { t: 'reported', messageId: line.id } }];
        if (!already && this.hostId !== accountId && this.members.has(this.hostId)) {
          effects.push({ kind: 'send', to: this.hostId, msg: { t: 'reported', messageId: line.id, by: member.username, against: line.from, text: line.text } });
        }
        return effects;
      }
      case 'kick': {
        if (!isHost) return this.err(accountId, 'not_host');
        const target = this.findByName(message.user);
        if (target === undefined) return this.err(accountId, 'user_not_found');
        if (target.accountId === accountId) return this.err(accountId, 'cannot_target_self');
        const ownAccount = accountOf(target.accountId) === accountOf(accountId);
        const victims = ownAccount
          ? [target]
          : [...this.members.values()].filter((m) => m.accountId === target.accountId || (m.guest !== true && target.guest !== true && accountOf(m.accountId) === accountOf(target.accountId)));
        if (!ownAccount && !this.data.banned.includes(accountOf(target.accountId))) this.data.banned.push(accountOf(target.accountId));
        this.dirty.add('room');
        const effects: Effect[] = [];
        for (const victim of victims) {
          this.members.delete(victim.accountId);
          this.forgetTimedOut(victim.accountId);
          effects.push(
            { kind: 'close', to: victim.accountId, code: CLOSE.kicked, reason: 'kicked' },
            { kind: 'broadcast', msg: { t: 'leave', user: victim.username } },
            { kind: 'broadcast', msg: { t: 'event', kind: 'leave', by: victim.username, pos: this.positionNow(now) } },
            ...this.forgetParticipant(victim.accountId),
            ...this.setBuffering(victim.accountId, false, member.username),
          );
        }
        if (target.guest === true && this.data.linkGuests?.includes(target.accountId)) {
          this.data.inviteEpoch = (this.data.inviteEpoch ?? 0) + 1;
          const banned = canonicalName(target.username);
          this.data.bannedNames = [...(this.data.bannedNames ?? []).filter((n) => n !== banned), banned].slice(-GUEST_NAMES_MAX);
          effects.push({ kind: 'send', to: this.hostId, msg: { t: 'link_renewed' } });
        }
        return effects;
      }
      case 'mute': {
        if (!isHost) return this.err(accountId, 'not_host');
        const target = this.findByName(message.user);
        if (target === undefined) return this.err(accountId, 'user_not_found');
        if (target.accountId === accountId) return this.err(accountId, 'cannot_target_self');
        const muted = this.data.muted.filter((id) => id !== target.accountId);
        if (message.muted) muted.push(target.accountId);
        this.data.muted = muted;
        this.dirty.add('room');
        return [{ kind: 'broadcast', msg: { t: 'muted', user: target.username, muted: message.muted } }];
      }
      case 'transfer': {
        if (!isHost) return this.err(accountId, 'not_host');
        const target = this.findByName(message.user);
        if (target === undefined) return this.err(accountId, 'user_not_found');
        if (target.accountId === accountId) return this.err(accountId, 'cannot_target_self');
        if (target.guest === true) return this.err(accountId, 'guest_cannot_host');
        this.setHost(target);
        return [{ kind: 'broadcast', msg: { t: 'host', user: target.username } }];
      }
      case 'end':
        if (!isHost) return this.err(accountId, 'not_host');
        return [{ kind: 'broadcast', msg: { t: 'ended', reason: 'host_ended' } }, { kind: 'end' }];
      case 'rtc': {
        if (message.bytes > RTC_MAX_DATA_BYTES) return this.err(accountId, 'rtc_too_large');
        if (message.to === member.connId) return this.err(accountId, 'cannot_target_self');
        const peer = [...this.members.values()].find((other) => other.connId === message.to);
        if (peer === undefined) return this.err(accountId, 'peer_not_found');
        if (isMeshSignal(message)) {
          if (typeof message.data.t !== 'string' || !MESH_SIGNAL_TYPES.has(message.data.t)) return this.err(accountId, 'invalid_message');
          if (member.guest !== true || peer.guest !== true) return this.err(accountId, 'mesh_guests_only');
        }
        return [{ kind: 'peer', peerId: peer.connId, msg: { type: 'rtc', from: member.connId, data: message.data } }];
      }
    }
  }

  private cancelCountdown(by: string): Effect[] {
    if (this.data.countdownAt === null || this.data.countdownAt === undefined) return [];
    this.data.countdownAt = null;
    this.dirty.add('room');
    return [{ kind: 'broadcast', msg: { t: 'countdown', at: null, by } }];
  }

  private beginPlayback(by: string, now: number): Effect[] {
    if (this.waitingIds().length > 0) {
      this.data.heldByWait = true;
      this.dirty.add('room');
      return [];
    }
    this.data.state = this.nextState(true, expectedPosition(this.data.state, now));
    this.data.heldByWait = false;
    this.dirty.add('room');
    return [{ kind: 'broadcast', msg: { t: 'state', state: this.data.state, serverTime: now, by } }];
  }

  private changeTitle(option: VoteInput): Effect[] {
    const now = this.clock();
    const { meta } = this.data;
    meta.title = option.title;
    meta.poster = null;
    meta.media = { type: option.type, tmdbId: option.tmdbId, imdbId: null, season: null, episode: null };
    meta.fingerprint = null;
    this.data.state = this.nextState(false, 0);
    this.data.heldByWait = false;
    this.dirty.add('room');
    const media: Extract<ServerMessage, { t: 'media' }> = { t: 'media', media: meta.media, fingerprint: null, state: this.data.state, serverTime: now };
    return [...this.members.values()].map((m): Effect => ({ kind: 'send', to: m.accountId, msg: media }));
  }

  private setHost(member: Member): void {
    this.data.meta.hostId = member.accountId;
    this.data.meta.hostName = member.username;
    this.data.muted = this.data.muted.filter((id) => id !== member.accountId);
    this.data.hostAbsentSince = null;
    this.dirty.add('room');
  }

  end(reason: string): Effect[] {
    return [{ kind: 'broadcast', msg: { t: 'ended', reason } }, { kind: 'end' }];
  }

  tick(): { effects: Effect[]; next: number | null } {
    const now = this.clock();
    const { data } = this;
    if (now - data.meta.createdAt >= ROOM_MAX_AGE_MS) return { effects: this.end('expired'), next: null };
    this.pruneReservations();
    const effects: Effect[] = [];
    const deadline = this.waitDeadline();
    if (deadline !== null && now >= deadline) {
      this.markTimedOut(this.waitingIds());
      effects.push(...this.closeWait(data.meta.hostName));
    }
    const startAt = data.countdownAt ?? null;
    if (startAt !== null && now >= startAt) effects.push(...this.cancelCountdown(data.meta.hostName), ...this.beginPlayback(data.meta.hostName, now));
    if (this.members.size === 0) {
      const since = data.emptySince ?? now;
      if (data.emptySince === null) {
        data.emptySince = now;
        this.dirty.add('room');
      }
      if (now - since >= EMPTY_ROOM_TTL_MS) return { effects: [...effects, ...this.end('empty')], next: null };
      return { effects, next: since + EMPTY_ROOM_TTL_MS };
    }
    if (!this.members.has(this.hostId)) {
      const since = data.hostAbsentSince ?? now;
      if (data.hostAbsentSince === null) {
        data.hostAbsentSince = now;
        this.dirty.add('room');
      }
      if (now - since >= HOST_GRACE_MS) {
        const successor = [...this.members.values()].filter((m) => m.guest !== true).sort((a, b) => a.joinedAt - b.joinedAt)[0];
        if (successor !== undefined) {
          this.setHost(successor);
          effects.push({ kind: 'broadcast', msg: { t: 'host', user: successor.username } });
        }
      } else {
        return { effects, next: since + HOST_GRACE_MS };
      }
    }
    return { effects, next: data.meta.createdAt + ROOM_MAX_AGE_MS };
  }

  nextWake(): number | null {
    const { data } = this;
    const wakes = [data.meta.createdAt + ROOM_MAX_AGE_MS];
    if (this.members.size === 0) wakes.push((data.emptySince ?? this.clock()) + EMPTY_ROOM_TTL_MS);
    else if (!this.members.has(this.hostId) && this.hasSuccessor()) wakes.push((data.hostAbsentSince ?? this.clock()) + HOST_GRACE_MS);
    const deadline = this.waitDeadline();
    if (deadline !== null) wakes.push(deadline);
    if (typeof data.countdownAt === 'number') wakes.push(data.countdownAt);
    return Math.min(...wakes);
  }
}

const MESH_SIGNAL_TYPES: ReadonlySet<string> = new Set(['hello', 'offer', 'answer', 'ice']);

function isMeshSignal(message: ClientMessage): boolean {
  return message.t === 'rtc' && message.data.m === 'mesh';
}

function sameFingerprint(a: Fingerprint | null, b: Fingerprint | null): boolean {
  if (a === null || b === null) return a === b;
  return a.fileName === b.fileName && a.size === b.size && a.hash === b.hash;
}

function rateKind(message: ClientMessage): string {
  if (isMeshSignal(message)) return 'mesh';
  switch (message.t) {
    case 'kick':
    case 'mute':
    case 'transfer':
    case 'end':
    case 'episode':
    case 'settings':
    case 'start':
    case 'vote_open':
    case 'vote_close':
      return 'admin';
    case 'ready':
    case 'status':
    case 'source':
      return 'prep';
    default:
      return message.t;
  }
}
