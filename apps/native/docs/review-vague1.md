Review 4 axes vague 1 (fab4e943..1471b8ec, worktree ls-P0, branche wip/par-W1-0) : À CORRIGER
Bloquants :
1. RealWatchedRepository.kt:321 : setWatched(Series, episode=null) → 400 (watchedWriteSchema exige episodes min 1). Ne jamais écrire au niveau titre pour une série ; ajouter setEpisodesWatched(type,id,refs,watched) en un PUT (≤ 2000 épisodes). Test : série vue = 1 PUT avec tous les épisodes.
2. DetailUserState.kt:85 : un PUT par épisode, rollback incohérent → utiliser le lot (1 appel par saison/série).
3. seriesAll faux (DetailUserState.kt:60,137 ; RealWatchedRepository.kt:315) : calculer « tous les épisodes diffusés vus » comme seasonAll.
4. LibraryScreen.kt:101 : scope.launch sans try/catch → crash Android ; try/catch (relancer CancellationException) + toast + reload++ en finally.
5. PlayerScreen.kt:149/352/428 : skipFocused reste true quand le bouton disparaît → OK bloqué ; LaunchedEffect(skipOffer){ if null { skipFocused=false; refocus racine } } + test.
Non bloquants : LibraryScreen data non indexé par onglet + runCatching avale l'annulation ; double appui DetailUserState ; RealFollowRepository.kt:89 title.trim().ifBlank{tmdbId}.take(200) ; RealSkipRepository.kt:240 valider ^tt\d+$ ; onglet Vus : n'enrichir que la nouvelle tranche, appel léger/cache ; loadSkips : external_ids au lieu de detail.
Vague 2 lot 0 : worktree ls-Q0 (wip/par-W2-0), agent en cours au moment de l'arrêt.

## Suite donnée (commit b76e5abe)
- 1, 2, 4, 5 corrigés : setEpisodesWatched (1 PUT par tranche de 2000), lot par saison/série, garde busy, rollback cohérent ; LibraryScreen try/catch + toast + Réessayer, données par onglet, « Afficher plus » incrémental ; focus lecteur rendu à la racine quand « Passer » disparaît (test TV).
- 3 partiel : seriesAll vrai après un marquage « série » réussi, faux dès qu'un épisode est démarqué ; pas recalculé à l'ouverture (il faudrait les épisodes de toutes les saisons).
- Non bloquants faits : titre follow trim/200, imdbId ^tt\d+$, annulation relancée. Restant : loadSkips appelle catalog.detail (pas d'appel external_ids léger exposé).
- Vérifs : Gradle core/ui/player desktopTest + koverXmlReport + androidApp:compileDebugKotlin verts ; gardes arch verts ; cliquet OK ; couverture des lignes modifiées 98,1 %.
