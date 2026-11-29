import assert from "assert";
import {
  ACTION_RANKING_FEATURE_NAMES,
  enumerateActionRankingCandidates,
  enumerateLegalMoves,
  getMoveImmediatePointDelta,
} from "./ActionRankingPolicy";
import { getBasicAIMove } from "./ComputerV1";
import { createBoard, type BoardState, type CardState, type CursorState } from "./GameUtils";
import {
  executeMove,
  resolveAIMoveForBoard,
  resolveMoveForBoard,
  type Move,
} from "./MoveHandler";

const expectedMovesByType = {
  c2c: [
    [{ type: "c2c", source: { type: "pounce" }, dest: 0 }, 3],
    [{ type: "c2c", source: { type: "deck" }, dest: 0 }, 1],
    [{ type: "c2c", source: { type: "solitaire", index: 0 }, dest: 0 }, 1],
  ],
  c2s: [
    [{ type: "c2s", source: "pounce", dest: 0 }, 2],
    [{ type: "c2s", source: "deck", dest: 0 }, 0],
  ],
  s2s: [[{ type: "s2s", source: 0, dest: 1, count: 1 }, 0]],
  cycle: [[{ type: "cycle" }, 0]],
  flip_deck: [[{ type: "flip_deck" }, 0]],
  wait: [[{ type: "wait" }, 0]],
  premove: [
    [{ type: "premove", source: { type: "pounce" } }, 0],
    [{ type: "premove", source: { type: "deck" } }, 0],
    [{ type: "premove", source: { type: "solitaire", index: 0 } }, 0],
  ],
  move_field_stack: [
    [{ type: "move_field_stack", index: 0, position: [0.25, 0.75] }, 0],
  ],
} satisfies Record<Move["type"], readonly (readonly [Move, number])[]>;

Object.values(expectedMovesByType)
  .flat()
  .forEach(([move, expectedDelta]) => {
    assert.strictEqual(
      getMoveImmediatePointDelta(move),
      expectedDelta,
      `${move.type} should have immediate point delta ${expectedDelta}`
    );
  });

const deckCycleFeatureIndex = ACTION_RANKING_FEATURE_NAMES.indexOf(
  "own.playedDeckCardThisCycle"
);
assert.notStrictEqual(deckCycleFeatureIndex, -1);

{
  const board = createActiveBoard();
  const player = board.players[0];
  player.deck = [card("hearts", 2), card("spades", 3)];
  player.flippedDeck = [card("diamonds", 4)];

  assert(
    enumerateLegalMoves(board, 0).some((move) => move.type === "flip_deck"),
    "flip_deck should be a default neural action when stock cards remain"
  );
  assert(
    !enumerateLegalMoves(board, 0, { includeFlipDeck: false }).some(
      (move) => move.type === "flip_deck"
    ),
    "includeFlipDeck: false should suppress the full-deck flip action"
  );

  player.deck = [];
  assert(
    !enumerateLegalMoves(board, 0).some((move) => move.type === "flip_deck"),
    "flip_deck should not duplicate the cycle reset when only waste remains"
  );
}

{
  const board = createActiveBoard();
  const player = board.players[0];
  player.deck = [card("hearts", 2), card("spades", 3)];
  player.playedDeckCardThisCycle = true;

  const candidates = enumerateActionRankingCandidates(board, 0);
  assert(candidates.length > 0);
  candidates.forEach((candidate) => {
    assert.strictEqual(
      candidate.features.length,
      ACTION_RANKING_FEATURE_NAMES.length,
      `${candidate.key} feature vector should match feature names`
    );
  });
  const cycle = candidates.find((candidate) => candidate.move.type === "cycle");
  assert(cycle);
  assert.strictEqual(cycle.features[deckCycleFeatureIndex], 1);
}

{
  const board = createActiveBoard();
  const player = board.players[0];
  player.flippedDeck = [card("hearts", 1)];

  const playResult = executeMove(board, 0, {
    type: "c2c",
    source: { type: "deck" },
    dest: 0,
  });
  assert(playResult?.boardChanged);
  assert.strictEqual(player.playedDeckCardThisCycle, true);

  player.deck = [];
  player.flippedDeck = [card("spades", 2)];
  const resetResult = executeMove(board, 0, { type: "cycle" });
  assert(resetResult?.boardChanged);
  assert.strictEqual(player.playedDeckCardThisCycle, false);
}

{
  const board = createActiveBoard();
  const player = board.players[0];
  board.pileLocs = createCenterPreferencePileLocs();
  player.pounceDeck = [card("hearts", 1)];

  const basicMove = getBasicAIMove(board, 0, {});
  assert.strictEqual(
    basicMove?.type === "c2c" ? basicMove.dest : -1,
    2,
    "basic AI should choose the most central empty pile for Aces"
  );

  const offCenterAceMove: Move = {
    type: "c2c",
    source: { type: "pounce" },
    dest: 0,
    position: [0.05, 0.05],
  };
  const genericResolvedMove = resolveMoveForBoard(board, 0, offCenterAceMove);
  assert.strictEqual(
    genericResolvedMove.type === "c2c" ? genericResolvedMove.dest : -1,
    0,
    "generic move resolution should not override an available Ace pile choice"
  );

  const resolvedAIMove = resolveAIMoveForBoard(board, 0, offCenterAceMove);
  assert.strictEqual(
    resolvedAIMove.type === "c2c" ? resolvedAIMove.dest : -1,
    2,
    "AI move resolution should retarget Aces to the most central empty pile"
  );
  assert.strictEqual(
    resolvedAIMove.type === "c2c" ? resolvedAIMove.position : undefined,
    undefined,
    "AI Ace retargeting should not keep a field-slot position"
  );

  board.piles[0] = [card("spades", 1, 1)];
  const resolvedStaleAIMove = resolveAIMoveForBoard(board, 0, offCenterAceMove);
  assert.strictEqual(
    resolvedStaleAIMove.type === "c2c" ? resolvedStaleAIMove.dest : -1,
    2,
    "stale AI Ace moves should retarget to the most central empty pile"
  );
}

