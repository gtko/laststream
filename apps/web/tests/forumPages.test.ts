// Forum des membres : accueil (stats, recherche, séances, salons en direct), catégorie, nouveau sujet, sujet (réactions,
// citation, modification, suppression, signalement, modération, séance) et page de modération. API du forum simulée.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const detail = document.createElement('div');
  detail.id = 'detail';
  document.body.appendChild(detail);
  const now = Date.now();
  const lea = { pid: 'a1', handle: { name: 'Léa', tag: 'A1B2', full: 'Léa#A1B2' }, role: 'member', avatarColor: '#ff0000' };
  const me = { pid: 'me', handle: { name: 'Greg', tag: 'ZZ22', full: 'Greg#ZZ22' }, role: 'owner', avatarColor: '#00ff00' };
  const cats = [
    { id: 'bugs', name: 'Bugs', description: 'Les soucis', icon: '🐞', staffOnly: false, paidOnly: false, topicCount: 1, postCount: 2, lastPostAt: now },
    { id: 'watch-parties', name: 'Watch parties', description: 'Séances', icon: '🎬', staffOnly: false, paidOnly: true, topicCount: 1, postCount: 1, lastPostAt: null },
  ];
  const topic = { id: 't1', categoryId: 'bugs', title: 'Crash au lancement', author: lea, createdAt: now - 3600e3, lastPostAt: now - 60e3, lastPoster: lea, replyCount: 1, pinned: true, locked: false, hidden: false };
  const event = { ...topic, id: 't2', categoryId: 'watch-parties', title: 'Dune ce soir', pinned: false, event: { startsAt: now + 5 * 60e3, roomId: null, going: 2, mine: false } };
  return {
    detail, now, lea, me, cats, topic, event,
    toast: vi.fn(),
    go: vi.fn(),
    listParties: vi.fn(async (..._a: unknown[]) => ({ rooms: [{ id: 'r9', title: 'Alien', host: 'Tom', participants: 3 }] })),
  };
});

vi.mock('../src/ui/dom', () => ({ detailEl: h.detail, toast: h.toast }));
vi.mock('../src/ui/router', () => ({ go: h.go }));
vi.mock('../src/ui/fiche', () => ({ teardownFiche: () => undefined }));
vi.mock('../src/ui/fragments', () => ({ topBar: () => '' }));
vi.mock('../src/data/socialApi', () => ({ listParties: h.listParties }));
vi.mock('../src/data/forumApi', async (orig) => {
  const o = await orig<typeof import('../src/data/forumApi')>();
  return {
    FORUM_REACTIONS: o.FORUM_REACTIONS,
    home: vi.fn(), search: vi.fn(), topics: vi.fn(), createTopic: vi.fn(), topic: vi.fn(), reply: vi.fn(), react: vi.fn(),
    report: vi.fn(), ban: vi.fn(), editPost: vi.fn(), deletePost: vi.fn(), moderatePost: vi.fn(), setTopic: vi.fn(), rsvp: vi.fn(),
    openEvent: vi.fn(), reports: vi.fn(), dismissReports: vi.fn(), bans: vi.fn(), unban: vi.fn(), moderators: vi.fn(),
    removeModerator: vi.fn(), addModerator: vi.fn(),
  };
});

import * as api from '../src/data/forumApi';
import { auth } from '../src/data/auth';
import { showForum, teardownForum } from '../src/ui/forum';

const A = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const $ = (sel: string) => h.detail.querySelector(sel) as HTMLElement;
const $$ = (sel: string) => [...h.detail.querySelectorAll<HTMLElement>(sel)];
const btn = (label: string, root: ParentNode = h.detail) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label)!;
const confirmDialog = async () => { (document.querySelector('.cvd-veil .cvm-btn.is-accent') as HTMLElement).click(); await tick(); };

const homeData = (role = 'owner') => ({
  me: { ...h.me, role, paid: true },
  categories: h.cats,
  openReports: 2,
  pulse: {
    stats: { topics: 3, posts: 9, members: 4, postsToday: 1 },
    recent: [{ ...h.topic, excerpt: 'Ça plante' }],
    trending: [{ ...h.topic, heat: 5 }],
    activeMembers: [{ author: h.lea, posts: 3 }],
    events: [h.event, { ...h.event, id: 't3', restricted: true }, { ...h.event, id: 't4', event: { ...h.event.event, roomId: 'r1' } }],
  },
});

