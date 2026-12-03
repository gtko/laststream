import { describe, expect, it } from 'vitest';
import { betaKeyEmail } from '../src/beta/mail.js';
import { signupLinkEmail } from '../src/billing/mail.js';

/** Gabarit commun des e-mails (LAST-1744) : logo hébergé en https, clé, date de fin, texte brut, échappement. */
describe('e-mails au gabarit Laststream', () => {
  const link = 'https://app.laststream.app/?invite=LS-AAAA-BBBB-CCCC';

  it('clé bêta : bandeau avec le logo, clé, bouton, limite d activation en français', () => {
    const mail = betaKeyEmail('a@exemple.fr', 'LS-AAAA-BBBB-CCCC', link, 'fr', Date.UTC(2027, 11, 3, 12));
    expect(mail.html).toContain('src="https://laststream.app/assets/email/hero.jpg"');
    expect(mail.html).toContain('LS-AAAA-BBBB-CCCC');
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).toContain('3 décembre 2027 à 13:00');
    expect(mail.text).toContain('Active-la sous 72 h');
    expect(mail.text).toContain('ton accès dure 1 an');
    expect(mail.html).toContain('<meta name="color-scheme" content="dark">');
  });

  it('clé bêta en anglais, sans date si elle est inconnue', () => {
    const mail = betaKeyEmail('a@exemple.fr', 'LS-AAAA-BBBB-CCCC', link, 'de');
    expect(mail.subject).toBe('Your Laststream beta access key');
    expect(mail.html).toContain('lang="en"');
    expect(mail.html).toContain('Activate it within 72 hours: after');
  });

  it('lien d inscription après paiement : même gabarit, lien échappé', () => {
    const mail = signupLinkEmail('a@exemple.fr', 'https://app.laststream.app/?invite=X&y="z"');
    expect(mail.html).toContain('assets/email/hero.jpg');
    expect(mail.html).toContain('href="https://app.laststream.app/?invite=X&#38;y=&#34;z&#34;"');
    expect(mail.html).not.toContain('y="z"');
  });
});
