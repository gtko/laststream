/*
 * Catalogue des scènes cultes (LAST-1728). Une scène = un film (identifiant IMDb et année, vérifiés à la résolution TMDB),
 * la réplique dans la langue originale du film (`q`, cherchée dans ses sous-titres pour trouver le moment exact) et sa
 * traduction affichée. Rien n'est payant : la réplique est retrouvée par /lt/quote (sous-titres OpenSubtitles), la scène
 * est lue depuis les sources de l'utilisateur. Films seulement : /lt/quote ne place pas encore une réplique dans un épisode.
 */

export type SceneMood = 'rire' | 'frissons' | 'epique' | 'emotion' | 'action';

export interface SceneDef {
  /** Identifiant stable (mémoire des scènes vues). */
  id: string;
  imdb: string;
  /** Année de sortie attendue : une résolution TMDB qui ne tombe pas sur cette année (±1) écarte la scène. */
  year: number;
  /** Réplique dans la langue originale du film. */
  q: string;
  /** Traduction française (absente : le film est français, `q` s'affiche). */
  fr?: string;
  /** Traduction anglaise (absente : le film est anglophone, `q` s'affiche). */
  en?: string;
  moods: readonly SceneMood[];
  /** Scène de fin ou révélation : floutée tant que le film n'a pas été vu, jamais dans les 10 du jour. */
  spoiler?: boolean;
  /** Secondes montrées avant la réplique (défaut 25) et après (défaut 35). */
  before?: number;
  after?: number;
}