beforeEach(() => {
  for (const f of Object.values(A)) if (typeof f === 'function' && 'mockReset' in f) f.mockReset();
  A.home!.mockResolvedValue(homeData());
  (auth as { profile: unknown }).profile = { id: 'me', name: 'Greg', isKid: false };
  window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as never;
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  teardownForum();
  document.querySelectorAll('.cvd-veil').forEach((v) => v.remove());
  vi.clearAllMocks();
});

describe('forum : accueil', () => {
  it('stats, séances, catégories, salon en direct et recherche', async () => {
    A.search!.mockResolvedValueOnce({ topics: [h.topic] }).mockRejectedValueOnce({ status: 0 });
    A.rsvp!.mockResolvedValue({ event: { ...h.event.event, mine: true, going: 3 } });
    showForum('home');
    await tick();
    expect($('.fo-h1').textContent).toBe('Communauté');
    expect($('.fo-modbtn').textContent).toContain('2');
    expect($$('.fo-cat')).toHaveLength(2);
    expect($('.fo-live-card').textContent).toContain('Alien');
    btn('Je participe').click();
    await tick();
    expect(A.rsvp).toHaveBeenCalledWith('t2', true);
    expect($('.fo-ev .fo-going')).not.toBeNull();
    const input = $('.fo-search-in') as HTMLInputElement;
    input.value = 'crash';
    ($('.fo-search') as HTMLFormElement).requestSubmit();
    await tick();
    expect($('.fo-results').textContent).toContain('Résultats pour « crash »');
    ($('.fo-search') as HTMLFormElement).requestSubmit();
    await tick();
    expect($('.fo-results').textContent).toContain('Serveur injoignable');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect($('.fo-results').hidden).toBe(true);
  });

  it('accueil injoignable : message et bouton Réessayer', async () => {
    A.home!.mockRejectedValueOnce({ status: 402 });
    showForum('home');
    await tick();
    expect(h.detail.textContent).toContain('réservé aux membres qui soutiennent');
    btn('Réessayer').click();
    await tick();
    expect($('.fo-h1').textContent).toBe('Communauté');
  });
});

describe('forum : catégorie et nouveau sujet', () => {
  it('liste des sujets et « Plus de sujets »', async () => {
    A.topics!.mockResolvedValueOnce({ topics: [h.topic, { ...h.topic, id: 't5', pinned: false }], more: true }).mockResolvedValueOnce({ topics: [{ ...h.topic, id: 't6' }], more: false });
    showForum('cat', 'bugs');
    await tick();
    expect($('.fo-h1').textContent).toContain('Bugs');
    expect($$('.fo-topics > li')).toHaveLength(2);
    btn('Plus de sujets').click();
    await tick();
    expect(A.topics).toHaveBeenLastCalledWith('bugs', h.topic.lastPostAt);
    expect($$('.fo-topics > li')).toHaveLength(3);
  });

  it('catégorie inconnue : message', async () => {
    A.topics!.mockResolvedValueOnce({ topics: [], more: false });
    showForum('cat', 'nope');
    await tick();
    expect(h.detail.textContent).toContain('Catégorie introuvable.');
  });

  it('nouveau sujet : outils, aperçu, titre trop court puis publication', async () => {
    A.createTopic!.mockResolvedValue({ topic: { id: 't9' } });
    showForum('new', 'bugs');
    await tick();
    const select = $('.fo-select') as HTMLSelectElement;
    expect($('.fo-hint').textContent).toContain('appareil');
    select.value = 'watch-parties';
    select.dispatchEvent(new Event('change'));
    expect(($('.fo-when') as HTMLFieldSetElement).hidden).toBe(false);
    select.value = 'bugs';
    select.dispatchEvent(new Event('change'));
    const ta = $('.fo-ta') as HTMLTextAreaElement;
    ta.value = 'bonjour';
    ta.setSelectionRange(0, 7);
    btn('B').click();
    expect(ta.value).toBe('**bonjour**');
    btn('•').click();
    expect(ta.value.startsWith('- ')).toBe(true);
    btn('Aperçu').click();
    expect(($('.fo-preview') as HTMLElement).hidden).toBe(false);
    btn('Écrire').click();
    ($('.fo-compose') as HTMLFormElement).requestSubmit();
    await tick();
    expect($('.fo-err').textContent).toContain('au moins 3 caractères');
    ($('.fo-newform input.fo-input[type="text"]') as HTMLInputElement).value = 'Mon sujet';
    ($('.fo-compose') as HTMLFormElement).requestSubmit();
    await tick();
    expect(A.createTopic).toHaveBeenCalledWith('bugs', 'Mon sujet', ta.value, undefined);
    expect(h.go).toHaveBeenCalledWith('#/forum/t/t9');
  });
});

