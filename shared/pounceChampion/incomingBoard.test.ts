import assert from "node:assert/strict";
import { ACTION_RANKING_FEATURE_NAMES, enumerateActionRankingCandidates } from "../ActionRankingPolicy";
import { AI_CURSOR_REACTION_DELAY_MS, getAICursorHands } from "../AICursorVisibility";
import { DEFAULT_AI_LEVEL, getAISpeedMultiplier } from "../AIDifficulty";
import { peek } from "../CardUtils";
import deepClone from "../deepClone";
import { addPlayer, type CardState } from "../GameUtils";
import { executeMove } from "../MoveHandler";
import { getRoomHandDelta, setRoomPaused, tickRoom, updateRoomHand } from "../RoomLogic";
import { createRoomState, type RoomState } from "../RoomState";
import { getPounceChampionScorer } from "./champion";
import { preparePounceChampionRound } from "./roomPolicy";

const start = 10_000;
const two = { suit: "diamonds", value: 2, player: 1 } as const;
const three = { suit: "diamonds", value: 3, player: 1 } as const;
const four = { suit: "diamonds", value: 4, player: 0 } as const;
const precursor = { type: "c2c", source: { type: "deck" }, dest: 0 } as const;
const followUp = { type: "c2c", source: { type: "pounce" }, dest: 0 } as const;
const premove = { type: "premove", source: { type: "pounce" } } as const;
const cycle = { type: "cycle" } as const;
const wait = { type: "wait" } as const;
const pickup = { location: four, item: four };

const baselineScorer = getPounceChampionScorer();
const cueScorers = { 3: getPounceChampionScorer(3), 4: getPounceChampionScorer(4) };
assert.equal(getPounceChampionScorer(undefined), baselineScorer);
assert.notEqual(cueScorers[3], baselineScorer);
assert.notEqual(cueScorers[4], baselineScorer);
assert.notEqual(cueScorers[3], cueScorers[4]);

for (const [playerCount, withSpectator] of [[3, false], [3, true], [4, false]] as const) {
  const room = createFixture(playerCount);
  if (withSpectator) {
    const spectator = addPlayer(room.board, "spectator-socket", "Spectator");
    assert(room.board.players[spectator].isSpectating);
    room.aiBoard = deepClone(room.board);
  }

  const round = preparePounceChampionRound(room, start, true);
  assert(round);
  assert.equal(round.scorer, cueScorers[playerCount]);
  const visibleAt = start + AI_CURSOR_REACTION_DELAY_MS;
  assert(updateRoomHand(room, 1, { item: three, location: two }, start));
  assert.deepEqual(getRoomHandDelta(room, 1)?.hand.item, three);
  assert.equal(getAICursorHands(room, visibleAt - 1)[1].item, undefined);
  assert.deepEqual(getAICursorHands(room, visibleAt)[1].location, two);

  withModelChoice(round.scorer, (choose) => {
    // A visible rival hover is insufficient when the model picks ordinary play.
    room.aiCooldowns[0] = visibleAt;
    choose("move.cycle");
    tickRoom(room, visibleAt);
    assert.equal(room.hands[0]?.item, undefined);
    assert(round.memory[0]?.length);

    // A cancelled rival hover has cleared before the model requests its own pickup.
    assert(updateRoomHand(room, 1, { item: null, location: three }, visibleAt + 1));
    const clearedAt = visibleAt + 1 + AI_CURSOR_REACTION_DELAY_MS;
    assert.equal(getAICursorHands(room, clearedAt)[1].item, null);
    room.aiCooldowns[0] = Math.max(room.aiCooldowns[0], clearedAt);
    choose("move.premove");
    tickRoom(room, room.aiCooldowns[0]);
    assert.deepEqual(room.hands[0]?.item, four);
    assert.deepEqual(room.board.piles[0], [two]);

    // A new hover cannot impose a hold, and the model can keep holding over several decisions.
    const rehoverAt = room.aiCooldowns[0] - AI_CURSOR_REACTION_DELAY_MS;
    assert(updateRoomHand(room, 1, { item: three, location: two }, rehoverAt));
    choose("move.wait");
    for (let i = 0; i < 2; i++) {
      assert(tickRoom(room, room.aiCooldowns[0]).actions.some(({ move }) => move.type === "wait"));
      assert.deepEqual(room.hands[0]?.item, four);
    }

    choose("move.cycle");
    const releaseTick = tickRoom(room, room.aiCooldowns[0]);
    assert(!releaseTick.actions.some(({ move }) => move.type === "wait"));
    assert.equal(room.hands[0]?.item, undefined);
    assert.deepEqual(room.board.piles[0], [two]);
  });
}

assert.equal(preparePounceChampionRound(createFixture(2), start, true), undefined);

for (const playerCount of [3, 4] as const) {
  const room = createFixture(playerCount);
  assert.equal(preparePounceChampionRound(room, start, false), undefined);
  const ordinary = preparePounceChampionRound(room, start, true);
  assert(ordinary);
  assert.equal(ordinary.scorer, cueScorers[playerCount]);
  ordinary.memory[0] = ordinary.scorer.createInitialMemoryState();

  room.settings.aiBoardAttention = true;
  const attention = preparePounceChampionRound(room, start + 1, true);
  assert(attention);
  assert.equal(attention.scorer, baselineScorer);
  assert.deepEqual(attention.memory, []);

  room.settings.simulationMode = true;
  assert.equal(preparePounceChampionRound(room, start + 2, true), undefined);
}

