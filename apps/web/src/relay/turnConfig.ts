import type { TurnConfig } from './peer';

export let relayTurn: TurnConfig | null = null;

export function setRelayTurn(turn: TurnConfig | null): void {
  relayTurn = turn;
}
