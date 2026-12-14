// @vitest-environment jsdom
// Lecture qui démarre : les bandes-annonces YouTube restées dans la page (aperçu TV, héros) sont retirées.
import { describe, expect, it } from 'vitest';
import { silenceYoutubeIframes } from '../src/ui/ytSilence';
import fs from 'node:fs';
import path from 'node:path';

describe('silenceYoutubeIframes', () => {
  it('retire les iframes YouTube et garde les autres', () => {
    document.body.innerHTML =
      '<div id="tv-peek"><iframe src="https://www.youtube-nocookie.com/embed/abc?autoplay=1"></iframe></div>' +
      '<div class="hero"><iframe src="https://www.youtube.com/embed/xyz"></iframe></div>' +
      '<iframe id="autre" src="https://example.org/"></iframe>';
    expect(silenceYoutubeIframes(document)).toBe(2);
    expect(document.querySelectorAll('iframe').length).toBe(1);
    expect(document.getElementById('autre')).not.toBeNull();
  });

  it("est branché sur l'ouverture du lecteur", () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/ui/preview.ts'), 'utf8');
    expect(src).toMatch(/ls-player-starting'[^\n]*silenceYoutubeIframes\(document\)/);
  });
});
