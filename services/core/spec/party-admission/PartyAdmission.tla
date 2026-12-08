---------------------------- MODULE PartyAdmission ----------------------------
(***************************************************************************)
(* Admission dans un salon de watch-party                                  *)
(* (services/core/src/party/room-core.ts).                                 *)
(*                                                                         *)
(* Règles modélisées : comptes (canJoin), invités sans compte qui          *)
(* réservent une place par le lien partagé (enterGuest) puis se            *)
(* connectent (canJoinGuest + join), départs (leave), expiration des       *)
(* réservations (pruneReservations / pendingKeys, RESERVATION_MS) et des   *)
(* jetons de séance.                                                       *)
(*                                                                         *)
(* TLC explore TOUS les états atteignables pour les constantes de          *)
(* PartyAdmission.cfg et prouve les invariants en bas de fichier sur ce    *)
(* modèle fini. La conformité du code TypeScript au modèle est vérifiée    *)
(* par tests/party-admission.spec.props.test.ts (mêmes actions, mêmes      *)
(* invariants, séquences aléatoires fast-check).                           *)
(***************************************************************************)
EXTENDS FiniteSets, Naturals

CONSTANTS Accounts,        \* comptes (dont l'hôte)
          Guests,          \* invités sans compte possibles
          MaxParticipants, \* data.meta.maxParticipants
          MaxGuests        \* MAX_GUESTS

ASSUME Accounts \cap Guests = {}
ASSUME MaxParticipants \in Nat /\ MaxGuests \in Nat

VARIABLES members,   \* clés connectées (comptes et invités)
          reserved,  \* réservations d'invités en cours (non expirées, pas encore connectés)
          tokens     \* invités munis d'un jeton de séance encore valide

vars == <<members, reserved, tokens>>

GuestsIn(S) == S \cap Guests
Pending(g) == reserved \ {g}   \* pendingKeys() sans la sienne

TypeOK ==
  /\ members \subseteq Accounts \cup Guests
  /\ reserved \subseteq Guests
  /\ tokens \subseteq Guests

Init ==
  /\ members = {}
  /\ reserved = {}
  /\ tokens = {}

\* canJoin(key) : reconnexion toujours admise ; sinon refus si le salon est plein
\* (les réservations d'invités ne comptent pas pour un compte).
JoinAccount(a) ==
  /\ a \notin members => Cardinality(members) < MaxParticipants
  /\ members' = members \cup {a}
  /\ UNCHANGED <<reserved, tokens>>

\* enterGuest : refus si membres + réservations >= plafond, ou invités + réservations >= MAX_GUESTS.
Reserve(g) ==
  /\ g \notin members
  /\ Cardinality(members) + Cardinality(reserved) < MaxParticipants
  /\ Cardinality(GuestsIn(members)) + Cardinality(reserved) < MaxGuests
  /\ reserved' = reserved \cup {g}
  /\ tokens' = tokens \cup {g}
  /\ UNCHANGED members

\* canJoinGuest puis join : reconnexion admise ; sinon les réservations des autres
\* comptent dans les deux plafonds.
ConnectGuest(g) ==
  /\ g \in tokens
  /\ g \notin members =>
       /\ Cardinality(GuestsIn(members)) + Cardinality(Pending(g)) < MaxGuests
       /\ Cardinality(members) + Cardinality(Pending(g)) < MaxParticipants
  /\ members' = members \cup {g}
  /\ reserved' = reserved \ {g}
  /\ UNCHANGED tokens

Leave(k) ==
  /\ k \in members
  /\ members' = members \ {k}
  /\ UNCHANGED <<reserved, tokens>>

\* Réservation expirée (RESERVATION_MS) : la place est libérée, le jeton reste valide.
Expire(g) ==
  /\ g \in reserved
  /\ reserved' = reserved \ {g}
  /\ UNCHANGED <<members, tokens>>

\* Jeton de séance expiré.
TokenExpires(g) ==
  /\ g \in tokens
  /\ tokens' = tokens \ {g}
  /\ reserved' = reserved \ {g}
  /\ UNCHANGED members

Next ==
  \/ \E a \in Accounts : JoinAccount(a)
  \/ \E g \in Guests : Reserve(g) \/ ConnectGuest(g) \/ Expire(g) \/ TokenExpires(g)
  \/ \E k \in Accounts \cup Guests : Leave(k)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Invariants prouvés par TLC.                                              *)

\* Le salon ne dépasse jamais son plafond de participants.
NeverOverfull == Cardinality(members) <= MaxParticipants

\* Jamais plus de MAX_GUESTS invités sans compte connectés.
GuestLimit == Cardinality(GuestsIn(members)) <= MaxGuests

\* Une réservation désigne un invité pas encore connecté et muni d'un jeton.
ReservationConsistent == reserved \cap members = {} /\ reserved \subseteq tokens

\* Les réservations ne dépassent jamais le nombre de places d'invités.
ReservationsBounded == Cardinality(reserved) <= MaxGuests
=============================================================================
