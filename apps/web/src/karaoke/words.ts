function cueDisplayText(text: string): string {
  return text.replace(/\{[^}]*\}/g, '').replace(/<[^>]*>/g, '');
}

export function cueWords(text: string): string[] {
  return cueDisplayText(text).split(/\s+/).filter(Boolean);
}
