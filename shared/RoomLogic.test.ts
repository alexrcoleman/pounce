import assert from "node:assert/strict";

import { canPlayOnCenterPile, peek } from "./CardUtils";
import type { CenterScanDecision } from "./CenterScanPolicy";
import deepClone from "./deepClone";
import type { CardState } from "./GameUtils";
import {
  completeRoundStartCountdown,
  dealRoomHands,
  getReactionDelay,
  getRoomAICenterScans,
  setRoomAIBoardAttention,
  startRoomGame,
  tickRoom,
} from "./RoomLogic";
import { createRoomState } from "./RoomState";

{
  const room = createRoomState(2);
  const now = 1000;
  const countdownMs = 3000;
  const randomJitter = 0.5;

  assert.equal(dealRoomHands(room), true);

  withStubbedRandom(randomJitter, () => {
    startRoomGame(room, now, { countdownMs });
    const startsAt = now + countdownMs;
    const expectedOpeningCooldown =
      startsAt + getReactionDelay(room) / 4 + randomJitter;

    assert.equal(room.board.roundStartsAt, startsAt);
    assert.deepEqual(
      room.aiCooldowns,
      room.board.players.map(() => expectedOpeningCooldown)
    );
    assert.equal(completeRoundStartCountdown(room, startsAt - 1), false);

    assert.equal(completeRoundStartCountdown(room, startsAt), true);
    assert.equal(room.board.roundStartsAt, undefined);
    assert.deepEqual(
      room.aiCooldowns,
      room.board.players.map(() => expectedOpeningCooldown)
    );
  });
}

{
  const room = createVisionRoom(false);
  room.board.piles[4] = [card("clubs", 1), card("clubs", 2)];
  room.board.piles[5] = [card("diamonds", 1), card("diamonds", 2)];
  room.aiBoard.piles[4] = room.board.piles[4].slice();
  room.aiBoard.piles[5] = room.board.piles[5].slice();
  room.board.piles[0].push(card("hearts", 3));

  withAISelectors(() => assert.fail("the default vision must not use the scan selector"), (board) => {
    assert.equal(peek(board.piles[0])?.value, 3, "the default live Pounce watch still sees the advance");
    return { type: "wait" };
  }, () => {
    const now = room.aiCooldowns[0];
    const tick = tickRoom(room, now);
    assert.equal(tick.actions[0]?.move.type, "wait");
    assert.equal(tick.aiCenterScansChanged, undefined);
    assert.deepEqual(getRoomAICenterScans(room, now), []);
  });
}

