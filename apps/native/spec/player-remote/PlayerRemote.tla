---------------------------- MODULE PlayerRemote ----------------------------
(***************************************************************************)
(* Télécommande du lecteur « comme Netflix » (règle du propriétaire), sur TV *)
(* et téléphone : ui/src/commonMain/.../screens/player/PlayerRemote.kt      *)
(* (fonctions pures key et back) et la façon dont PlayerScreen.kt applique  *)
(* leurs actions (afficher, masquer, focus, panneau).                       *)
(*  - commandes masquées : OK met en pause (ou relance) et les affiche ;    *)
(*    une flèche les affiche seulement ;                                    *)
(*  - commandes affichées : les flèches passent d'un bouton à l'autre et OK *)
(*    active le bouton ; ±10 s seulement sur la barre de progression ;      *)
(*  - Retour referme le panneau, puis masque les commandes, puis quitte.    *)
(* Test de conformité du code Kotlin (mêmes ensembles, mêmes transitions,   *)
(* même nombre d'états atteignables) : PlayerRemoteSpecTest (@spec).        *)
(***************************************************************************)
\* Reachable: 53

Focus == {"None", "Seek", "Control"}
Keys == {"Ok", "Up", "Down", "Left", "Right"}
BackSteps == {"Panel", "Hide", "Leave"}
Effects == {"Start", "Reveal", "TogglePlay", "Seek", "Move", "Button", "PanelKey", "OpenPanel", "Idle", "Ready"} \cup BackSteps

VARIABLES
    shown,      \* commandes affichées
    focus,      \* sélection : nulle part, barre de progression, un bouton
    panel,      \* panneau ouvert (pistes, sources, vitesse…)
    paused,     \* lecture en pause
    ready,      \* lecture démarrée (sinon recherche, chargement ou erreur : « pending »)
    left,       \* lecteur quitté
    effect,     \* effet de la dernière action
    prevShown,  \* commandes affichées avant la dernière action
    prevFocus   \* sélection avant la dernière action

vars == <<shown, focus, panel, paused, ready, left, effect, prevShown, prevFocus>>

TypeOK ==
    /\ shown \in BOOLEAN /\ panel \in BOOLEAN /\ paused \in BOOLEAN /\ ready \in BOOLEAN /\ left \in BOOLEAN
    /\ focus \in Focus /\ prevFocus \in Focus /\ prevShown \in BOOLEAN /\ effect \in Effects

Init ==
    /\ shown = TRUE /\ focus = "None" /\ panel = FALSE /\ paused = TRUE /\ ready = FALSE /\ left = FALSE
    /\ effect = "Start" /\ prevShown = TRUE /\ prevFocus = "None"

Remember == prevShown' = shown /\ prevFocus' = focus

\* PlayerRemote.key (panneau fermé) ; "Button" : la touche suit le chemin habituel (le bouton sélectionné reçoit OK).
KeyAction(k) ==
    IF ~ready /\ focus = "None" THEN "Reveal"
    ELSE LET free == ~shown \/ focus # "Control" IN
        IF k = "Ok" THEN (IF free THEN "TogglePlay" ELSE "Button")
        ELSE IF ~free THEN "Move"
        ELSE IF focus # "Seek" \/ ~shown THEN "Reveal"
        ELSE IF k \in {"Left", "Right"} THEN "Seek"
        ELSE "Move"

\* PlayerScreen : effet de l'action d'une touche.
Press(k) ==
    /\ ~left /\ ~panel
    /\ Remember
    /\ LET a == KeyAction(k) IN
        /\ effect' = a
        /\ CASE a = "Reveal" ->
                    shown' = TRUE /\ focus' = "Control" /\ UNCHANGED <<panel, paused, ready, left>>
             [] a = "TogglePlay" ->
                    /\ shown' = TRUE
                    /\ focus' = IF focus = "None" THEN "Control" ELSE focus
                    /\ paused' = IF ready THEN ~paused ELSE paused
                    /\ UNCHANGED <<panel, ready, left>>
             [] a = "Move" ->
                    /\ focus' \in (IF focus = "Seek" /\ k = "Down" THEN {"Control"} ELSE {"Seek", "Control"})
                    /\ UNCHANGED <<shown, panel, paused, ready, left>>
             [] OTHER ->
                    UNCHANGED <<shown, focus, panel, paused, ready, left>>

\* Panneau ouvert : les touches restent dans le panneau.
PanelKey ==
    /\ ~left /\ panel
    /\ Remember /\ effect' = "PanelKey"
    /\ UNCHANGED <<shown, focus, panel, paused, ready, left>>

\* Un bouton des commandes ouvre un panneau (lecture démarrée seulement).
OpenPanel ==
    /\ ~left /\ ~panel /\ shown /\ ready /\ focus = "Control"
    /\ Remember /\ effect' = "OpenPanel"
    /\ panel' = TRUE
    /\ UNCHANGED <<shown, focus, paused, ready, left>>

\* PlayerRemote.back : panneau ouvert → le fermer ; commandes affichées en lecture → les masquer ; sinon quitter.
BackStep == IF panel THEN "Panel" ELSE IF shown /\ ready THEN "Hide" ELSE "Leave"

Back ==
    /\ ~left
    /\ Remember /\ effect' = BackStep
    /\ CASE BackStep = "Panel" -> panel' = FALSE /\ focus' = "Control" /\ UNCHANGED <<shown, paused, ready, left>>
         [] BackStep = "Hide" -> shown' = FALSE /\ focus' = "None" /\ UNCHANGED <<panel, paused, ready, left>>
         [] OTHER -> left' = TRUE /\ UNCHANGED <<shown, focus, panel, paused, ready>>

\* Inactivité (IDLE_MS) pendant la lecture, sans panneau : les commandes se masquent.
Idle ==
    /\ ~left /\ shown /\ ~panel /\ ready
    /\ Remember /\ effect' = "Idle"
    /\ shown' = FALSE /\ focus' = "None"
    /\ UNCHANGED <<panel, paused, ready, left>>

\* Première image : la lecture démarre.
Ready ==
    /\ ~left /\ ~ready
    /\ Remember /\ effect' = "Ready"
    /\ ready' = TRUE /\ paused' = FALSE
    /\ UNCHANGED <<shown, focus, panel, left>>

Next == (\E k \in Keys : Press(k)) \/ PanelKey \/ OpenPanel \/ Back \/ Idle \/ Ready

Spec == Init /\ [][Next]_vars

(* Invariants : les règles « comme Netflix ». *)
PanelImpliesShown == panel => shown
HiddenWithoutFocus == ~shown => focus = "None"
PanelHoldsFocus == panel => focus = "Control"
SeekOnlyOnVisibleBar == effect = "Seek" => prevShown /\ prevFocus = "Seek"
HiddenArrowOnlyReveals == effect \in {"Seek", "Move", "Button"} => prevShown
OkOnButtonGoesToButton == effect = "Button" => prevFocus = "Control"
LeaveOnlyWhenNothingToClose == effect = "Leave" => ~panel /\ (~prevShown \/ ~ready)
PauseOnlyWhilePlaying == ~ready => paused
=============================================================================
