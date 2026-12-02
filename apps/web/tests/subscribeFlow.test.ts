// Abonnement de soutien (src/ui/subscribe-ui.js) : le chemin du paiement. Montant envoyé à Stripe selon le tarif choisi
// (« Soutenir » ou prix libre « J'adore »), garde-fous de saisie, titulaire seul, essai, retour de Stripe, et résiliation
// en deux temps dans les réglages. La version Google Play est couverte par subscribeStore.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  billing: vi.fn(),
  billingCheckout: vi.fn(),
  billingPortal: vi.fn(),
  billingCancel: vi.fn(),
  billingResume: vi.fn(),
}));

vi.mock('../src/data/userApi', async (orig) => ({ ...(await orig<typeof import('../src/data/userApi')>()), ...api }));

const PRICE = { amount: 2400, currency: 'eur', interval: 'year' };
const MAIN = { id: 'p-main', name: 'Grégoire', isMainProfile: true, isKid: false };
const OTHER = { id: 'p-other', name: 'Inès', isMainProfile: false, isKid: false };

type Billing = Record<string, unknown>;
const billingState = (over: Billing = {}): Billing => ({ enabled: true, access: false, canManage: true, hasCustomer: false, price: PRICE, maxAmount: 100000, ...over });

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
let reload: ReturnType<typeof vi.fn>;
const realLocation = window.location;
/** Écouteurs posés sur document par chaque copie du module : retirés après chaque test (vi.resetModules en crée une neuve). */
let added: Array<[string, EventListenerOrEventListenerObject]> = [];
const addListener = document.addEventListener.bind(document);

/** Ni rechargement ni navigation réelle sous jsdom : l'app relancée ou la page Stripe ne sont pas l'objet de ces tests. */
function stubLocation() {
  reload = vi.fn();
  vi.stubGlobal('location', { search: realLocation.search, pathname: realLocation.pathname, hash: realLocation.hash, href: realLocation.href, reload, assign: vi.fn() });
}

/** Modules neufs à chaque test : le choix du tarif et l'état lu sont gardés au niveau du module. */
async function load(profiles: unknown[] = [MAIN], active: unknown = MAIN) {
  vi.resetModules();
  const auth = await import('../src/data/auth');
  auth.auth.profiles = profiles as typeof auth.auth.profiles;
  auth.auth.profile = active as typeof auth.auth.profile;
  auth.auth.locked = false;
  return import('../src/ui/subscribe-ui.js');
}

async function mountPanel(b: Billing, search = '') {
  api.billing.mockResolvedValue(b);
  history.replaceState(null, '', '/' + search);
  stubLocation();
  const ui = await load();
  const root = document.createElement('div');
  document.body.append(root);
  await ui.mountSubscribe(root);
  return root;
}

const click = (el: Element | null) => { expect(el).not.toBeNull(); (el as HTMLElement).click(); };
function typeAmount(root: Element, value: string) {
  const input = root.querySelector<HTMLInputElement>('[data-tier-amount]')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const cta = (root: Element) => root.querySelector<HTMLButtonElement>('[data-sub-checkout]')!;

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.billingCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com/c/test' });
  history.replaceState(null, '', '/');
  stubLocation();
  vi.spyOn(document, 'addEventListener').mockImplementation((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
    added.push([type, fn]);
    addListener(type, fn, opts);
  });
});

