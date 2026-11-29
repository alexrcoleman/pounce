import { getAISpeedMultiplier, MAX_AI_LEVEL } from "../AIDifficulty";
import { enumerateActionRankingCandidates } from "../ActionRankingPolicy";
import { isGameOver, type BoardState, type CursorState } from "../GameUtils";
import type { Move, MoveResult } from "../MoveHandler";
import { createPouncePublicBoard } from "../PouncePublicAfterstate";
import { getAIPlayerResolvedMode, type RoomState } from "../RoomState";
import { createPounceChampionReviewer, getPounceChampionScorer } from "./champion";
import { supportsPounceChampion } from "./format";
import type { PounceRoomReviewer } from "./types";

const trainingSpeed = getAISpeedMultiplier(MAX_AI_LEVEL);
const rounds = new WeakMap<RoomState, PounceChampionRound>();

export type PounceChampionRound = {
  board: BoardState;
  seats: BoardState["players"];
  reviewer: PounceRoomReviewer;
  memory: number[][];
  needsCursorSnapshot: boolean;
  attempts: number;
  startedAt: number;
  clockScale: number;
};

export function preparePounceChampionRound(room: RoomState, now: number, enabled: boolean) {
  const { board, settings } = room;
  if (!enabled || settings.simulationMode || settings.aiMode === "fixed" || !board.isActive ||
      !board.isDealt || board.roundStartsAt != null || isGameOver(board) || !supportsPounceChampion(board) ||
      !board.players.some((player, seat) => !player.isSpectating && player.socketId == null &&
        getAIPlayerResolvedMode(board, seat, settings.aiMode) === "trained")) {
    rounds.delete(room);
    return;
  }

  const clockScale = room.aiSpeed * room.timescale / trainingSpeed;
  let round = rounds.get(room);
  if (!round || round.board !== board || round.clockScale !== clockScale ||
      round.seats.some((player, index) => player !== board.players[index])) {
    round = {
      board, seats: board.players.slice(), reviewer: createPounceChampionReviewer(),
      memory: [], needsCursorSnapshot: true, attempts: 0, startedAt: now, clockScale,
    };
    rounds.set(room, round);
  }
  round.reviewer.reviewClock?.(getPolicyTime(round, now));
  return round;
}

export function observePounceChampionHand(
  round: PounceChampionRound, room: RoomState, hands: readonly CursorState[], seat: number, visibleAt: number
): void {
  if (!room.board.players[seat] || room.board.players[seat].isSpectating) return;
  round.reviewer.reviewCursorUpdates?.({
    time: getPolicyTime(round, visibleAt),
    board: createPouncePublicBoard(room.aiBoard),
    hands: getActiveHands(round.board, hands),
    changedSeats: [seat],
  });
}

export function rotatePounceChampionDeck(room: RoomState) {
  rounds.get(room)?.reviewer.reviewDeckRotation?.();
}

export function resetPounceChampionRound(room: RoomState) {
  rounds.delete(room);
}

export function observePounceChampionMove(
  round: PounceChampionRound, seat: number, move: Move, result: MoveResult | null, reviewedSeat: boolean
) {
  const moveCount = round.attempts++;
  if (reviewedSeat) round.reviewer.reviewMove?.({ board: round.board, playerIndex: seat, move, result, moveCount });
}

export function getPounceChampionMove(
  round: PounceChampionRound, visibleBoard: BoardState, playerIndex: number,
  roomHands: readonly CursorState[], focusedPiles?: ReadonlySet<number>
): Move | undefined {
  const { reviewer } = round;
  const hands = getActiveHands(round.board, roomHands);
  const board = reviewer.projectObservedBoard?.(visibleBoard, playerIndex, hands, focusedPiles) ?? visibleBoard;
  const candidates = enumerateActionRankingCandidates(board, playerIndex, {
    includeWait: true, includePremove: true, includeFlipDeck: true, ...reviewer.actionOptions, hands,
  });
  if (candidates.length === 0) return;
  const policy = getPounceChampionScorer();
  const memoryState = round.memory[playerIndex] ?? policy.createInitialMemoryState();
  const scores = candidates.map(({ features }) => policy.scoreFeatures(features, memoryState));
  const ranked = reviewer.reviewDecision({ board, playerIndex, candidates, scores, memoryState, hands }) ?? scores;
  const selected = ranked.reduce((best, score, index) => score > ranked[best] ? index : best, 0);
  const choice = candidates[selected];
  round.memory[playerIndex] = policy.advanceMemoryState(memoryState, choice.features);
  return choice.move;
}

function getActiveHands(board: BoardState, hands: readonly CursorState[]): readonly CursorState[] {
  if (hands.length <= board.players.length && board.players.every(({ isSpectating }) => !isSpectating)) return hands;
  return hands.map((hand, seat) => {
    const player = board.players[seat];
    return !player || player.isSpectating ? {} : hand;
  });
}

// Existing tactical windows use level-10 motor time. Scale the policy clock while
// the room keeps its own configured movement and visibility delays.
function getPolicyTime(round: PounceChampionRound, now: number) {
  return round.clockScale === 1 ? now : round.startedAt + (now - round.startedAt) * round.clockScale;
}
