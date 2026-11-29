import type { ActionRankingCandidate, ActionRankingOptions } from "../ActionRankingPolicy";
import type { BoardState, CursorState } from "../GameUtils";
import type { Move, MoveResult } from "../MoveHandler";

export type ActionRankingDecisionReviewer = (decision: {
  board: BoardState;
  playerIndex: number;
  candidates: readonly ActionRankingCandidate[];
  scores: readonly number[];
  memoryState: readonly number[];
  hands: readonly CursorState[];
}) => readonly number[] | void;

export type ActionRankingMoveReviewer = (event: {
  board: BoardState;
  playerIndex: number;
  move: Move;
  result: MoveResult | null;
  moveCount: number;
}) => void;

export type PounceRoomReviewer = {
  reviewDecision: ActionRankingDecisionReviewer;
  reviewMove?: ActionRankingMoveReviewer;
  reviewDeckRotation?: () => void;
  reviewClock?: (now: number) => void;
  actionOptions?: ActionRankingOptions;
};
