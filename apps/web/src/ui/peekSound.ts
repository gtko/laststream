const SOUND_KEY = 'laststream.peek.sound';

export function peekSound(): boolean {
  try { return localStorage.getItem(SOUND_KEY) === '1'; } catch (_) { return false; }
}

export function flipPeekSound(): boolean {
  const on = !peekSound();
  try { localStorage.setItem(SOUND_KEY, on ? '1' : '0'); } catch (_) { return on; }
  return on;
}
