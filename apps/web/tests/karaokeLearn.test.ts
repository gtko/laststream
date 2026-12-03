import { describe, expect, it } from 'vitest';
import { lookupForm, parseEnRest, parseFrWiktionary, stripWikitext } from '../src/karaoke/dict';
import { dueCards, newSrs, schedule, toInt16 } from '../src/karaoke/notebook';

const FR_PAGE = `== {{langue|fr}} ==
=== {{S|nom|fr}} ===
# Maison en français (ne doit pas sortir).

== {{langue|en}} ==
=== {{S|étymologie}} ===
: Du vieil anglais.
=== {{S|nom|en}} ===
'''house''' {{pron|haʊs|en}}
# {{lexique|architecture|en}} [[maison|Maison]], [[habitation]].
#* ''This is my '''house'''.''
# [[famille|Famille]] noble, {{w|dynastie}}.
=== {{S|verbe|en}} ===
# [[loger|Loger]], [[héberger]].
==== {{S|traductions}} ====
# ne doit pas sortir
`;

describe('dictionnaire', () => {
  it('lit la section de la langue du mot dans le Wiktionnaire français', () => {
    const g = parseFrWiktionary(FR_PAGE, 'en');
    expect(g).toEqual([
      { pos: 'Nom', senses: ['Maison, habitation.', 'Famille noble, dynastie.'] },
      { pos: 'Verbe', senses: ['Loger, héberger.'] },
    ]);
    expect(parseFrWiktionary(FR_PAGE, 'de')).toEqual([]);
  });

  it('nettoie le wikitexte et la ponctuation autour du mot', () => {
    expect(stripWikitext("{{figuré|fr}} [[a|b]] '''c''' <ref>x</ref>")).toBe('b c');
    expect(lookupForm('« Bonjour !')).toBe('Bonjour');
    expect(lookupForm("aujourd'hui,")).toBe("aujourd'hui");
  });

  it("lit l'API REST du Wiktionnaire anglais", () => {
    const json = { fr: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a href="/wiki/house">house</a>, home' }, { definition: '' }] }] };
    expect(parseEnRest(json, 'fr')).toEqual([{ pos: 'Noun', senses: ['house, home'] }]);
    expect(parseEnRest(json, 'es')).toEqual([]);
    expect(parseEnRest(null, 'fr')).toEqual([]);
  });
});

describe('révisions espacées', () => {
  const DAY = 86400e3;
  it('apprentissage puis intervalles croissants', () => {
    let s = newSrs(0);
    s = schedule(s, 2, 0); // 10 min
    expect(s.interval).toBe(0);
    expect(s.due).toBe(10 * 60e3);
    s = schedule(s, 2, s.due); // 1 jour
    expect(s.interval).toBe(1);
    s = schedule(s, 2, s.due);
    expect(s.interval).toBe(3);
    s = schedule(s, 2, s.due);
    expect(s.interval).toBe(8);
    const easy = schedule(s, 3, 0);
    expect(easy.interval).toBeGreaterThan(8 * 2.5);
  });

  it('un oubli renvoie en apprentissage et baisse la facilité', () => {
    const s = { due: 0, interval: 10, ease: 2.5, reps: 4, lapses: 0 };
    const r = schedule(s, 0, 1000);
    expect(r).toMatchObject({ interval: 0, ease: 2.3, lapses: 1, due: 1000 + 60e3 });
    expect(schedule(newSrs(0), 3, 0).due).toBe(4 * DAY);
  });

  it('cartes dues, les plus en retard d’abord, et conversion 16 bits', () => {
    const cards = [{ ...newSrs(5), id: 'a' }, { ...newSrs(1), id: 'b' }, { ...newSrs(99), id: 'c' }];
    expect(dueCards(cards, 10).map((c) => c.id)).toEqual(['b', 'a']);
    expect(Array.from(toInt16(new Float32Array([0, 1, -2, 0.5])))).toEqual([0, 32767, -32768, 16384]);
  });
});
