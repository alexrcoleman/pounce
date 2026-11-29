import assert from "node:assert/strict";
import { getAISpeedMultiplier, MAX_AI_LEVEL } from "../AIDifficulty";
import { peek } from "../CardUtils";
import deepClone from "../deepClone";
import type { CardState } from "../GameUtils";
import { executeMove } from "../MoveHandler";
import { resetRoomHandAfterCenterPlay, tickRoom } from "../RoomLogic";
import { createRoomState, type RoomState } from "../RoomState";
import { getPounceActionMotorGeometry, getPounceMotorMeanMs } from "./motor";
import { observePounceChampionHands, preparePounceChampionRound } from "./roomPolicy";

const start = 10_000;
const four = card("hearts", 4, 1);
const five = card("hearts", 5, 1);
const six = card("hearts", 6, 0);
const predecessor = { type: "c2c", source: { type: "deck" }, dest: 0 } as const;

withDeterministicTiming(() => {
  const room = stagedRoom();
  const waitAt = room.aiCooldowns[0];
  assert(tickRoom(room, waitAt).actions.some(({ move }) => move.type === "wait"));
  assert.deepEqual(room.hands[0].item, six);
  assert.deepEqual(peek(room.board.piles[0]), four);

  // The real drop arrives while the ordinary delayed board still shows 4♥.
  assert(executeMove(room.board, 1, predecessor, undefined, waitAt + 1)?.boardChanged);
  resetRoomHandAfterCenterPlay(room, 1, predecessor);
  assert.deepEqual(peek(room.aiBoard.piles[0]), four);
  tickRoom(room, room.aiCooldowns[0]);
  assert.deepEqual(room.hands[0].item, six);
  assert.deepEqual(room.hands[0].location, five);
  tickRoom(room, room.aiCooldowns[0]);
  assert.deepEqual(peek(room.board.piles[0]), six);
  assert.deepEqual(room.hands[0].item, null);
});

withDeterministicTiming(() => {
  const room = stagedRoom();
  assert(tickRoom(room, room.aiCooldowns[0]).actions.some(({ move }) => move.type === "wait"));
  tickRoom(room, room.aiCooldowns[0]);
  assert.equal(room.hands[0].item, undefined);

  // A second pickup from the same unchanged hover does not extend the wait budget.
  tickRoom(room, room.aiCooldowns[0]);
  assert.deepEqual(room.hands[0].item, six);
  const next = tickRoom(room, room.aiCooldowns[0]);
  assert(!next.actions.some(({ move }) => move.type === "wait"));
  assert.equal(room.hands[0].item, undefined);
});

withDeterministicTiming(() => {
  const room = stagedRoom();
  resetRoomHandAfterCenterPlay(room, 1, predecessor);
  const next = tickRoom(room, room.aiCooldowns[0]);
  assert(!next.actions.some(({ move }) => move.type === "wait"));
  assert.equal(room.hands[0].item, undefined);
  assert.deepEqual(peek(room.board.piles[0]), four);
});

withDeterministicTiming(() => {
  const room = stagedRoom();
  // Clearing the drag without moving the pointer can resemble a release in the delayed view.
  room.hands[1].item = null;
  room.handUpdateVersions[1]++;
  for (let step = 0; step < 3; step++) tickRoom(room, room.aiCooldowns[0]);
  assert.deepEqual(peek(room.board.piles[0]), four);
  assert.deepEqual(peek(room.board.players[0].pounceDeck), six);
});

