import assert from "node:assert/strict";

import { SIMULATION_AI_LEVEL } from "./AIDifficulty";
import { canPlayOnCenterPile, peek } from "./CardUtils";
import { CENTER_SCAN_FEATURE_NAMES, getCenterScanFeatures, type CenterScanDecision, type CenterScanOption } from "./CenterScanPolicy";
import deepClone from "./deepClone";
import { isGameOver, type CardState } from "./GameUtils";
import { executeMove, isBoardAcceptingMoves, type Move } from "./MoveHandler";
import {
  completeRoundAnalysis,
  completeRoundStartCountdown,
  dealRoomHands,
  getNextRoomSimulationTickTime,
  getReactionDelay,
  getRoomAICenterScans,
  publishAIReactionBoard,
  recordRoundSnapshot,
  resetRoom,
  setRoomAIBoardAttention,
  setRoomAILevel,
  setRoomPaused,
  startRoomGame,
  tickRoom,
} from "./RoomLogic";
import { createRoomState } from "./RoomState";

function createCloseFinishRoom(simulation = false) {
  const room = createRoomState(2);
  if (simulation) setRoomAILevel(room, SIMULATION_AI_LEVEL);
  room.board.isDealt = true;
  for (const player of room.board.players) {
    const ace = player.deck.findIndex((card) => card.value === 1);
    player.pounceDeck = player.deck.splice(ace, 1);
  }
  startRoomGame(room, 1000, { countdownMs: 0 });
  return room;
}

{
  const room = createCloseFinishRoom();
  const { board } = room;
  board.players.forEach((player, index) => {
    player.socketId = String(index);
  });
  const play = (seat: number, move: Move, now: number) => {
    assert.ok(executeMove(board, seat, move, undefined, now)?.boardChanged);
    recordRoundSnapshot(room, "move", now, seat, move);
  };

  assert.equal(executeMove(board, 1, { type: "c2s", source: "deck", dest: 0 }, undefined, 1500), null);
  assert.equal(board.pendingPounce, undefined);
  play(1, { type: "c2s", source: "pounce", dest: 0 }, 2000);
  assert.deepEqual(board.pendingPounce, { playerIndex: 1, endsAt: 3000 });
  assert.equal(board.pouncer, undefined);
  assert.equal(setRoomPaused(room, true, 2200), false);
  assert.equal(tickRoom(room, 2500).hasUpdate, false);
  assert.equal(board.isActive, true);
  play(1, { type: "c2c", source: { type: "solitaire", index: 0 }, dest: 0 }, 2600);
  play(0, { type: "c2c", source: { type: "pounce" }, dest: 1 }, 2999);
  assert.deepEqual(board.pendingPounce, { playerIndex: 1, endsAt: 3000 });
  assert.equal(isBoardAcceptingMoves(board, 2999), true);

  // A delayed room tick must not give moves extra time.
  assert.equal(isBoardAcceptingMoves(board, 3000), false);
  assert.equal(executeMove(board, 0, { type: "cycle" }, undefined, 3000), null);
  assert.equal(executeMove(board, 0, { type: "cycle" }, undefined, 3100), null);
  const result = tickRoom(room, 3200);
  assert.equal(result.hasUpdate, true);
  assert.equal(board.pouncer, 1);
  assert.equal(board.isActive, false);
  assert.equal(board.pendingPounce, undefined);
  assert.equal(tickRoom(room, 3300).hasUpdate, false);
  assert.deepEqual(board.players.map((player) => player.scores), [[1], [1]]);
  assert.ok(result.roundAnalysisSnapshots);
  assert.ok(completeRoundAnalysis(room, result.roundAnalysisSnapshots));
  assert.equal(room.lastRoundAnalysis?.pouncerIndex, 1);
  assert.equal(room.lastRoundAnalysis?.roundEndedAt, 3000);
  assert.equal(room.lastRoundAnalysis?.playerReports[0].score, 1);
  assert.equal(room.lastRoundAnalysis?.playerReports[0].summary.cardsPlayedToCenter, 1);
  // In each analysis trial, exactly one bot should win with its starting Ace.
  const rates = room.lastRoundAnalysis?.playerReports.map(
    (report) => report.dealSimulation!.pounceOutRate
  );
  assert.equal(rates?.reduce((a, b) => a + b), 1);
}

{
  const room = createCloseFinishRoom();
  // Both bots finish in a single tick, with seat 1 due first.
  room.aiCooldowns = [2000, 1999];
  room.hands = room.board.players.map((player) => ({
    item: player.pounceDeck[0],
    location: { type: "field_slot", position: [0.5, 0.5] },
  }));
  const result = tickRoom(room, 2000);
  assert.deepEqual(result.actions.map((action) => action.playerIndex), [1, 0]);
  assert.deepEqual(room.board.pendingPounce, { playerIndex: 1, endsAt: 3000 });
  resetRoom(room);
  assert.equal(room.board.pendingPounce, undefined);
  startRoomGame(room, 3000, { countdownMs: 0 });
  assert.equal(isBoardAcceptingMoves(room.board, 4000), true);
}