export const SCENES: readonly SceneDef[] = [
  { id: 'jaws-boat', imdb: 'tt0073195', year: 1975, q: 'You\'re gonna need a bigger boat.', fr: 'Il va nous falloir un plus gros bateau.', moods: ['frissons'] },
  { id: 'empire-father', imdb: 'tt0080684', year: 1980, q: 'No, I am your father.', fr: 'Non, je suis ton père.', moods: ['epique'], spoiler: true },
  { id: 'lotr-pass', imdb: 'tt0120737', year: 2001, q: 'You shall not pass!', fr: 'Vous ne passerez pas !', moods: ['epique', 'action'] },
  { id: 'gump-chocolates', imdb: 'tt0109830', year: 1994, q: 'My mama always said life was like a box of chocolates.', fr: 'Maman disait toujours : la vie, c’est comme une boîte de chocolats.', moods: ['emotion'], before: 15 },
  { id: 't2-hasta', imdb: 'tt0103064', year: 1991, q: 'Hasta la vista, baby.', fr: 'Hasta la vista, baby.', moods: ['action'], spoiler: true },
  { id: 'apollo-houston', imdb: 'tt0112384', year: 1995, q: 'Houston, we have a problem.', fr: 'Houston, on a un problème.', moods: ['frissons', 'epique'] },
  { id: 'godfather-offer', imdb: 'tt0068646', year: 1972, q: 'I\'m gonna make him an offer he can\'t refuse.', fr: 'Je vais lui faire une offre qu’il ne pourra pas refuser.', moods: ['frissons'] },
  { id: 'casablanca-kid', imdb: 'tt0034583', year: 1942, q: 'Here\'s looking at you, kid.', fr: 'À ta santé, mon petit.', moods: ['emotion'], spoiler: true },
  { id: 'taxi-talkin', imdb: 'tt0075314', year: 1976, q: 'You talkin\' to me?', fr: 'C’est à moi que tu parles ?', moods: ['frissons'] },
  { id: 'shining-johnny', imdb: 'tt0081505', year: 1980, q: 'Here\'s Johnny!', fr: 'Coucou, c’est Johnny !', moods: ['frissons'], after: 20 },
  { id: 'darkknight-serious', imdb: 'tt0468569', year: 2008, q: 'Why so serious?', fr: 'Pourquoi tant de sérieux ?', moods: ['frissons', 'action'] },
  { id: 'matrix-spoon', imdb: 'tt0133093', year: 1999, q: 'There is no spoon.', fr: 'La cuillère n’existe pas.', moods: ['epique'] },
  { id: 'titanic-king', imdb: 'tt0120338', year: 1997, q: 'I\'m the king of the world!', fr: 'Je suis le roi du monde !', moods: ['emotion', 'epique'] },
  { id: 'terminator-back', imdb: 'tt0088247', year: 1984, q: 'I\'ll be back.', fr: 'Je reviendrai.', moods: ['action'] },
  { id: 'topgun-speed', imdb: 'tt0092099', year: 1986, q: 'I feel the need, the need for speed!', fr: 'J’ai besoin, besoin de vitesse !', moods: ['action'] },
  { id: 'bttf-roads', imdb: 'tt0088763', year: 1985, q: 'Roads? Where we\'re going, we don\'t need roads.', fr: 'Des routes ? Là où on va, on n’a pas besoin de routes.', moods: ['epique'], spoiler: true },
  { id: 'toystory-infinity', imdb: 'tt0114709', year: 1995, q: 'To infinity and beyond!', fr: 'Vers l’infini et au-delà !', moods: ['rire', 'epique'] },
  { id: 'lionking-hakuna', imdb: 'tt0110357', year: 1994, q: 'Hakuna matata! What a wonderful phrase!', fr: 'Hakuna matata, mais quelle phrase magnifique !', moods: ['rire', 'emotion'] },
  { id: 'et-home', imdb: 'tt0083866', year: 1982, q: 'E.T. phone home.', fr: 'E.T. téléphone maison.', moods: ['emotion'] },
  { id: 'shawshank-living', imdb: 'tt0111161', year: 1994, q: 'Get busy living, or get busy dying.', fr: 'Soit on s’occupe de vivre, soit on s’occupe de mourir.', moods: ['emotion'] },
  { id: 'pulp-what', imdb: 'tt0110912', year: 1994, q: 'Say what again!', fr: 'Redis “quoi” encore une fois !', moods: ['frissons', 'rire'] },
  { id: 'gladiator-entertained', imdb: 'tt0172495', year: 2000, q: 'Are you not entertained?', fr: 'N’êtes-vous pas divertis ?', moods: ['epique', 'action'] },
  { id: 'lambs-chianti', imdb: 'tt0102926', year: 1991, q: 'I ate his liver with some fava beans and a nice Chianti.', fr: 'J’ai mangé son foie avec des fèves au beurre et un excellent chianti.', moods: ['frissons'] },
  { id: 'jurassic-life', imdb: 'tt0107290', year: 1993, q: 'Life, uh, finds a way.', fr: 'La vie trouve toujours un chemin.', moods: ['frissons', 'epique'] },
  { id: 'scarface-friend', imdb: 'tt0086250', year: 1983, q: 'Say hello to my little friend!', fr: 'Dis bonjour à mon petit copain !', moods: ['action'], spoiler: true },
  { id: 'fightclub-rule', imdb: 'tt0137523', year: 1999, q: 'The first rule of Fight Club is: you do not talk about Fight Club.', fr: 'Première règle du Fight Club : il est interdit de parler du Fight Club.', moods: ['frissons'] },
  { id: 'starwars-force', imdb: 'tt0076759', year: 1977, q: 'May the Force be with you.', fr: 'Que la Force soit avec toi.', moods: ['epique'] },
  { id: 'oz-kansas', imdb: 'tt0032138', year: 1939, q: 'Toto, I\'ve a feeling we\'re not in Kansas anymore.', fr: 'Toto, j’ai l’impression que nous ne sommes plus au Kansas.', moods: ['emotion'] },
  { id: 'inception-deeper', imdb: 'tt1375666', year: 2010, q: 'We need to go deeper.', fr: 'Il faut aller plus profond.', moods: ['epique'] },
  { id: 'bride-inigo', imdb: 'tt0093779', year: 1987, q: 'Hello. My name is Inigo Montoya. You killed my father. Prepare to die.', fr: 'Bonjour. Je m’appelle Inigo Montoya. Tu as tué mon père. Prépare-toi à mourir.', moods: ['action', 'rire'], spoiler: true },
  { id: 'fewgoodmen-truth', imdb: 'tt0104257', year: 1992, q: 'You can\'t handle the truth!', fr: 'La vérité ? Vous ne supportez pas la vérité !', moods: ['frissons'] },
  { id: 'maguire-money', imdb: 'tt0116695', year: 1996, q: 'Show me the money!', fr: 'Montre-moi le fric !', moods: ['rire'] },
  { id: 'sixthsense-dead', imdb: 'tt0167404', year: 1999, q: 'I see dead people.', fr: 'Je vois des gens qui sont morts.', moods: ['frissons'] },
  { id: 'dirtydancing-corner', imdb: 'tt0092890', year: 1987, q: 'Nobody puts Baby in a corner.', fr: 'On ne laisse pas Bébé dans un coin.', moods: ['emotion'], spoiler: true },
  { id: 'diner-leblanc', imdb: 'tt0119038', year: 1998, q: 'Il s’appelle Juste Leblanc.', en: 'His name is Just Leblanc.', moods: ['rire'] },
  { id: 'oss-blanquette', imdb: 'tt0464913', year: 2006, q: 'Comment est votre blanquette ?', en: 'How is your blanquette?', moods: ['rire'] },
  { id: 'haine-chute', imdb: 'tt0113247', year: 1995, q: 'Jusqu’ici tout va bien.', en: 'So far so good.', moods: ['frissons', 'emotion'] },
  { id: 'tontons-cons', imdb: 'tt0057612', year: 1963, q: 'Les cons, ça ose tout. C’est même à ça qu’on les reconnaît.', en: 'Idiots will dare anything. That’s how you recognise them.', moods: ['rire'] },
  { id: 'vadrouille-helice', imdb: 'tt0060474', year: 1966, q: 'Il n’y a pas d’hélice, hélas. C’est là qu’est l’os.', en: 'There’s no propeller, alas. That’s where the snag is.', moods: ['rire'] },
];