afterEach(() => {
  for (const [type, fn] of added) document.removeEventListener(type, fn);
  added = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('écran « Activer ton accès » : montant envoyé au paiement', () => {
  it('tarif de base : aucun montant (le serveur prend le prix annuel), pour le profil principal', async () => {
    const root = await mountPanel(billingState());
    expect(cta(root).disabled).toBe(false);
    expect(cta(root).textContent).toMatch(/24/);
    click(cta(root));
    await flush();
    expect(api.billingCheckout).toHaveBeenCalledWith(undefined, 'p-main');
  });

  it('« J’adore » : le montant saisi part en centimes', async () => {
    const root = await mountPanel(billingState());
    click(root.querySelector('[data-tier="jadore"]'));
    typeAmount(root, '36');
    expect(cta(root).disabled).toBe(false);
    click(cta(root));
    await flush();
    expect(api.billingCheckout).toHaveBeenCalledWith(3600, 'p-main');
  });

  it('« J’adore » au prix de base exactement : traité comme le tarif de base', async () => {
    const root = await mountPanel(billingState());
    click(root.querySelector('[data-tier="jadore"]'));
    typeAmount(root, '24');
    click(cta(root));
    await flush();
    expect(api.billingCheckout).toHaveBeenCalledWith(undefined, 'p-main');
  });

  it('montant rapide (puce) : choisi en un clic', async () => {
    const root = await mountPanel(billingState());
    click(root.querySelector('[data-tier-pick="50"]'));
    expect(root.querySelector<HTMLInputElement>('[data-tier-amount]')!.value).toBe('50');
    click(cta(root));
    await flush();
    expect(api.billingCheckout).toHaveBeenCalledWith(5000, 'p-main');
  });

  it.each([
    ['sous le prix de base', '20'],
    ['décimal', '36,5'],
    ['vide', ''],
    ['texte', 'beaucoup'],
    ['au-dessus du plafond', '1001'],
  ])('« J’adore » %s : bouton désactivé, saisie signalée, rien n’est envoyé', async (_label, value) => {
    const root = await mountPanel(billingState());
    click(root.querySelector('[data-tier="jadore"]'));
    typeAmount(root, value);
    expect(cta(root).disabled).toBe(true);
    expect(root.querySelector('[data-tier-amount]')!.getAttribute('aria-invalid')).toBe('true');
    cta(root).click(); // un bouton désactivé ne reçoit pas le clic
    await flush();
    expect(api.billingCheckout).not.toHaveBeenCalled();
  });

  it('retour au tarif de base après une saisie invalide : bouton réactivé', async () => {
    const root = await mountPanel(billingState());
    click(root.querySelector('[data-tier="jadore"]'));
    typeAmount(root, '3');
    expect(cta(root).disabled).toBe(true);
    click(root.querySelector('[data-tier="standard"]'));
    expect(cta(root).disabled).toBe(false);
  });

  it('erreur du serveur : message clair, bouton de nouveau utilisable', async () => {
    const { UserApiError } = await import('../src/data/userApi');
    const root = await mountPanel(billingState());
    api.billingCheckout.mockRejectedValueOnce(new UserApiError(409, 'already_subscribed'));
    click(cta(root));
    await flush();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('déjà actif');
    expect(cta(root).disabled).toBe(false);
  });
});

describe('écran « Activer ton accès » : offres et cas particuliers', () => {
  it('essai payant : le bouton annonce 48 h et son prix', async () => {
    const root = await mountPanel(billingState({ trial: { days: 2, amount: 50, currency: 'eur' } }));
    expect(cta(root).textContent).toMatch(/48 h/);
    expect(cta(root).textContent).toMatch(/0,50/);
    expect(root.querySelector('.sub-trial')?.textContent).toMatch(/résilie avant/);
  });

  it('billet de parrainage : première année à moitié prix affichée', async () => {
    const root = await mountPanel(billingState({ referral: { discount: true } }));
    expect(root.querySelector('.sub-offer')?.textContent).toMatch(/12/);
  });

  it('pas le titulaire : ni prix ni paiement, seulement la consigne', async () => {
    const root = await mountPanel(billingState({ canManage: false }));
    expect(root.querySelector('[data-sub-checkout]')).toBeNull();
    expect(root.querySelector('.sub-tiers')).toBeNull();
    expect(root.textContent).toMatch(/Seul le titulaire/);
  });

  it('retour de Stripe annulé : message rassurant, paramètre retiré de l’adresse', async () => {
    const root = await mountPanel(billingState(), '?billing=cancel');
    expect(root.textContent).toMatch(/rien n’a été prélevé/);
    expect(new URLSearchParams(realLocation.search).has('billing')).toBe(false);
  });

  it('accès déjà actif : l’app redémarre au lieu d’afficher l’écran', async () => {
    const root = await mountPanel(billingState({ access: true }));
    expect(reload).toHaveBeenCalled();
    expect(root.querySelector('.sub-panel')).toBeNull();
  });
});

describe('réglages : carte « Abonnement de soutien »', () => {
  const active = { subscribed: true, reason: 'paid', status: 'active', paidUntil: '2027-12-01T00:00:00.000Z', hasCustomer: true };

  async function mountCard(b: Billing, profiles: unknown[] = [MAIN, OTHER], profile: unknown = MAIN) {
    api.billing.mockResolvedValue(b);
    const ui = await load(profiles, profile);
    const slot = document.createElement('div');
    slot.setAttribute('data-bill-slot', '');
    document.body.append(slot);
    await ui.refreshBillingCard();
    return { ui, slot };
  }

  it('autre profil du foyer : la carte reste vide et l’état n’est même pas demandé', async () => {
    const { slot } = await mountCard(billingState(active), [MAIN, OTHER], OTHER);
    expect(slot.innerHTML).toBe('');
    expect(api.billing).not.toHaveBeenCalled();
  });

  it('serveur auto-hébergé (abonnement désactivé) : rien ne s’affiche', async () => {
    const { slot } = await mountCard({ enabled: false, access: true });
    expect(slot.innerHTML).toBe('');
  });

  it('résiliation en deux temps : rien n’est résilié au premier clic', async () => {
    const { slot } = await mountCard(billingState(active));
    click(slot.querySelector('[data-bill-cancel]'));
    await flush();
    expect(api.billingCancel).not.toHaveBeenCalled();
    expect(slot.querySelector('[data-bill-cancel-yes]')).not.toBeNull();

    api.billingCancel.mockResolvedValue({ paidUntil: '2027-12-01T00:00:00.000Z' });
    api.billing.mockResolvedValue(billingState({ ...active, cancelAtPeriodEnd: true }));
    click(slot.querySelector('[data-bill-cancel-yes]'));
    await flush();
    await flush();
    expect(api.billingCancel).toHaveBeenCalledWith('p-main');
    expect(slot.querySelector('[data-bill-resume]')).not.toBeNull();
    expect(slot.querySelector('[data-bill-msg]')?.textContent).toMatch(/plus aucun prélèvement/);
  });

  it('« Garder mon abonnement » annule la confirmation', async () => {
    const { slot } = await mountCard(billingState(active));
    click(slot.querySelector('[data-bill-cancel]'));
    await flush();
    click(slot.querySelector('[data-bill-keep]'));
    await flush();
    expect(slot.querySelector('[data-bill-cancel-yes]')).toBeNull();
    expect(slot.querySelector('[data-bill-cancel]')).not.toBeNull();
    expect(api.billingCancel).not.toHaveBeenCalled();
  });

  it('abonnement résilié en cours de période : reprise en un clic', async () => {
    const { slot } = await mountCard(billingState({ ...active, cancelAtPeriodEnd: true }));
    api.billingResume.mockResolvedValue({ paidUntil: '2027-12-01T00:00:00.000Z' });
    click(slot.querySelector('[data-bill-resume]'));
    await flush();
    expect(api.billingResume).toHaveBeenCalledWith('p-main');
  });

  it('sans abonnement : souscription depuis la carte avec le montant « J’adore »', async () => {
    // Prix visibles : flag « tarifs » actif, hors bêta (réponse de /flags gardée sur l'appareil, lue au chargement).
    localStorage.setItem('laststream.flags', JSON.stringify({ beta: false, tarifs: true }));
    const { slot } = await mountCard(billingState({ subscribed: false, reason: 'none' }));
    click(slot.querySelector('[data-tier-pick="100"]'));
    click(slot.querySelector('[data-bill-checkout]'));
    await flush();
    expect(api.billingCheckout).toHaveBeenCalledWith(10000, 'p-main');
    localStorage.removeItem('laststream.flags');
  });

  it('bêta (ou tarifs coupés) : ni prix ni bouton d’abonnement, l’état seulement', async () => {
    localStorage.setItem('laststream.flags', JSON.stringify({ beta: true, tarifs: true }));
    const { slot } = await mountCard(billingState({ subscribed: false, reason: 'beta' }));
    expect(slot.querySelector('[data-bill-checkout]')).toBeNull();
    expect(slot.textContent).toContain('Bêta : accès offert pendant toute la phase de test.');
    localStorage.removeItem('laststream.flags');
  });
});
