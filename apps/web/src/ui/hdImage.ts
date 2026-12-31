import { isLite } from './perf';

export function hdSize(): string {
  return document.documentElement.dataset.tvLite || isLite() ? 'w780' : 'w1280';
}

export function hdUrl(src: string): string {
  return src.replace(/\/t\/p\/w\d+\//, '/t/p/' + hdSize() + '/');
}
