import type { CursorState } from "./GameUtils";
import type { RoomState } from "./RoomState";

export const AI_CURSOR_REACTION_DELAY_MS = 125;

type CursorUpdate = { seat: number; hand: CursorState; visibleAt: number };
type CursorVisibility = {
  rawHands: RoomState["hands"];
  hands: CursorState[];
  pending: CursorUpdate[];
};

const visibility = new WeakMap<RoomState, CursorVisibility>();

function getVisibility(room: RoomState): CursorVisibility {
  const current = visibility.get(room);
  if (current?.rawHands === room.hands) return current;

  const next = {
    rawHands: room.hands,
    hands: room.board.players.map(() => ({})),
    pending: [],
  };
  visibility.set(room, next);
  return next;
}

export function queueAICursorUpdate(room: RoomState, seat: number, now: number): void {
  const { board } = room;
  if (room.settings.simulationMode || !board.isActive || board.isPaused ||
      board.roundStartsAt != null || !board.players[seat]) return;

  getVisibility(room).pending.push({
    seat,
    // The live cursor is mutated in place. Its location and card values are replaced.
    hand: { ...room.hands[seat] },
    visibleAt: now + AI_CURSOR_REACTION_DELAY_MS,
  });
}

export function getAICursorHands(
  room: RoomState,
  now: number,
  observe?: (hands: readonly CursorState[], seat: number, visibleAt: number) => void,
  replayObserved = false
): readonly CursorState[] {
  if (room.settings.simulationMode) return room.hands;

  const { hands, pending } = getVisibility(room);
  if (replayObserved && observe) {
    const replayAt = Math.min(now, pending[0]?.visibleAt ?? now);
    hands.forEach((hand, seat) => {
      if (hand.item || hand.location) observe(hands, seat, replayAt);
    });
  }
  let consumed = 0;
  for (const update of pending) {
    if (update.visibleAt > now) break;
    hands[update.seat] = update.hand;
    observe?.(hands, update.seat, update.visibleAt);
    consumed++;
  }
  if (consumed > 0) pending.splice(0, consumed);
  return hands;
}

export function resetAICursorVisibility(room: RoomState): void {
  visibility.delete(room);
}

export function cloneAICursorVisibility(source: RoomState, fork: RoomState): void {
  const current = visibility.get(source);
  if (current?.rawHands !== source.hands) return;
  visibility.set(fork, { rawHands: fork.hands, hands: current.hands.slice(), pending: current.pending.slice() });
}
