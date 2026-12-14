/* Types de la session de lecture : état partagé S (sessionState.ts) et session en cours S.P. */
import type { SourceView } from '../sources/info';
import type { LoadedSources, SourceRequest } from '../sources/load';
import type { OfflineSource } from '../downloads/offline';
import type { AddonPlayback } from './addonRequest';
import type { EpisodeInfo, SeasonInfo } from './episodes';
import type { HtmlEngine, MpvEngine, NativeEngine } from './engines';
import type { AvEngine } from './avEngine';
import type { SlowLinkWatch, StallWatch } from './failover';
import type { NamedChapter } from './fileMarkers';
import type { createCastProgress } from './castLogic';
import type { MessageBubble } from './messageBubble';
import type { Rect } from './mini';
import type { Phase } from './phase';
import type { Probe } from './server';
import type { ShellTransport } from './shell';
import type { SkipSegment } from './skip';
import type { Cue, SubtitleStyle } from './subs';
import type { ThumbFeed } from './thumbfeed';
import type { Thumbs } from './thumbview';
import type { TrackApplier } from './trackApply';
import type { ProbeTracks, SubtitleTrack } from './tracks';
import type { LevelProbe } from './audiolevel';
import type { WhoView } from './whoView';
import type { DialogResult, DialogSource } from './dialogFind';
import type { CharRef } from '../faces/characters';
import type { CastPerson } from '../faces/match';
import type { MediaRef, Note } from '../data/socialV2Api';
import type { createPlayerUI } from './ui';

export type PlayerUI = ReturnType<typeof createPlayerUI>;
export type PlayerEngine = HtmlEngine | MpvEngine | NativeEngine | AvEngine;

/** Filtre des sources de repli (salon : sources proches de celle de l'hôte). */
interface ViewFilter { (v: SourceView): boolean }
interface Unsubscribe { (): void }

/** Épisode demandé ou en cours (séries) ; vide pour un film. */
export interface EpisodeRef { season: number | null | undefined; episode: number | null | undefined }

/** Sous-titres de la session : pistes externes, piste secondaire, décalage, vitesse, style et synchro automatique. */
interface SessionSubs {
  external: SubtitleTrack[];
  loadedFor: number | null;
  loading: boolean;
  loadSeq: number;
  selectedId: string | null;
  secondaryId: string | null;
  cues2: Cue[];
  native2: boolean;
  shift2: number;
  swapped: boolean;
  cues: Cue[];
  offset: number;
  rate: number;
  rateId: string;
  shift: number;
  rateHint: string;
  style: SubtitleStyle;
  native: boolean;
  nativeCues: Cue[];
  /** Textes des sous-titres lus par mpv (piste principale, secondaire), relus à chaque relevé. */
  mpvText?: readonly [string, string] | null;
  styleOpen: boolean;
  sync: { state: string; message: string; probe?: LevelProbe | null };
  syncKey: string;
  /** Calage mémorisé gardé tel quel (à la main, ou synchro actuelle par le son). */
  syncSaved?: boolean;
}

/** Réactions horodatées du titre lu (sessionSocial.ts) : liste, déjà affichées, discrètes (salon), dernière position relevée. */
export interface NotesTimeline { media: MediaRef; key: string; list: Note[]; fired: Set<string>; quiet: Set<string>; last: number | null; version: number; renderKey: string; unsub: Unsubscribe | null }

/** Modèle de la fiche d'où la lecture est lancée (ui/fiche.js) : champs lus par le lecteur. */
interface FicheModel {
  key: string;
  name?: string;
  original?: string;
  companies?: string[];
  networks?: string[];
  year?: string;
  minutes?: number;
  genreIds?: number[];
  origLang?: string;
  origLangCode?: string;
  originCountry?: string[];
  posterPath?: string;
  backdropPath?: string;
  logo?: string;
  overview?: string;
  cast?: Array<{ id: number; name: string; character?: string; profilePath?: string; [k: string]: unknown }>;
}

/** Fiche du titre en cours (affiche, fond, logo, résumé). */
interface SessionMeta { poster: string; backdrop: string; title: string; logo: string; overview: string }

/**
 * Session de lecture (S.P) : créée par initSession (sessionOpen.ts), enrichie par chaque module du lecteur.
 * Les champs facultatifs sont posés en cours de lecture par le module qui les gère.
 */
