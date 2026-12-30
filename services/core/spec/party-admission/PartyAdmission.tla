---------------------------- MODULE PartyAdmission ----------------------------
EXTENDS FiniteSets, Naturals

CONSTANTS Accounts,
          Guests,
          MaxParticipants,
          MaxGuests

ASSUME Accounts \cap Guests = {}
ASSUME MaxParticipants \in Nat /\ MaxGuests \in Nat

VARIABLES members,
          reserved,
          tokens

vars == <<members, reserved, tokens>>

GuestsIn(S) == S \cap Guests
Pending(g) == reserved \ {g}

TypeOK ==
  /\ members \subseteq Accounts \cup Guests
  /\ reserved \subseteq Guests
  /\ tokens \subseteq Guests

Init ==
  /\ members = {}
  /\ reserved = {}
  /\ tokens = {}

JoinAccount(a) ==
  /\ a \notin members => Cardinality(members) < MaxParticipants
  /\ members' = members \cup {a}
  /\ UNCHANGED <<reserved, tokens>>

Reserve(g) ==
  /\ g \notin members
  /\ Cardinality(members) + Cardinality(reserved) < MaxParticipants
  /\ Cardinality(GuestsIn(members)) + Cardinality(reserved) < MaxGuests
  /\ reserved' = reserved \cup {g}
  /\ tokens' = tokens \cup {g}
  /\ UNCHANGED members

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

Expire(g) ==
  /\ g \in reserved
  /\ reserved' = reserved \ {g}
  /\ UNCHANGED <<members, tokens>>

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

NeverOverfull == Cardinality(members) <= MaxParticipants

GuestLimit == Cardinality(GuestsIn(members)) <= MaxGuests

ReservationConsistent == reserved \cap members = {} /\ reserved \subseteq tokens

ReservationsBounded == Cardinality(reserved) <= MaxGuests
=============================================================================
