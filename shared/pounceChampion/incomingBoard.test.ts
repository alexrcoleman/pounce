import assert from "node:assert/strict";
import { AI_CURSOR_REACTION_DELAY_MS, getAICursorHands } from "../AICursorVisibility";
import { DEFAULT_AI_LEVEL, getAISpeedMultiplier, MAX_AI_LEVEL } from "../AIDifficulty";
import { peek } from "../CardUtils";
import deepClone from "../deepClone";
import { addPlayer, type CardState, type CursorState } from "../GameUtils";
import { executeMove } from "../MoveHandler";
import { getReactionDelay, getRoomHandDelta, resetRoomHandAfterCenterPlay, setRoomPaused, tickRoom, updateRoomHand } from "../RoomLogic";
import { createRoomState, type RoomState } from "../RoomState";
import { getPounceActionMotorGeometry, getPounceMotorMeanMs } from "./motor";
import { preparePounceChampionRound } from "./roomPolicy";

const start = 10_000;
const four = card("hearts", 4, 1);
const five = card("hearts", 5, 1);
const six = card("hearts", 6, 0);
const predecessor = { type: "c2c", source: { type: "deck" }, dest: 0 } as const;

for (const withSpectator of [false, true]) {
  withDeterministicTiming(() => {
    const room = createFixture(3);
    const { board } = room;
    const pounceFour = card("diamonds", 4, 0);
    const wasteFour = card("diamonds", 4, 2);
    const two = card("diamonds", 2, 1);
    const three = card("diamonds", 3, 1);
    board.piles[0] = [two];
    board.players[1].flippedDeck = [three];
    board.players[2].socketId = null;
    board.players[2].flippedDeck = [wasteFour];
    board.players[0].pounceDeck = [card("clubs", 13, 0), pounceFour];
    for (const seat of [0, 2]) {
      board.players[seat].stacks = [
        [card("spades", 6, seat)], [card("spades", 8, seat)],
        [card("spades", 10, seat)], [card("spades", 12, seat)],
      ];
      board.players[seat].deck = [card("hearts", 10, seat)];
    }
    room.aiSpeed = getAISpeedMultiplier(DEFAULT_AI_LEVEL);
    room.hands = [];
    room.aiBoard = deepClone(board);

    const hoverAt = start;
    const visibleAt = hoverAt + AI_CURSOR_REACTION_DELAY_MS;
    const round = preparePounceChampionRound(room, hoverAt, true);
    assert(round);
    if (withSpectator) {
      const spectator = addPlayer(board, "spectator-socket", "Spectator");
      assert(board.players[spectator].isSpectating);
      room.aiBoard = deepClone(board);
      assert.equal(preparePounceChampionRound(room, hoverAt, true), round);
    }
    assert(updateRoomHand(room, 1, { item: three, location: two }, hoverAt));
    assert.deepEqual(getRoomHandDelta(room, 1)?.hand.item, three);
    assert.equal(getAICursorHands(room, visibleAt - 1)[1].item, undefined);
    room.aiCooldowns[0] = room.aiCooldowns[2] = visibleAt;
    tickRoom(room, visibleAt - 1);
    assert.equal(room.hands[0]?.item, undefined);
    assert.equal(room.hands[2]?.item, undefined);
    tickRoom(room, visibleAt);
    assert.deepEqual(room.hands[0].item, pounceFour);
    assert.deepEqual(room.hands[2].item, wasteFour);
    assert.deepEqual(board.piles[0], [two]);
    assert(round.memory[0]?.length && round.memory[2]?.length);

    const dropAt = visibleAt + 1;
    assert(executeMove(board, 1, predecessor, undefined, dropAt)?.boardChanged);
    resetRoomHandAfterCenterPlay(room, 1, predecessor, undefined, dropAt);
    for (let attempt = 0; attempt < 12 && board.piles[0].length < 3; attempt++) {
      const next = Math.min(room.aiCooldowns[0], room.aiCooldowns[2]);
      if (next >= dropAt + getReactionDelay(room)) room.aiBoard = deepClone(board);
      tickRoom(room, next);
    }
    assert.deepEqual(board.piles[0].slice(0, 2), [two, three]);
    assert.equal(board.piles[0].length, 3);
    const winner = peek(board.piles[0]);
    assert.equal(winner?.value, 4);
    assert.equal(winner?.suit, "diamonds");
    assert(winner.player === 0 || winner.player === 2);
  });
}

assert.equal(preparePounceChampionRound(createFixture(2), start, true), undefined);