{
  const room = createVisionRoom(true);
  room.board.piles[0].push(card("hearts", 3));
  const decisions: CenterScanDecision[] = [];
  const visibleTops: (number | undefined)[][] = [];
  withAISelectors((decision) => {
    assert.equal(decision.seat, 0, "hybrid only gives experimental vision to the trained seat");
    decisions.push(decision);
    if (decisions.length !== 2) return;
    const scan = decision.options.find((option) => option.kind === "pile" && option.piles[0] === 0);
    assert(scan);
    return scan;
  }, (board, seat) => {
    visibleTops[seat] = board.piles.slice(0, 3).map((pile) => peek(pile)?.value);
    return { type: "wait" };
  }, () => {
    tickRoom(room, room.aiCooldowns[0]);
    assert.deepEqual(visibleTops[0], [undefined, undefined, undefined]);
    assert.equal(decisions[0].activity[0], 0, "the live advance has not reached the delayed activity cue");

    room.aiBoard.piles[0].push(card("hearts", 3));
    room.board.piles[0].push(card("hearts", 4, 1));
    room.aiBoard.piles[1].push(card("spades", 3), card("spades", 4), card("spades", 5), card("spades", 6));
    room.board.piles[1] = room.aiBoard.piles[1].slice();
    room.aiBoard.piles[2].push(card("diamonds", 1));
    room.board.piles[2] = room.aiBoard.piles[2].slice();

    const startedAt = room.aiCooldowns[0];
    const waitCount = room.board.ticksSinceMove;
    const tick = tickRoom(room, startedAt);
    const scanEnd = room.aiCooldowns[0];
    assert.equal(scanEnd, startedAt + 520 / room.aiSpeed / room.timescale);
    assert.deepEqual(tick.actions, []);
    assert.equal(tick.hasUpdate || tick.hasHandUpdate, false);
    assert.equal(room.board.ticksSinceMove, waitCount);
    assert.equal(tick.aiCenterScansChanged, true);
    assert.deepEqual(getRoomAICenterScans(room, startedAt), [
      { playerIndex: 0, kind: "pile", piles: [0], remainingMs: scanEnd - startedAt },
    ]);
    assert.deepEqual(getRoomAICenterScans(room, scanEnd - 1), [
      { playerIndex: 0, kind: "pile", piles: [0], remainingMs: 1 },
    ]);
    assert.deepEqual(getRoomAICenterScans(room, scanEnd), []);
    room.board.isPaused = true;
    assert.deepEqual(getRoomAICenterScans(room, startedAt), []);
    room.board.isPaused = false;

    const unread = decisions[1].board.piles.slice(0, 3);
    assert.deepEqual(unread.map((pile) => pile.length), [1, 1, 1]);
    assert.deepEqual(unread.map(peek), [undefined, undefined, undefined], "neither the Pounce predecessor nor the new Ace is read yet");
    assert.equal(canPlayOnCenterPile(unread[2], card("clubs", 1, 0)), false, "unread occupancy is not an open Ace slot");
    assert.deepEqual(decisions[1].activity.slice(0, 3), [1, 2, 1], "unread advances provide only coarse activity");

    tickRoom(room, scanEnd - 1);
    assert.deepEqual(visibleTops[0], [undefined, undefined, undefined]);
    room.aiCooldowns[1] = scanEnd;
    const finished = tickRoom(room, scanEnd);
    assert.equal(finished.aiCenterScansChanged, true);
    assert.deepEqual(getRoomAICenterScans(room, scanEnd), []);
    assert.equal(decisions.length, 2, "the bot uses the result before selecting another scan");
    assert.deepEqual(visibleTops[0], [3, undefined, undefined], "the look only reads the chosen pile from the delayed board");
    assert.deepEqual(visibleTops[1], [4, 6, 1], "the fixed seat still uses default vision");

    room.aiCooldowns[1] = Infinity;
    tickRoom(room, room.aiCooldowns[0]);
    assert.deepEqual(decisions[2].activity.slice(0, 3), [0, 2, 1], "the look clears activity for its own pile only");
  });
}

function createVisionRoom(enabled: boolean) {
  const room = createRoomState(3);
  const { board, settings } = room;
  settings.aiMode = "hybrid";
  assert.equal(setRoomAIBoardAttention(room, enabled), enabled);
  board.isActive = true;
  board.isDealt = true;
  assert.equal(setRoomAIBoardAttention(room, !enabled), false);
  board.players[0].pounceDeck = [card("hearts", 4, 0)];
  board.players[1].pounceDeck = [card("clubs", 13, 1)];
  board.players[2].pounceDeck = [card("clubs", 13)];
  board.players[2].socketId = "human";
  board.piles[0] = [card("hearts", 1), card("hearts", 2)];
  board.piles[1] = [card("spades", 1), card("spades", 2)];
  board.pileLocs[0] = [0.2, 0.2, 0];
  board.pileLocs[1] = [0.8, 0.8, 0];
  room.aiBoard = deepClone(board);
  room.aiCooldowns = [1000, Infinity, Infinity];
  return room;
}

function card(suit: CardState["suit"], value: CardState["value"], player = 2): CardState {
  return { suit, value, player };
}

function withAISelectors(
  chooseScan: typeof import("./CenterScanPolicy").chooseCenterScan,
  chooseMove: typeof import("./NeuralActionRankingBot").getConfiguredAIMove,
  test: () => void
): void {
  const scanner = require("./CenterScanPolicy") as typeof import("./CenterScanPolicy");
  const bot = require("./NeuralActionRankingBot") as typeof import("./NeuralActionRankingBot");
  const originalScan = scanner.chooseCenterScan;
  const originalMove = bot.getConfiguredAIMove;
  scanner.chooseCenterScan = chooseScan;
  bot.getConfiguredAIMove = chooseMove;
  try {
    withStubbedRandom(0.5, test);
  } finally {
    scanner.chooseCenterScan = originalScan;
    bot.getConfiguredAIMove = originalMove;
  }
}

function withStubbedRandom(value: number, fn: () => void): void {
  const originalRandom = Math.random;
  Math.random = () => value;
  try {
    fn();
  } finally {
    Math.random = originalRandom;
  }
}
