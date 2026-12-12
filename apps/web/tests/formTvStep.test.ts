// Formulaires à la télécommande : boutons « ◀ valeur ▶ » pour date, heure et liste ; OK coche une case.
import { describe, expect, it, vi } from 'vitest';
import { bindFormSteps, dateLabel, shiftDate, shiftTime, stepField } from '../src/ui/formTvStep';
import { toDateInput } from '../src/data/eveningForm';

describe('valeurs voisines', () => {
  it('date : jour suivant ou précédent, bornée par min, invalide → vide', () => {
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2026-12-12', -1, '2026-12-12')).toBe('2026-12-12');
    expect(shiftDate('nope', 1)).toBe('');
  });

  it('heure : par quart d’heure, calée, en boucle', () => {
    expect(shiftTime('21:00', 1)).toBe('21:15');
    expect(shiftTime('21:00', -1)).toBe('20:45');
    expect(shiftTime('21:07', -1)).toBe('21:00');
    expect(shiftTime('21:07', 1)).toBe('21:15');
    expect(shiftTime('23:45', 1)).toBe('00:00');
    expect(shiftTime('', 1)).toBe('21:15');
  });

  it('libellé : aujourd’hui, demain, puis date courte', () => {
    const now = new Date(2026, 11, 12, 10).getTime();
    expect(dateLabel(toDateInput(now), now)).toBe('Aujourd’hui');
    expect(dateLabel(toDateInput(now + 864e5), now)).toBe('Demain');
    expect(dateLabel('2026-12-20', now)).toMatch(/20/);
    expect(dateLabel('x', now)).toBe('x');
  });
});

describe('boutons dans un formulaire', () => {
  const mount = () => {
    document.body.innerHTML = '<form><label for="d">Date</label><input id="d" type="date" value="2030-01-10"><input id="h" type="time" value="21:00">' +
      '<select id="r"><option value="once">Une fois</option><option value="weekly">Chaque semaine</option></select><input type="checkbox" id="c"></form>';
    const form = document.querySelector('form')!;
    bindFormSteps(form);
    return form;
  };
  const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

  it('pose un bouton par champ, le champ d’origine sort de la tabulation', () => {
    const form = mount();
    const btns = form.querySelectorAll('[data-tv-step]');
    expect(btns).toHaveLength(3);
    expect((form.querySelector('#d') as HTMLInputElement).tabIndex).toBe(-1);
    expect(btns[0]!.getAttribute('aria-label')).toMatch(/^Date : /);
    expect(btns[1]!.textContent).toBe('21:00');
    expect(btns[2]!.textContent).toBe('Une fois');
  });

  it('flèches et OK changent la valeur et émettent input + change', () => {
    const form = mount();
    const onChange = vi.fn();
    form.addEventListener('change', onChange);
    const [d, h, r] = Array.from(form.querySelectorAll('[data-tv-step]'));
    key(d!, 'ArrowRight');
    expect((form.querySelector('#d') as HTMLInputElement).value).toBe('2030-01-11');
    key(h!, 'ArrowLeft');
    expect(h!.textContent).toBe('20:45');
    (r as HTMLButtonElement).click();
    expect((form.querySelector('#r') as HTMLSelectElement).value).toBe('weekly');
    (r as HTMLButtonElement).click();
    expect((form.querySelector('#r') as HTMLSelectElement).value).toBe('once');
    expect(onChange).toHaveBeenCalledTimes(4);
    key(h!, 'ArrowUp');
    expect(h!.textContent).toBe('20:45');
  });

  it('OK (Entrée) coche la case ; champ désactivé : rien ne bouge', () => {
    const form = mount();
    const c = form.querySelector('#c') as HTMLInputElement;
    key(c, 'Enter');
    expect(c.checked).toBe(true);
    const sel = form.querySelector('#r') as HTMLSelectElement;
    sel.disabled = true;
    expect(stepField(sel, 1)).toBe(false);
  });
});