{
  const board = createActiveBoard();
  const successor = card("diamonds", 4);
  const predecessor = card("diamonds", 3, 1);
  const foundation = card("diamonds", 2, 1);
  const otherFoundation = card("spades", 2, 1);
  board.piles[0] = [foundation];
  board.piles[1] = [otherFoundation];
  board.players[0].pounceDeck = [successor];
  board.players[0].flippedDeck = [card("spades", 4)];
  board.players[0].stacks = [
    [card("clubs", 13)], [card("spades", 13)],
    [card("clubs", 11)], [card("spades", 11)],
  ];
  board.players[1].flippedDeck = [predecessor];

  const indices = ([
    "opponent.playablePredecessorExposedCount",
    "opponent.playablePredecessorPointedCount",
    "opponent.playablePredecessorHeldCount",
    "opponent.playablePredecessorOverFoundationCount",
  ] as const).map((name) => ACTION_RANKING_FEATURE_NAMES.indexOf(name));
  const noCues = [0, 0, 0, 0];
  const cues = (features: number[]) => indices.map((index) => features[index]);
  const expectedByPhase: [CursorState, number[]][] = [
    [{}, [0.2, 0, 0, 0]],
    [{ location: predecessor }, [0, 0.2, 0, 0]],
    [{ item: predecessor }, [0, 0, 0.2, 0]],
    [{ item: predecessor, location: otherFoundation }, [0, 0, 0.2, 0]],
    [{ item: predecessor, location: foundation }, [0, 0, 0, 0.2]],
  ];
  const getCandidates = (ownHand: CursorState, opponentHand: CursorState) =>
    enumerateActionRankingCandidates(board, 0, {
      includePremove: true,
      includeWait: true,
      hands: [ownHand, opponentHand],
    });
  const legalKeys = getCandidates({}, {}).map(({ key }) => key);
  for (const [opponentHand, expected] of expectedByPhase) {
    const candidates = getCandidates({ item: successor }, opponentHand);
    assert.deepStrictEqual(candidates.map(({ key }) => key), legalKeys);
    const premove = candidates.find(({ move }) => move.type === "premove" && move.source.type === "pounce");
    const unrelated = candidates.find(({ move }) => move.type === "premove" && move.source.type === "deck");
    const wait = candidates.find(({ move }) => move.type === "wait");
    assert(premove && unrelated && wait);
    assert.deepStrictEqual(cues(premove.features), expected);
    assert.deepStrictEqual(cues(wait.features), expected);
    assert.deepStrictEqual(cues(unrelated.features), noCues);
  }

  board.players[1].isSpectating = true;
  const wait = getCandidates({ item: successor }, { item: predecessor, location: foundation })
    .find(({ move }) => move.type === "wait");
  assert(wait);
  assert.deepStrictEqual(cues(wait.features), noCues);

  board.players[1].isSpectating = false;
  board.players[1].flippedDeck = [];
  board.players[1].deck = [predecessor];
  const hidden = getCandidates({ item: successor }, {})
    .find(({ move }) => move.type === "wait");
  assert(hidden);
  assert.deepStrictEqual(cues(hidden.features), noCues);

  const visibleViaCursor = getCandidates({ item: successor }, { item: predecessor, location: foundation })
    .find(({ move }) => move.type === "wait");
  assert(visibleViaCursor);
  assert.deepStrictEqual(cues(visibleViaCursor.features), [0, 0, 0, 0.2]);
}

console.log("Validated action-ranking policy helpers.");

function createActiveBoard(): BoardState {
  const board = createBoard(2);
  board.isActive = true;
  board.isDealt = true;
  board.roundStartsAt = undefined;
  board.players.forEach((player, playerIndex) => {
    player.pounceDeck = [card("clubs", 13, playerIndex)];
    player.deck = [];
    player.flippedDeck = [];
    player.stacks = [[], [], [], []];
    player.playedDeckCardThisCycle = false;
    player.currentPoints = -26;
  });
  return board;
}

function card(
  suit: CardState["suit"],
  value: CardState["value"],
  player = 0
): CardState {
  return { suit, value, player };
}

function createCenterPreferencePileLocs(): BoardState["pileLocs"] {
  return [
    [0.05, 0.05, 0],
    [0.95, 0.95, 0],
    [0.5, 0.48, 0],
    [0.12, 0.8, 0],
    [0.8, 0.12, 0],
    [0.5, 0.78, 0],
    [0.78, 0.5, 0],
    [0.25, 0.25, 0],
  ];
}
