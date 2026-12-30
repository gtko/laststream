export interface Cue {
    start: number;
    end: number;
    text: string;
}
export declare function parseCues(source: string): Cue[];
export declare function parseAss(source: string): Cue[];
export declare function parseSubtitles(source: string, hint?: string): Cue[];
export declare function dialogText(raw: string): string;
export declare function normalizeDialog(raw: string): string;
export declare function dialogTokens(norm: string): string[];
export declare function wordSimilarity(q: string, w: string, last?: boolean): number;
export interface DialogQuery {
    quote: string;
    quoted: boolean;
}
export declare function dialogQuery(raw: string): DialogQuery;
export declare function looksLikeQuote(raw: string): boolean;
export interface DialogHit {
    first: number;
    last: number;
    start: number;
    end: number;
    text: string;
    score: number;
    matched: string[];
}
export interface DialogSearchOptions {
    limit?: number;
    minScore?: number;
}
export declare function searchDialog(cues: readonly Cue[], query: string, opts?: DialogSearchOptions): DialogHit[];
export declare function dialogClock(sec: number): string;
