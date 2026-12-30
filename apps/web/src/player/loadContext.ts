interface LoadPerson { name: string; role: string; img: string }
export interface LoadContext {
  label: string;
  text: string;
  people: LoadPerson[];
}

export interface LoadContextInput {
  type: string;
  season: number | null | undefined;
  episode: number | null | undefined;
  episodes?: ReadonlyArray<{ episode: number; overview?: string }>;
  overview: string;
  hideSpoilers: boolean;
  cast?: ReadonlyArray<{ name: string; character?: string; profilePath?: string }>;
  imgOf: (path: string) => string;
  labels: { previously: (episode: number) => string; episode: string; film: string };
}

export function clipText(text: string, max = 260): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–-]+$/, '') + '…';
}

function peopleOf(i: LoadContextInput): LoadPerson[] {
  return (i.cast || []).filter((c) => !!c.profilePath && !!c.name).slice(0, 4)
    .map((c) => ({ name: c.name, role: c.character || '', img: i.imgOf(c.profilePath as string) }));
}

export function loadContextOf(i: LoadContextInput): LoadContext | null {
  const people = peopleOf(i);
  let label = '';
  let text = '';
  if (i.type === 'tv') {
    const ep = i.episode ?? 0;
    const prev = ep > 1 ? (i.episodes || []).find((e) => e.episode === ep - 1) : undefined;
    const cur = (i.episodes || []).find((e) => e.episode === ep);
    if (prev && prev.overview) { label = i.labels.previously(ep - 1); text = prev.overview; }
    else if (cur && cur.overview && !i.hideSpoilers) { label = i.labels.episode; text = cur.overview; }
  } else if (i.overview) { label = i.labels.film; text = i.overview; }
  text = clipText(text);
  if (!text && !people.length) return null;
  return { label: text ? label : '', text, people };
}
