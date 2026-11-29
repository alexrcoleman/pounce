import type { BoardState } from "../GameUtils";

export function supportsPounceChampion(board: Pick<BoardState, "players">): boolean {
  const activePlayers = board.players.filter(({ isSpectating }) => !isSpectating).length;
  return activePlayers === 3 || activePlayers === 4;
}
