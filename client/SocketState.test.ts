import assert from "node:assert/strict";

import type { BoardState, CardState } from "../shared/GameUtils";
import { createRoomState } from "../shared/RoomState";
import { startRoomGame } from "../shared/RoomLogic";
import { executeMove } from "../shared/MoveHandler";
import type { Move } from "../shared/MoveHandler";
import type { RoomAction } from "../shared/SocketTypes";
import deepClone from "../shared/deepClone";
import SocketState from "./SocketState";
import { getOpponentDropResult } from "./cardGeometry";

const cycleMove: Move = { type: "cycle" };

{
  const { board, settings } = createRoomState(2);
  const ace: CardState = { player: 0, suit: "diamonds", value: 1 };
  const two: CardState = { player: 1, suit: "diamonds", value: 2 };
  board.players[0].socketId = "socket";
  board.players[0].pounceDeck = createDeck(1, 7);
  board.players[1].pounceDeck = [{ ...two, value: 3 }, two];
  board.isActive = true;
  board.isDealt = true;
  board.piles[0] = [ace];
  board.piles[1] = [{ ...ace, player: 1 }, { ...two, player: 0 }];
  const state = createConnectedState(board, settings);
  const holding = { location: ace, item: two, items: [two] };
  state.updateHands([{}, { location: two }]);
  assert.deepEqual(state.remoteCursorCards[1], []);
  state.updateHandDelta({ playerIndex: 1, version: 1, hand: holding });
  assert.deepEqual(state.remoteCursorCards[1], [two], "ignore another player's two");
  const result = state.onRoomAction({
    type: "move",
    actionId: "opponent",
    playerIndex: 1,
    move: { type: "c2c", source: { type: "pounce" }, dest: 0 },
    time: 1000,
    revision: 1,
  });
  assert.equal(result, "applied");
  assert.deepEqual(state.hands[1].item, two, "the release is still in flight");
  assert.deepEqual(state.remoteCursorCards[1], [], "the two has landed");
  state.updateHandDelta({ playerIndex: 1, version: 2, hand: { location: ace } });
  assert.deepEqual(state.remoteCursorCards[1], []);
}

// An opponent may release before our optimistic center play resolves.
for (const winner of [0, 1]) {
  const { board, settings } = createRoomState(2);
  const ace: CardState = { player: 0, value: 1, suit: "hearts" };
  const other: CardState = { player: 1, value: 2, suit: "hearts" };
  board.players[0].socketId = "socket";
  board.players.forEach((player, index) => {
    player.flippedDeck = [{ ...other, player: index }];
    player.pounceDeck = [{ ...other, player: index, value: 3 }];
  });
  board.isActive = true;
  board.isDealt = true;
  board.piles[0] = [ace];
  const state = createConnectedState(board, settings);
  const move: Move = { type: "c2c", source: { type: "deck" }, dest: 0 };
  const result = () => getOpponentDropResult(state, other, 0);
  assert.equal(result(), "none", "an empty slot cannot force a return");
  const action = state.createOptimisticMove(move);
  assert.equal(result(), "pending", "wait before returning a possible winner");
  assert.equal(getOpponentDropResult(state, other, null), "none");
  assert.equal(getOpponentDropResult(state, other, 1), "none");
  assert.equal(getOpponentDropResult(state, { ...other, suit: "clubs" }, 0), "none");

  assert.equal(state.onRoomAction({
    type: "move",
    actionId: winner === 0 ? action.actionId : "opponent",
    playerIndex: winner,
    move,
    time: 1000,
    revision: 1,
  }), "applied");
  const expected = winner === 0 ? "lost" : "none";
  assert.equal(result(), expected);

  assert.equal(state.onRoomAction({
    type: "move",
    actionId: "cover",
    playerIndex: winner,
    move: { type: "c2c", source: { type: "pounce" }, dest: 0 },
    time: 1100,
    revision: 2,
  }), "applied");
  assert.equal(result(), expected, "the next rank must not change who won");
}

for (const firstSeat of [0, 1]) {
  const room = createRoomState(2);
  const { board, settings } = room;
  board.players[0].socketId = "socket";
  board.isDealt = true;
  board.players.forEach((player, seat) => {
    player.pounceDeck = [{ player: seat, value: 7, suit: "hearts" }];
  });
  startRoomGame(room, 0, { countdownMs: 0 });
  const state = createConnectedState(board, settings);
  const move: Move = { type: "c2s", source: "pounce", dest: 0 };
  const optimistic = state.createOptimisticMove(move);
  assert.equal(state.board?.pendingPounce?.playerIndex, 0);
  assert.equal(state.serverBoard?.pendingPounce, undefined);

  // A delayed response can either confirm our own finish or reveal that a
  // rival finished first. Both boards must adopt the server's clock and order.
  const finish = (seat: number, time: number, revision: number) => {
    assert.equal(state.onRoomAction({
      type: "move",
      actionId: seat === 0 ? optimistic.actionId : "rival",
      playerIndex: seat,
      move,
      time,
      revision,
    }), "applied");
  };
  finish(firstSeat, 5000, 1);
  const expected = { playerIndex: firstSeat, endsAt: 6000 };
  assert.deepEqual(state.board?.pendingPounce, expected);
  assert.equal(state.isGameOver, false);
  finish(1 - firstSeat, 5999, 2);
  assert.deepEqual(state.board?.pendingPounce, expected);
  assert.deepEqual(state.serverBoard?.pendingPounce, expected);
  assert.deepEqual(state.board?.players.map((player) => player.pounceDeck.length), [0, 0]);
  assert.equal(state.pendingMoves.length, 0);
}