for (const playerCount of [3, 4] as const) {
  const { board } = createFixture(playerCount);
  const cueScorer = cueScorers[playerCount];
  const cues = [
    "opponent.playablePredecessorExposedCount",
    "opponent.playablePredecessorPointedCount",
    "opponent.playablePredecessorHeldCount",
    "opponent.playablePredecessorOverFoundationCount",
  ] as const;
  const cueIndices = cues.map((name) => ACTION_RANKING_FEATURE_NAMES.indexOf(name));
  const rivalHands = [{}, { location: three }, { item: three, location: three }, {
    item: three,
    location: two,
  }];
  const memory = baselineScorer.createInitialMemoryState().map(() => 0.25);
  rivalHands.forEach((rivalHand, signal) => {
    const stage = enumerateActionRankingCandidates(board, 0, {
      includePremove: true,
      hands: [{}, rivalHand],
    }).find(({ move }) => move.type === "premove" && move.source.type === "pounce");
    assert(stage);
    const { features } = stage;
    const withoutCues = features.slice();
    cueIndices.forEach((index, candidateSignal) => {
      assert.equal(features[index] > 0, signal === candidateSignal);
      withoutCues[index] = 0;
    });

    assert.notEqual(cueScorer.scoreFeatures(features, memory), baselineScorer.scoreFeatures(features, memory));
    if (playerCount === 3 && signal === 0) {
      assert.notEqual(cueScorer.scoreFeatures(features, memory), cueScorers[4].scoreFeatures(features, memory));
    }
    assert.equal(cueScorer.scoreFeatures(withoutCues, memory), baselineScorer.scoreFeatures(withoutCues, memory));
    assert.deepEqual(cueScorer.advanceMemoryState(memory, features), baselineScorer.advanceMemoryState(memory, features));
  });
}

{
  const room = createFixture(3);
  const { board } = room;
  const stage = executeMove(board, 0, premove, {}, start);
  assert.deepEqual(stage, { cursorMove: four, cursorMoveItem: four });
  assert.deepEqual(board.piles[0], [two]);
  assert.equal(executeMove(board, 0, followUp, { ...pickup, location: two }, start), null);
  assert.deepEqual(executeMove(board, 0, wait, pickup, start), { boardChanged: false });
  assert.deepEqual(executeMove(board, 0, cycle, pickup, start), { clearCursor: true });
  assert.deepEqual(peek(board.players[0].pounceDeck), four);

  assert(executeMove(board, 1, precursor, undefined, start + 1)?.boardChanged);
  assert.deepEqual(executeMove(board, 0, followUp, pickup, start + 2), {
    cursorMove: three,
    cursorMoveItem: four,
  });
  assert(executeMove(board, 0, followUp, { ...pickup, location: three }, start + 3)?.boardChanged);
  assert.deepEqual(board.piles[0], [two, three, four]);
}

{
  const room = createFixture(3);
  const releaseAt = start + 20;
  const pickupVisibleAt = start + AI_CURSOR_REACTION_DELAY_MS;
  assert(updateRoomHand(room, 1, { item: three, location: two }, start));
  assert(updateRoomHand(room, 1, { item: null, location: three }, releaseAt));
  assert.equal(getRoomHandDelta(room, 1)?.hand.item, null);
  assert.equal(getAICursorHands(room, pickupVisibleAt - 1)[1].item, undefined);
  assert.deepEqual(getAICursorHands(room, pickupVisibleAt)[1].item, three);
  assert.equal(getAICursorHands(room, releaseAt + AI_CURSOR_REACTION_DELAY_MS)[1].item, null);

  const secondPickup = releaseAt + AI_CURSOR_REACTION_DELAY_MS + 1;
  assert(updateRoomHand(room, 1, { item: three }, secondPickup));
  assert(setRoomPaused(room, true));
  assert(setRoomPaused(room, false));
  assert.equal(getAICursorHands(room, secondPickup + AI_CURSOR_REACTION_DELAY_MS)[1].item, undefined);
}

function createFixture(playerCount: number): RoomState {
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
  bot.pounceDeck.push(four);
  bot.deck = [card("hearts", 9, 0), card("hearts", 10, 0)];
  bot.stacks = [[card("spades", 6, 0)], [card("spades", 8, 0)], [card("spades", 10, 0)], [card("spades", 12, 0)]];
  board.players[1].flippedDeck = [three];
  board.piles[0] = [two];
  board.pileLocs[0] = [0.5, 0.5, 0];
  room.settings.aiMode = "trained";
  room.aiSpeed = getAISpeedMultiplier(DEFAULT_AI_LEVEL);
  room.aiCooldowns = board.players.map(() => start);
  room.aiBoard = deepClone(board);
  return room;
}

function card(suit: CardState["suit"], value: CardState["value"], player: number): CardState {
  return { suit, value, player };
}

type Choice = "move.cycle" | "move.premove" | "move.wait";

function withModelChoice(
  scorer: ReturnType<typeof getPounceChampionScorer>,
  test: (choose: (feature: Choice) => void) => void
): void {
  const originalScore = scorer.scoreFeatures;
  const originalRandom = Math.random;
  let featureIndex = -1;
  const choose = (feature: Choice) => { featureIndex = ACTION_RANKING_FEATURE_NAMES.indexOf(feature); };
  scorer.scoreFeatures = (features) => features[featureIndex] ? 10 : 0;
  Math.random = () => 0.5;
  try {
    test(choose);
  } finally {
    scorer.scoreFeatures = originalScore;
    Math.random = originalRandom;
  }
}
