------------------------- MODULE PlayerLifecycle -------------------------
(***************************************************************************)
(* Cycle de vie du lecteur natif                                           *)
(* (apps/native/player : contrat PlayerEngine, implémentation bureau       *)
(* MpvPlayerEngine, machine d'états pure PlayerLifecycle.kt).              *)
(*                                                                         *)
(* Phases : Idle, Loading, Playing, Paused, Buffering, Ended, Error,       *)
(* Released. Événements : load, FileLoaded (mpv FILE_LOADED), pause,       *)
(* resume, seek, BufferStall / BufferOk (paused-for-cache, seeking),       *)
(* Eof / Fail (END_FILE), stop, release. La source chargée est une des     *)
(* constantes Sources (au plus une à la fois).                             *)
(*                                                                         *)
(* TLC explore TOUS les états atteignables pour PlayerLifecycle.cfg. La    *)
(* conformité du code Kotlin est vérifiée par PlayerLifecycleSpecTest      *)
(* (apps/native/player/src/commonTest), qui recopie la même table de       *)
(* transitions : toute modification ici doit être reportée là-bas.         *)
(***************************************************************************)
EXTENDS FiniteSets

CONSTANTS Sources   \* sources (URL) chargeables

VARIABLES phase,    \* phase du lecteur
          source    \* source chargée, ou NoSource

NoSource == "none"

ASSUME NoSource \notin Sources

vars == <<phase, source>>

Phases == {"Idle", "Loading", "Playing", "Paused", "Buffering", "Ended", "Error", "Released"}
Live == Phases \ {"Released"}

TypeOK ==
  /\ phase \in Phases
  /\ source \in Sources \cup {NoSource}

Init == phase = "Idle" /\ source = NoSource

\* load : remplace toute source (une seule à la fois), depuis tout état vivant.
Load(s) ==
  /\ phase \in Live
  /\ phase' = "Loading"
  /\ source' = s

FileLoaded ==
  /\ phase = "Loading"
  /\ phase' = "Playing"
  /\ UNCHANGED source

Pause ==
  /\ phase \in {"Playing", "Buffering"}
  /\ phase' = "Paused"
  /\ UNCHANGED source

Resume ==
  /\ phase = "Paused"
  /\ phase' = "Playing"
  /\ UNCHANGED source

\* seek : en lecture ou tampon, la recherche met en attente du tampon ; en pause, la pause est conservée.
Seek ==
  /\ phase \in {"Playing", "Paused", "Buffering"}
  /\ phase' = IF phase = "Paused" THEN "Paused" ELSE "Buffering"
  /\ UNCHANGED source

BufferStall ==
  /\ phase = "Playing"
  /\ phase' = "Buffering"
  /\ UNCHANGED source

BufferOk ==
  /\ phase = "Buffering"
  /\ phase' = "Playing"
  /\ UNCHANGED source

Eof ==
  /\ phase \in {"Playing", "Paused", "Buffering"}
  /\ phase' = "Ended"
  /\ UNCHANGED source

\* Échec : au chargement ou en cours de lecture ; la source reste celle qui a échoué.
Fail ==
  /\ phase \in {"Loading", "Playing", "Paused", "Buffering"}
  /\ phase' = "Error"
  /\ UNCHANGED source

Stop ==
  /\ phase \in Live
  /\ phase' = "Idle"
  /\ source' = NoSource

Release ==
  /\ phase \in Live
  /\ phase' = "Released"
  /\ source' = NoSource

Next ==
  \/ \E s \in Sources : Load(s)
  \/ FileLoaded \/ Pause \/ Resume \/ Seek \/ BufferStall \/ BufferOk \/ Eof \/ Fail \/ Stop \/ Release

\* Un chargement finit toujours : mpv répond FILE_LOADED ou END_FILE (vivacité, voir LoadingResolves).
Resolve == FileLoaded \/ Fail

Spec == Init /\ [][Next]_vars /\ WF_vars(Resolve)

-----------------------------------------------------------------------------
(* Invariants prouvés par TLC.                                              *)

\* Une source n'est chargée que si le lecteur est vivant et non vide (Idle) : une seule source à la fois.
SingleSource ==
  /\ (phase \in {"Idle", "Released"}) <=> (source = NoSource)

\* Lecture, pause et tampon supposent une source chargée.
PlayingNeedsSource == phase \in {"Loading", "Playing", "Paused", "Buffering", "Ended", "Error"} => source \in Sources

\* Un lecteur libéré n'a plus de source.
ReleasedIsEmpty == phase = "Released" => source = NoSource

-----------------------------------------------------------------------------
(* Propriétés d'action et de vivacité (clauses PROPERTY).                   *)

\* Aucune action après release.
NoActionAfterRelease == [][phase = "Released" => UNCHANGED vars]_vars

\* Après une erreur, seul un nouveau load (ou stop / release) sort de l'état Error.
ErrorOnlyLeavesViaLoad == [][phase = "Error" => phase' \in {"Error", "Loading", "Idle", "Released"}]_vars

\* Un lecteur qui n'a pas chargé ne joue pas : Playing n'est atteint que depuis Loading, Paused ou Buffering.
PlayingReachedLegally == [][phase' = "Playing" /\ phase # "Playing" => phase \in {"Loading", "Paused", "Buffering"}]_vars

\* Vivacité : tout chargement aboutit (lecture ou erreur) sauf stop / release / nouveau load.
LoadingResolves == (phase = "Loading") ~> (phase # "Loading")
=============================================================================