{
  const room = createCloseFinishRoom(true);
  const move: Move = { type: "c2c", source: { type: "pounce" }, dest: 0 };
  assert.ok(executeMove(room.board, 1, move, undefined, 2000));
  assert.equal(room.board.pendingPounce, undefined);
  assert.equal(isGameOver(room.board, 2000), true);
  assert.equal(getNextRoomSimulationTickTime(room, 2000), 2000);
  tickRoom(room, 2000);
  assert.deepEqual(room.board.players[1].scores, [1]);
  assert.equal(room.board.isActive, true);
}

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

    const delayedBoard = deepClone(room.aiBoard);
    delayedBoard.piles[0].push(card("hearts", 3));
    room.board.piles[0].push(card("hearts", 4, 1));
    delayedBoard.piles[1].push(card("spades", 3), card("spades", 4), card("spades", 5), card("spades", 6));
    room.board.piles[1] = delayedBoard.piles[1].slice();
    delayedBoard.piles[2].push(card("diamonds", 1));
    room.board.piles[2] = delayedBoard.piles[2].slice();

    const startedAt = room.aiCooldowns[0];
    publishAIReactionBoard(room, delayedBoard, startedAt);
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
    assert(decisions[1].activity.slice(0, 3).every((value) => value > 0 && value <= 2));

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
    assert.equal(decisions[2].activity[0], 0, "the look clears earlier cues on the covered pile");
    assert(decisions[2].activity[1] > 0 && decisions[2].activity[2] > 0, "other piles retain their earlier cues");
  });
}

{
  const room = createVisionRoom(true);
  room.board.piles[2] = [card("diamonds", 1)];
  room.board.pileLocs[0] = [0.49, 0.49, 0];
  room.board.pileLocs[1] = [0.51, 0.49, 0];
  room.board.pileLocs[2] = [0.98, 0.98, 0];
  room.aiBoard = deepClone(room.board);
  const decisions: CenterScanDecision[] = [];
  const decideAt = (now: number) => {
    room.aiCooldowns[0] = now;
    tickRoom(room, now);
    const decision = decisions.at(-1);
    assert(decision);
    return decision;
  };

  withAISelectors((decision) => {
    decisions.push(decision);
    return undefined;
  }, () => ({ type: "wait" }), () => {
    const start = room.aiCooldowns[0];
    room.board.piles[0].push(card("hearts", 3));
    assert.deepEqual(decideAt(start).activity.slice(0, 3), [0, 0, 0]);

    const perceivedAt = start + getReactionDelay(room);
    const delayedBoard = deepClone(room.board);
    publishAIReactionBoard(room, delayedBoard, perceivedAt);
    const first = decideAt(perceivedAt);
    const nearby = first.activity[1];
    assert(nearby > 0 && nearby < 2 && !Number.isInteger(nearby));
    assert(nearby > first.activity[2], "nearby activity crosses the quadrant boundary and weakens with distance");
    assert.deepEqual(first.board.piles.slice(0, 3).map(peek), [undefined, undefined, undefined]);

    const later = perceivedAt + 400;
    const faded = decideAt(later).activity;
    assert(faded[1] > 0 && faded[1] < nearby, "cue strength fades with elapsed time");
    publishAIReactionBoard(room, deepClone(delayedBoard), later);
    assert.deepEqual(decideAt(later).activity, faded, "publishing the same placements does not re-sample the cue");

    const secondCueAt = later + getReactionDelay(room);
    room.board.piles[0].push(card("hearts", 4, 1));
    publishAIReactionBoard(room, deepClone(room.board), secondCueAt);
    assert.deepEqual(decideAt(secondCueAt + 1801).activity.slice(0, 3), [0, 0, 0],
      "the cue expires from publication even when the bot makes no intervening decision");
  });
}

{
  const { aiBoard: board } = createVisionRoom(true);
  const near: CenterScanOption = { kind: "pile", piles: [0], cost: 520 };
  const unrelated: CenterScanOption = { kind: "pile", piles: [1], cost: 520 };
  const full: CenterScanOption = { kind: "full", piles: [0, 1], cost: 1730 };
  const decision: CenterScanDecision = {
    board, seat: 0, hands: [], ages: [4, 4], activity: [0.4, 0.7], options: [near, unrelated, full],
  };
  const oneAway = CENTER_SCAN_FEATURE_NAMES.indexOf("pounceOneAwayActivity");
  const singleOneAway = CENTER_SCAN_FEATURE_NAMES.indexOf("singlePounceOneAwayActivity");
  const laneFeatures = (option: CenterScanOption, state = decision) => {
    const features = getCenterScanFeatures(state, option);
    return [features[oneAway], features[singleOneAway]];
  };

  assert.deepEqual(laneFeatures(near), [0.4, 0.4], "the current Pounce is one placement from playing here");
  assert.deepEqual(laneFeatures(unrelated), [0, 0], "a stronger cue on a different suit does not match the lane");
  assert.deepEqual(laneFeatures(full), [0.4, 0]);
  assert.deepEqual(laneFeatures(near, { ...decision, activity: [0, 0.7] }), [0, 0]);

  board.piles[0] = new Array<CardState>(1);
  assert.deepEqual(laneFeatures(near), [0, 0], "an unread top provides only its occupancy and the generic cue");
  board.piles[0] = [card("hearts", 1), card("hearts", 2), card("hearts", 3)];
  assert.deepEqual(laneFeatures(near), [0, 0], "an already visible Pounce play is not a one-away lane");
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