{
  const room = createFixture();
  const spadeSix = card("spades", 6, 2);
  const spadeSeven = card("spades", 7, 2);
  room.board.piles[1] = [spadeSix];
  room.board.pileLocs[1] = [0.25, 0.5, 0];
  room.board.players[0].flippedDeck = [card("spades", 8, 0)];
  room.board.players[2].flippedDeck = [spadeSeven];
  room.hands[2] = { item: spadeSeven, location: spadeSix };
  room.aiBoard = deepClone(room.board);
  const round = preparePounceChampionRound(room, start, true);
  assert(round);
  const heartArrival = arrivalOffset(room, 1, 0, five);
  const spadeArrival = arrivalOffset(room, 2, 1, spadeSeven);
  round.reviewer.reviewCursorUpdates?.({ board: room.aiBoard, hands: room.hands, changedSeats: [1], time: start });
  round.reviewer.reviewCursorUpdates?.({ board: room.aiBoard, hands: room.hands, changedSeats: [2], time: start + heartArrival - spadeArrival });
  round.reviewer.reviewClock?.(start + heartArrival);
  const projected = round.reviewer.projectObservedBoard?.(room.aiBoard, 0, room.hands);
  assert(projected);
  assert.deepEqual(peek(projected.piles[0]), four);
  assert.deepEqual(peek(projected.piles[1]), spadeSeven);
}

{
  const room = createFixture();
  const rivalSix = card("hearts", 6, 1);
  room.board.piles[0].push(five);
  room.board.players[1].flippedDeck = [rivalSix];
  room.hands[1] = { item: rivalSix, location: five };
  room.aiBoard = deepClone(room.board);
  const round = preparePounceChampionRound(room, start, true);
  assert(round);
  const at = start + arrivalOffset(room, 1, 0, rivalSix);
  round.reviewer.reviewCursorUpdates?.({ board: room.aiBoard, hands: room.hands, changedSeats: [1], time: start });
  round.reviewer.reviewClock?.(at);
  const projected = round.reviewer.projectObservedBoard?.(room.aiBoard, 0, room.hands);
  assert(projected);
  assert.deepEqual(peek(projected.piles[0]), rivalSix);
}

function stagedRoom(): RoomState {
  const room = createFixture();
  const round = preparePounceChampionRound(room, start, true);
  assert(round);
  room.handUpdateVersions[1] = 1;
  observePounceChampionHands(round, room, start);
  const arrival = start + arrivalOffset(room, 1, 0, five);
  room.aiCooldowns[0] = arrival;
  tickRoom(room, arrival);
  assert.deepEqual(room.hands[0].item, six);
  assert.deepEqual(room.hands[0].location, six);
  assert.deepEqual(peek(room.board.piles[0]), four);
  return room;
}

function createFixture(): RoomState {
  const room = createRoomState(4);
  const { board } = room;
  board.isActive = true;
  board.isDealt = true;
  board.isPaused = false;
  board.roundStartsAt = undefined;
  board.players.forEach((player, seat) => {
    player.socketId = seat === 0 ? null : `human-${seat}`;
    player.pounceDeck = [card("clubs", 13, seat)];
  });
  const bot = board.players[0];
  bot.pounceDeck.push(six);
  bot.deck = [card("diamonds", 10, 0)];
  bot.stacks = [[card("spades", 5, 0)], [card("spades", 9, 0)], [card("spades", 11, 0)], [card("spades", 13, 0)]];
  board.players[1].flippedDeck = [five];
  board.piles[0] = [four];
  board.pileLocs[0] = [0.5, 0.5, 0];
  room.hands = [{}, { item: five, location: four }, {}, {}];
  room.settings.aiMode = "trained";
  room.aiSpeed = getAISpeedMultiplier(MAX_AI_LEVEL);
  room.aiCooldowns = [start, start, start, start];
  room.aiBoard = deepClone(board);
  return room;
}

function arrivalOffset(room: RoomState, seat: number, dest: number, held: CardState): number {
  const geometry = getPounceActionMotorGeometry(room.board, seat, { ...predecessor, dest }, { location: held });
  assert(geometry);
  return 1.2 * getPounceMotorMeanMs(geometry);
}

function card(suit: CardState["suit"], value: CardState["value"], player: number): CardState {
  return { suit, value, player };
}

function withDeterministicTiming(test: () => void): void {
  const random = Math.random;
  Math.random = () => 0.5;
  try {
    test();
  } finally {
    Math.random = random;
  }
}
