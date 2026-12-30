export declare const MAX_SEGMENT = 40;
export declare const CONFIG_PLACEHOLDER = "[config]";
export declare const HOST_ALLOWLIST: ReadonlySet<string>;
export declare const PROJECT_WORKERS_DEV: RegExp;
export declare const isConfigSegment: (segment: string) => boolean;
export declare function scrubPath(path: string): string;
export declare const isIpLiteral: (host: string) => boolean;
export declare const isLocalName: (host: string) => boolean;
export declare function reduceHost(url: {
    hostname: string;
    protocol: string;
    host: string;
}): string;
export interface ScrubPlaceholders {
    redacted: string;
    config: string;
    debridUrl: string;
    magnetUrl: string;
    magnetText: string;
    removedUrl: string;
}
export declare const DEFAULT_PLACEHOLDERS: Readonly<ScrubPlaceholders>;
export interface ScrubOptions {
    origin?: string;
    resolveRelative?: boolean;
    hash?: (hash: string) => string;
    placeholders?: Partial<ScrubPlaceholders>;
}
export declare function tryScrubUrl(raw: string, options?: ScrubOptions): string | null;
export declare function scrubUrl(raw: string, options?: ScrubOptions): string;
export declare function scrubText(text: string, options?: ScrubOptions): string;