{
  const { board, settings } = createTestRoomBoard();
  const state = createConnectedState(board, settings);
  const action = state.createOptimisticMove(cycleMove);

  assertDeckState(state.board, 3, 3);

  const acceptedBoard = deepClone(board);
  assert.ok(executeMove(acceptedBoard, 0, cycleMove, undefined, 1000));

  state.onUpdate({
    board: acceptedBoard,
    settings,
    stuckPlayerIndices: [],
    time: 1000,
    revision: 1,
    roundAnalysis: null,
  });

  assertDeckState(state.board, 3, 3);

  state.onMoveAck({
    actionId: action.actionId,
    ok: true,
    revision: 1,
  });

  assertDeckState(state.board, 3, 3);

  state.onRoomAction({
    type: "move",
    actionId: action.actionId,
    playerIndex: 0,
    move: cycleMove,
    time: 1000,
    revision: 1,
  });

  assertDeckState(state.board, 3, 3);
}

{
  const { board, settings } = createTestRoomBoard();
  const state = createConnectedState(board, settings);
  const action = state.createOptimisticMove(cycleMove);

  assertDeckState(state.board, 3, 3);

  state.onRoomAction({
    type: "move",
    actionId: action.actionId,
    playerIndex: 0,
    move: cycleMove,
    time: 1000,
    revision: 1,
  } satisfies RoomAction);

  assertDeckState(state.board, 3, 3);
}

{
  const { board, settings } = createTestRoomBoard();
  const state = createConnectedState(board, settings);
  const { aiBoardAttention, ...olderSettings } = settings;
  assert.equal(aiBoardAttention, false);
  assert.equal(state.roomSettings.aiBoardAttention, false);

  const update = { board, stuckPlayerIndices: [], time: 1000 };
  state.onUpdate({ ...update, settings: { ...settings, aiBoardAttention: true }, revision: 1 });
  assert.equal(state.roomSettings.aiBoardAttention, true);

  state.onUpdate({ ...update, settings: olderSettings, revision: 2 });
  assert.equal(state.roomSettings.aiBoardAttention, false);
}

{
  const { board, settings } = createTestRoomBoard();
  const visionSettings = { ...settings, aiMode: "trained" as const, aiBoardAttention: true };
  const rays = [{ playerIndex: 1, kind: "pile" as const, piles: [2], remainingMs: 125 }];
  const state = createConnectedState(board, visionSettings);
  assert.equal(state.canSubscribeToAIScanRays, true);
  state.updateAICenterScans(rays, 1000);
  assert.deepEqual(state.aiCenterScans, [{ ...rays[0], expiresAt: 1125 }]);

  const update = { board: { ...board, isPaused: true }, settings: visionSettings, stuckPlayerIndices: [], time: 1050, revision: 1 };
  state.onUpdate(update);
  assert.deepEqual(state.aiCenterScans, []);
  state.updateAICenterScans(rays, 1050);
  assert.deepEqual(state.aiCenterScans, []);

  state.onUpdate({ ...update, board, revision: 2 });
  state.updateAICenterScans(rays, 1200);
  state.onDisconnect();
  assert.deepEqual(state.aiCenterScans, []);
  state.onConnect("new-socket");
  assert.equal(state.canSubscribeToAIScanRays, false, "wait for the new socket to own the room");
  state.updateAICenterScans(rays, 1250);
  assert.deepEqual(state.aiCenterScans, []);
}

function createConnectedState(
  board: BoardState,
  settings: ReturnType<typeof createRoomState>["settings"]
): SocketState {
  const state = new SocketState();
  state.setPlayerSessionId("session");
  state.onConnect("socket");
  state.onUpdate({
    board: deepClone(board),
    settings,
    stuckPlayerIndices: [],
    time: 0,
    revision: 0,
    roundAnalysis: null,
  });
  return state;
}

function createTestRoomBoard(): ReturnType<typeof createRoomState> {
  const room = createRoomState(1);
  const player = room.board.players[0];
  room.board.isActive = true;
  room.board.isDealt = true;
  room.board.isPaused = false;
  room.board.roundStartsAt = undefined;
  player.socketId = "socket";
  player.playerSessionId = "session";
  player.isSpectating = false;
  player.deck = createDeck(6);
  player.flippedDeck = [];
  player.pounceDeck = createDeck(1, 7);
  player.stacks = [[], [], [], []];
  return room;
}

function createDeck(count: number, startValue = 1): CardState[] {
  return Array.from({ length: count }, (_, index) => ({
    player: 0,
    suit: "hearts",
    value: (startValue + index) as CardState["value"],
  }));
}

function assertDeckState(
  board: BoardState | null,
  deckLength: number,
  flippedDeckLength: number
): void {
  assert.ok(board);
  assert.equal(board.players[0].deck.length, deckLength);
  assert.equal(board.players[0].flippedDeck.length, flippedDeckLength);
}