withDeterministicTiming(() => {
  const room = stagedRoom();
  const waitAt = room.aiCooldowns[0];
  assert(tickRoom(room, waitAt).actions.some(({ move }) => move.type === "wait"));
  assert.deepEqual(room.hands[0].item, six);
  assert.deepEqual(peek(room.board.piles[0]), four);

  // The real drop arrives while the ordinary delayed board still shows 4♥.
  assert(executeMove(room.board, 1, predecessor, undefined, waitAt + 1)?.boardChanged);
  resetRoomHandAfterCenterPlay(room, 1, predecessor, undefined, waitAt + 1);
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
  resetRoomHandAfterCenterPlay(room, 1, predecessor, undefined, room.aiCooldowns[0] - AI_CURSOR_REACTION_DELAY_MS);
  const next = tickRoom(room, room.aiCooldowns[0]);
  assert(!next.actions.some(({ move }) => move.type === "wait"));
  assert.equal(room.hands[0].item, undefined);
  assert.deepEqual(peek(room.board.piles[0]), four);
});

withDeterministicTiming(() => {
  const room = stagedRoom();
  // Clearing the drag without moving the pointer can resemble a release in the delayed view.
  updateRoomHand(room, 1, { item: null }, room.aiCooldowns[0] - AI_CURSOR_REACTION_DELAY_MS);
  for (let step = 0; step < 3; step++) tickRoom(room, room.aiCooldowns[0]);
  assert.deepEqual(peek(room.board.piles[0]), four);
  assert.deepEqual(peek(room.board.players[0].pounceDeck), six);
});

{
  const room = createFixture();
  const releaseAt = start + 20;
  updateRoomHand(room, 1, { item: null }, releaseAt);
  assert.equal(getRoomHandDelta(room, 1)?.hand.item, null);
  assert.equal(getAICursorHands(room, start + AI_CURSOR_REACTION_DELAY_MS - 1)[1].item, undefined);
  const observed: (CardState | null | undefined)[] = [];
  const record = (hands: readonly CursorState[], seat: number) => observed.push(hands[seat].item);
  getAICursorHands(room, start + AI_CURSOR_REACTION_DELAY_MS, record);
  getAICursorHands(room, releaseAt + AI_CURSOR_REACTION_DELAY_MS - 1, record, true);
  assert.deepEqual(observed, [five, five]);
  getAICursorHands(room, releaseAt + AI_CURSOR_REACTION_DELAY_MS, record);
  assert.deepEqual(observed, [five, five, null]);

  updateRoomHand(room, 1, { item: five }, releaseAt + AI_CURSOR_REACTION_DELAY_MS + 1);
  assert(setRoomPaused(room, true));
  assert(setRoomPaused(room, false));
  assert.equal(getAICursorHands(room, releaseAt + 2 * AI_CURSOR_REACTION_DELAY_MS + 1)[1].item, undefined);
}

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

  const focus = new Set([0]);
  const unfocusedFlight = round.reviewer.projectObservedBoard?.(room.aiBoard, 0, room.hands, focus);
  assert(unfocusedFlight);
  assert.deepEqual(peek(unfocusedFlight.piles[1]), spadeSix);

  const releaseAt = start + heartArrival + 1;
  const releasedHands = room.hands.slice();
  releasedHands[2] = { location: card("clubs", 13, 2) };
  round.reviewer.reviewCursorUpdates?.({ board: room.aiBoard, hands: releasedHands, changedSeats: [2], time: releaseAt });
  round.reviewer.reviewClock?.(releaseAt);
  const unfocusedRelease = round.reviewer.projectObservedBoard?.(room.aiBoard, 0, releasedHands, focus);
  const focusedRelease = round.reviewer.projectObservedBoard?.(room.aiBoard, 0, releasedHands, new Set([1]));
  assert(unfocusedRelease && focusedRelease);
  assert.deepEqual(peek(unfocusedRelease.piles[1]), spadeSix);
  assert.deepEqual(peek(focusedRelease.piles[1]), spadeSeven);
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
  const arrival = start + AI_CURSOR_REACTION_DELAY_MS + arrivalOffset(room, 1, 0, five);
  room.aiCooldowns[0] = arrival;
  tickRoom(room, arrival);
  assert.deepEqual(room.hands[0].item, six);
  assert.deepEqual(room.hands[0].location, six);
  assert.deepEqual(peek(room.board.piles[0]), four);
  return room;
}

function createFixture(playerCount = 4): RoomState {
  const room = createRoomState(playerCount);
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
  updateRoomHand(room, 1, { item: five, location: four }, start);
  room.settings.aiMode = "trained";
  room.aiSpeed = getAISpeedMultiplier(MAX_AI_LEVEL);
  room.aiCooldowns = board.players.map(() => start);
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