describe('forum : sujet', () => {
  const posts = () => [
    { id: 'p1', author: h.lea, body: 'Ça plante **toujours**', createdAt: h.now - 1000, hidden: '', reactions: [{ emoji: '👍', count: 1, mine: false }], canEdit: false, reported: false },
    { id: 'p2', author: h.me, body: 'Je regarde', createdAt: h.now - 500, editedAt: h.now - 100, hidden: '', reactions: [], canEdit: true, reported: false },
  ];
  const detail = (over: Record<string, unknown> = {}) => ({ topic: { ...h.event, categoryId: 'bugs', attendees: [h.lea], feedback: { reporters: 2, sentryEventIds: ['abc', 'def'] }, posts: posts(), more: true, ...over } });

  it('réactions, citation, modification, suppression, signalement, modération et réponse', async () => {
    A.topic!.mockResolvedValueOnce(detail()).mockResolvedValueOnce({ topic: { posts: [{ ...posts()[0], id: 'p3' }], more: false } });
    A.react!.mockResolvedValue({ reactions: [{ emoji: '👍', count: 2, mine: true }] });
    A.editPost!.mockResolvedValue({ post: { body: 'Corrigé', editedAt: h.now } });
    A.deletePost!.mockResolvedValue({ topicRemoved: false });
    A.report!.mockResolvedValue({});
    A.ban!.mockResolvedValue({});
    A.moderatePost!.mockRejectedValue({ code: 'forbidden' });
    A.setTopic!.mockResolvedValue({});
    A.reply!.mockResolvedValue({ post: { ...posts()[0], id: 'p4', author: h.me, body: 'Merci' } });
    A.openEvent!.mockResolvedValue({ roomId: 'room7' });
    showForum('topic', 't1');
    await tick();
    expect(h.detail.textContent).toContain('références Sentry');
    expect($$('.fo-post')).toHaveLength(2);
    // Réaction existante puis palette
    ($('.fo-react') as HTMLElement).click();
    await tick();
    expect(A.react).toHaveBeenCalledWith('p1', '👍', true);
    ($('.fo-react-add') as HTMLElement).click();
    ($('.fo-pal') as HTMLElement).click();
    await tick();
    expect(A.react).toHaveBeenCalledTimes(2);
    // Citer : le texte arrive dans la réponse
    btn('Citer').click();
    expect(($('.fo-reply .fo-ta') as HTMLTextAreaElement).value).toContain('Ça plante');
    // Modifier mon message
    const mine = $('#p-p2');
    btn('Modifier', mine).click();
    const editor = mine.querySelector('.fo-compose') as HTMLFormElement;
    (editor.querySelector('.fo-ta') as HTMLTextAreaElement).value = 'Corrigé';
    editor.requestSubmit();
    await tick();
    expect(A.editPost).toHaveBeenCalledWith('p2', 'Corrigé');
    expect(mine.textContent).toContain('Corrigé');
    // Signaler le message de Léa
    btn('Signaler', $('#p-p1')).click();
    (document.querySelector('.cvd-veil input[value="spam"]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await confirmDialog();
    expect(A.report).toHaveBeenCalledWith('p1', 'spam', undefined);
    // Masquer (refusé) puis exclure l'autrice
    btn('Masquer', $('#p-p1')).click();
    await tick();
    expect(h.toast).toHaveBeenCalledWith('Action réservée.');
    btn('Exclure l’auteur', $('#p-p1')).click();
    (document.querySelector('.cvd-veil input[value="30"]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await confirmDialog();
    expect(A.ban).toHaveBeenCalledWith('a1', 30, undefined);
    // Supprimer : deux appuis
    const del = btn('Supprimer', $('#p-p2'));
    del.click();
    expect(del.textContent).toBe('Confirmer la suppression');
    del.click();
    await tick();
    expect(A.deletePost).toHaveBeenCalledWith('p2');
    expect($('#p-p2').textContent).toContain('supprimé par son auteur');
    // Messages suivants
    btn('Messages suivants').click();
    await tick();
    expect($$('.fo-post')).toHaveLength(3);
    // Répondre
    const reply = $('.fo-reply .fo-compose') as HTMLFormElement;
    (reply.querySelector('.fo-ta') as HTMLTextAreaElement).value = 'Merci';
    reply.requestSubmit();
    await tick();
    expect(A.reply).toHaveBeenCalledWith('t1', 'Merci');
    expect($('#p-p4')).not.toBeNull();
    // Ouvrir le salon de la séance
    btn('Ouvrir le salon').click();
    await tick();
    expect(h.go).toHaveBeenCalledWith('#/party/room7');
    // Barre de l'équipe : épingle
    btn('Épingler').click();
    await tick();
    expect(A.setTopic).toHaveBeenCalledWith('t2', { pinned: true });
  });

  it('déplacer le sujet depuis la barre de l’équipe', async () => {
    A.topic!.mockResolvedValue(detail({ more: false }));
    A.setTopic!.mockResolvedValue({});
    showForum('topic', 't1');
    await tick();
    const move = $('.fo-select-sm') as HTMLSelectElement;
    move.value = 'watch-parties';
    move.dispatchEvent(new Event('change'));
    await tick();
    expect(A.setTopic).toHaveBeenCalledWith('t2', { categoryId: 'watch-parties' });
    expect(h.toast).toHaveBeenCalledWith('Sujet déplacé.');
  });

  it('séance réservée aux abonnés : encart d’accès', async () => {
    A.topic!.mockRejectedValueOnce({ code: 'paid_only' });
    showForum('topic', 't2');
    await tick();
    expect(h.detail.textContent).toContain('Séance réservée');
  });
});

describe('forum : modération', () => {
  it('signalements, exclusions et modérateurs', async () => {
    A.reports!.mockResolvedValue({ reports: [{ postId: 'p1', topicId: 't1', topicTitle: 'Crash', author: h.lea, body: 'insulte', hidden: 'auto', count: 2, reasons: ['spam', 'other'], details: ['vraiment'], firstAt: h.now }] });
    A.bans!.mockResolvedValue({ bans: [{ pid: 'b1', author: h.lea, until: null, reason: 'spam' }] });
    A.moderators!.mockResolvedValue({ moderators: [{ ...h.lea, pid: 'm1' }] });
    A.dismissReports!.mockResolvedValue({});
    A.moderatePost!.mockResolvedValue({});
    A.unban!.mockRejectedValue({ status: 0 });
    A.removeModerator!.mockResolvedValue({});
    A.addModerator!.mockRejectedValue({ status: 404 });
    A.ban!.mockResolvedValue({});
    showForum('mod');
    await tick();
    expect(h.detail.textContent).toContain('2 signalements');
    expect(h.detail.textContent).toContain('Spam ou publicité · Autre');
    btn('Garder le message').click();
    await tick();
    expect(A.dismissReports).toHaveBeenCalledWith('p1');
    btn('Masquer le message').click();
    await tick();
    expect(A.moderatePost).toHaveBeenCalledWith('p1', true);
    btn('Exclure l’auteur').click();
    await confirmDialog();
    expect(A.ban).toHaveBeenCalledWith('a1', 7, undefined);
    btn('Lever').click();
    await tick();
    expect(h.toast).toHaveBeenCalledWith('Serveur injoignable pour le moment.');
    btn('Retirer').click();
    await tick();
    expect(A.removeModerator).toHaveBeenCalledWith('m1');
    const form = $('.fo-addmod') as HTMLFormElement;
    (form.querySelector('input') as HTMLInputElement).value = 'Tom#1234';
    form.requestSubmit();
    await tick();
    expect(h.toast).toHaveBeenCalledWith('Aucun membre avec ce Nom#TAG.');
  });

  it('un membre sans rôle ne voit pas la modération', async () => {
    A.home!.mockResolvedValue(homeData('member'));
    showForum('home');
    await tick();
    showForum('mod');
    await tick();
    expect(h.detail.textContent).toContain('Réservé à l’équipe de modération.');
  });
});
