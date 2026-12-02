export interface Cue {
    start: number;
    end: number;
    text: string;
}
/** SRT et WebVTT partagent le découpage en blocs « minutage / texte ». */
export declare function parseCues(source: string): Cue[];
/** ASS / SSA : lignes `Dialogue:` ; les balises de style sont retirées, `\N` devient un retour à la ligne. */
export declare function parseAss(source: string): Cue[];
export declare function parseSubtitles(source: string, hint?: string): Cue[];
/** Texte affichable d'une réplique : balises retirées, tirets de dialogue et retours à la ligne ramenés à des espaces. */
export declare function dialogText(raw: string): string;
/** Forme de comparaison : minuscules, sans accents ni ponctuation (é → e, œ → oe, ß → ss), lettres de toutes écritures gardées. */
export declare function normalizeDialog(raw: string): string;
/** Mots d'un texte normalisé ; une suite de caractères chinois, japonais ou thaïs devient des bigrammes. */
export declare function dialogTokens(norm: string): string[];
/**
 * Ressemblance (0 à 1) d'un mot de la phrase cherchée `q` avec un mot d'une réplique `w` : identique, début de mot
 * (saisie en cours, pluriel, conjugaison), puis une faute de frappe (deux au-delà de 8 lettres).
 */
export declare function wordSimilarity(q: string, w: string, last?: boolean): number;
export interface DialogQuery {
    /** Texte à chercher dans les répliques (citation entre guillemets, ou phrase sans son préambule). */
    quote: string;
    /** La phrase cite une réplique (guillemets ou verbe de parole) plutôt qu'elle ne décrit une scène. */
    quoted: boolean;
}
/** Sépare la citation du préambule : « la scène où il dit "je suis ton père" » → « je suis ton père ». */
export declare function dialogQuery(raw: string): DialogQuery;
/** Recherche globale : la phrase ressemble-t-elle à une réplique citée (guillemets, « qui dit », « says ») ? */
export declare function looksLikeQuote(raw: string): boolean;
export interface DialogHit {
    /** Première et dernière réplique de la correspondance (une phrase coupée en deux sous-titres est retrouvée entière). */
    first: number;
    last: number;
    start: number;
    end: number;
    /** Texte affichable des répliques réunies. */
    text: string;
    /** 0 à 1 : 1 = la phrase est là mot pour mot. */
    score: number;
    /** Mots de la réplique qui correspondent (forme normalisée), pour les surligner. */
    matched: string[];
}
export interface DialogSearchOptions {
    limit?: number;
    /** Score minimal (défaut 0,55). */
    minScore?: number;
}
/**
 * Répliques les plus proches de `query` (préambule retiré, voir `dialogQuery`), de la meilleure à la moins bonne,
 * sans chevauchement. Tolère fautes de frappe, accents, ponctuation, mots manquants et phrases coupées en deux sous-titres.
 */
export declare function searchDialog(cues: readonly Cue[], query: string, opts?: DialogSearchOptions): DialogHit[];
/** Position lisible : « 42:10 » ou « 1:42:10 ». */
export declare function dialogClock(sec: number): string;
/**
 * Répliques compactées pour un modèle de langage : une ligne par réplique (texte affichable, tronqué), réunies deux à
 * deux tant que le tout dépasse `maxChars`. `map[i]` : index de la première réplique de la ligne `i`.
 */
export declare function compactDialog(cues: readonly Cue[], maxChars: number, lineMax?: number): {
    lines: string[];
    map: number[];
};