export interface PlayerSession {
  token: symbol;
  req: SourceRequest;
  views: SourceView[];
  ranked: SourceView[];
  cur: EpisodeRef;
  view: SourceView | null;
  tried: Set<number>;
  attempts: number;
  engine: PlayerEngine | null;
  choice: { engine: string; viaServer: boolean; label: string; reason: string; backend?: string; host?: string; unsupported?: string } | null;
  probe: Probe | null;
  probeTracks: ProbeTracks;
  mediaUrl: string;
  segments: SkipSegment[];
  remoteSegments: SkipSegment[];
  fileSegments: SkipSegment[];
  ownSegments?: SkipSegment[];
  markersFor: string;
  nextDismissed: boolean;
  endDismissed?: boolean;
  lastSave: number;
  /** Position du dernier enregistrement (une pause à la même seconde n'est pas renvoyée). */
  lastSavePos?: number;
  watchedMarked: boolean;
  finished: boolean;
  subs: SessionSubs;
  defaultsDone: boolean;
  applier: TrackApplier;
  autoToast: boolean;
  autoAppliedAt: number;
  seasons: SeasonInfo[];
  episodes: Map<number, EpisodeInfo[]>;
  opener: Element | null;
  failing: boolean;
  notice: string;
  forceHls: boolean;
  startedAt: number;
  resumeTimer: ReturnType<typeof setTimeout> | null;
  imdb: string;
  addon: AddonPlayback | null;
  epQuery: string;
  epSearchOpen: boolean;
  canonical: boolean;
  pickMine: boolean;
  aspect: string;
  /** Fichier téléchargé lu hors ligne (ou film libre de la démo, `id` en `demo:`) ; `avEngine` : relu avec AVPlayer. */
  local: (OfflineSource & { avEngine?: boolean }) | null;
  localFailed: boolean;
  skipPoll: { analyzing: boolean; polls: number; lastAt: number };
  analyzed: boolean;
  model?: FicheModel | null;
  meta: SessionMeta;
  phase?: Phase;
  duration?: number;
  watch?: StallWatch;
  slowLink?: SlowLinkWatch;
  mediaBase?: string;
  hlsId?: string;
  hlsQuery?: string;
  /** Options de lancement (reprise, départ, salon…) gardées pour une relance. */
  launchOpts?: Record<string, unknown>;
  /** Source lancée d'office dans une autre langue que celle du profil (repli de langue) : sa clé (`sourceKey`), '' sinon. */
  langFallback?: string;
  /** Le passage à une source dans la langue du profil, arrivée après le lancement, a déjà été proposé. */
  langUpgradeOffered?: boolean;
  resumeMode?: string;
  startAt?: number;
  seekStart?: number | null;
  stopAt?: number;
  stopFrom?: number;
  playId?: number;
  reloading?: boolean;
  reopening?: boolean;
  videoReady?: boolean;
  memStart?: boolean;
  /** Étapes du chargeur pour une source connue d'avance (mémorisée ou préparée avant le clic). */
  knownSteps?: string[];
  /** Épisode suivant déjà préparé pendant le générique (« saison:épisode »). */
  nextPrelaunched?: string;
  autoNexting?: boolean;
  noLaunchCache?: boolean;
  manualPick?: boolean;
  fromCache?: boolean;
  directNotified?: boolean;
  clipArmed?: boolean;
  /** Scène culte : recalage sur les sous-titres de la copie lue déjà tenté (sceneRefine.ts). */
  sceneRefined?: boolean;
  /** Lien dont la durée a déjà été contrôlée (fausse vidéo du débrideur, durationCheck.ts). */
  durationFor?: string | null;
  /** Durée suspecte en observation pour ce lien (durationCheck.ts). */
  durationProbe?: { url: string; duration: number; time: number } | null;
  partySwitch?: boolean;
  mediaProxied?: boolean;
  /** Le serveur de streaming local répondait au lancement de ce média. */
  mediaUp?: boolean;
  conversion?: string;
  debridVia?: string;
  /** Course entre les sources candidates (race.ts) ; annulée à la fermeture. */
  race?: { cancel(): void } | null;
  /** Sonde du lien déjà fait pour l'adresse en cours : lecture directe possible ? */
  hint?: { url: string; probe: Probe | null; fastDirect: boolean } | null;
  fallbackFilter?: ViewFilter | null;
  /** Sources déjà relancées avec libVLC (mpv en échec) ou avec AVPlayer (refus de `<video>`). */
  libvlcTried?: Set<string>;
  avTried?: Set<string>;
  pending?: LoadedSources['pending'];
  /** Sources chargées (réponse en cours de complétion) et boucle de complétion active. */
  loaded?: LoadedSources | null;
  /** Source mémorisée lancée avant la liste complète : fusionnée à son arrivée (session.ts). */
  cacheMerge?: SourceView | null;
  pollSeq?: number;
  /** Son : mode de lecture audio (app, système…) et note affichée. */
  audioMode?: string | null;
  audioNote?: string;
  audioLang?: string;
  /** Épisodes : chargement, erreur et saison montrée dans le panneau. */
  episodesLoading?: boolean;
  episodesError?: boolean;
  panelSeason?: number;
  streamEp?: { of: string; season: number; episode: number };
  /** Repères : segment passé, annulation, chapitres nommés du fichier. */
  skipped?: number | null;
  undone?: number;
  fileChapters?: NamedChapter[];
  /** Sous-titres externes : réglage terminé, apprentissage du décalage. */
  extSettled?: boolean;
  learnToast?: boolean;
  learnTimer?: ReturnType<typeof setTimeout>;
  learnShowTimer?: ReturnType<typeof setTimeout>;
  learnNativeTimer?: ReturnType<typeof setTimeout>;
  nativeApplyTimer?: ReturnType<typeof setTimeout>;
  demoSubs?: Array<{ id: string; url: string; lang: string; [k: string]: unknown }>;
  toastBusyUntil?: number;
  lateAsk?: boolean;
  lateNote?: string;
  shareFor?: string;
  /** Fichier téléchargé vu : supprimé à la fermeture (le supprimer pendant la lecture la casserait). */
  deleteAfterWatch?: { key: string; season?: number; episode?: number } | null;
  /** Lien lent rouvert (sessionReopen.ts) : compteur, position et pistes à rétablir. */
  reopenCount?: number;
  reopenLast?: number;
  reopenAt?: number;
  reopenStale?: number;
  reopenFrom?: number;
  reopenRestarted?: boolean;
  reopenSeeking?: boolean;
  reopenPos?: number;
  reopenTracks?: { audio: string | number | null; primary: string | number | null; second: string | number | null; at: number } | null;
  /** Coque Windows : moteur demandé (mpv ou libVLC intégré). */
  mpvBackend?: string;
  /** Diffusion sur un appareil (Chromecast…) en cours. */
  casting?: { device: string; progress: ReturnType<typeof createCastProgress>; startAt: number; unfollow(): void } | null;
  castStarting?: boolean;
  /** « Qui est à l'écran ? » : modèle du titre chargé pour le calque, personnages et images de référence. */
  whoModel?: FicheModel | null;
  /** Casting chargé sans passer par la fiche, genres TMDB, casting élargi (série : épisode et saisons) et autres images par acteur. */
  whoCast?: CastPerson[];
  whoGenres?: number[];
  whoCastAsked?: boolean;
  whoWide?: { key: string; list: Promise<CastPerson[]> } | null;
  whoMore?: Map<string, Promise<{ photos: string[]; stills: string[] }>>;
  /** Préparation pendant la lecture : minuteur du préchargement, dernière relance. */
  whoPreload?: ReturnType<typeof setTimeout> | 0;
  whoWarmAt?: number;
  whoChars?: Promise<CharRef[]> | null;
  whoCharsReady?: boolean;
  /** « Chercher une réplique » (sessionDialog.ts) : sources lues, recherche et résultats. */
  dialog?: { sources: DialogSource[]; loading: Promise<DialogSource[]> | null; loadedFor: string | null; query: string; results: DialogResult[] };
  /** Notes de la timeline (sessionSocial.ts). */
  notes?: NotesTimeline | null;
  /** Écho des réactions de salon suivi pendant la lecture : de quoi le retirer. */
  partyEcho?: Unsubscribe | null;
}

/** État partagé du lecteur : interface, moteurs, aperçus, session en cours et fenêtre de la coque. */
export interface PlayerState {
  ui: PlayerUI | null;
  who: WhoView | null;
  whoUsed: boolean;
  bubble: MessageBubble | null;
  thumbs: Thumbs | null;
  feed: ThumbFeed | null;
  rangeFeed: ThumbFeed | null;
  html: HtmlEngine | null;
  mpv: MpvEngine | null;
  av: AvEngine | null;
  nativeEng: NativeEngine | null;
  P: PlayerSession | null;
  shell: ShellTransport | null;
  shellFullscreen: boolean;
  shellPip: boolean;
  nativeMini: boolean;
  lastMiniRect: Rect | null;
}
