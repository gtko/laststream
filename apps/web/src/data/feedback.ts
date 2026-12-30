import type { captureException, captureFeedback } from '@sentry/browser';
import { hasCommunity, isKidProfile } from './auth';

export type FeedbackKind = 'bug' | 'idea' | 'other';
export type Value = string | number | boolean;
export type ContextSection = Record<string, Value>;

export interface FeedbackError {
  where: string;
  code: string;
  title: string;
  message: string;
  at: number;
  error?: unknown;
  extra?: ContextSection;
}

export function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export function errorCode(where: string, title: string, message = ''): string {
  const http = /\bHTTP\s*(\d{3})\b/i.exec(message) ?? /\b(\d{3})\b(?=\s*\))/.exec(message);
  return [slug(where) || 'app', slug(title) || 'erreur', http ? 'http-' + http[1] : ''].filter(Boolean).join(':').slice(0, 80);
}

let lastError: FeedbackError | null = null;

export function noteError(e: Omit<FeedbackError, 'at' | 'code'> & { code?: string }): FeedbackError {
  const noted: FeedbackError = { ...e, code: e.code ?? errorCode(e.where, e.title, e.message), at: Date.now() };
  lastError = noted;
  return noted;
}

export function recentError(now = Date.now()): FeedbackError | null {
  return lastError && now - lastError.at < 10 * 60_000 ? lastError : null;
}

export function forgetError(): void {
  lastError = null;
}

type Provider = () => ContextSection | null;
export const providers = new Map<string, Provider>();

export function setFeedbackContext(name: string, provider: Provider | null): void {
  if (provider) providers.set(name, provider);
  else providers.delete(name);
}

export interface SentryApi {
  captureException: typeof captureException;
  captureFeedback: typeof captureFeedback;
}
let sentry: SentryApi | null = null;

export function setFeedbackSentry(api: SentryApi | null): void {
  sentry = api;
}

export const sentryApi = (): SentryApi | null => sentry;

let scrub = (text: string): string => text.replace(/\b[a-z][a-z0-9+.-]*:\S+/gi, '[lien]');

export function setFeedbackScrub(fn: (text: string) => string): void {
  scrub = fn;
}

export const scrubFeedback = (text: string): string => scrub(text);

export const sentryActive = (): boolean => sentry !== null;

export const feedbackAvailable = (): boolean => !isKidProfile() && (sentryActive() || hasCommunity());

export const forumAvailable = (): boolean => hasCommunity();
