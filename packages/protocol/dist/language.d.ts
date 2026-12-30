export type Lang = 'fr' | 'en' | 'es' | 'de' | 'it' | 'multi' | 'original';
export type FrVariant = 'VFF' | 'VFQ' | 'VF2' | 'TRUEFRENCH' | 'FRENCH' | 'VOSTFR' | 'SUBFRENCH';
export interface LanguageInfo {
    languages: Lang[];
    frVariant?: FrVariant;
    multi: boolean;
    subsFr: boolean;
}
export declare function parseLanguages(text: string): LanguageInfo;
