import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { getAISpeedMultiplier } from "../shared/AIDifficulty";
import { cloneAICursorVisibility } from "../shared/AICursorVisibility";
import { getCurrentPointsFromCards } from "../shared/ActionRankingPolicy";
import { createTrainingBoard } from "../shared/ActionRankingTraining";
import { cardEquals, peek } from "../shared/CardUtils";
import { CENTER_SCAN_FEATURE_NAMES, getCenterScanFeatures, type CenterScanDecision, type CenterScanOption } from "../shared/CenterScanPolicy";
import deepClone from "../shared/deepClone";
import { isGameOver, type BoardState } from "../shared/GameUtils";
import existingCheckpoint from "../shared/models/pounce-center-scan.json";
import { createSeededRandom } from "../shared/NeuralActionRankingPolicy";
import { seesIncomingPredecessor } from "../shared/PounceIncomingPremove";
import { cloneRoomAICenterAttention, getReactionDelay, publishAIReactionBoard, tickRoom } from "../shared/RoomLogic";
import { createRoomState, type RoomState } from "../shared/RoomState";

// Replace these CommonJS exports only inside this offline training process.
const scan = require("../shared/CenterScanPolicy") as typeof import("../shared/CenterScanPolicy");
const movement = require("../shared/MoveHandler") as typeof import("../shared/MoveHandler");

type PendingBoard = { time: number; board: BoardState };
type DealRange = { start: number; end: number };
type Example = {
  deal: number;
  hasMotion: boolean;
  options: { kind: CenterScanOption["kind"]; features: number[]; advantage: number }[];
};
type ScanWeights = { featureNames: readonly string[]; weights: readonly number[] };
type ScanCheckpoint = ScanWeights & { fittingPrior?: ScanWeights };

const dealCount = Number(process.env.DEALS ?? 128);
const sampleStride = Number(process.env.SCAN_SAMPLE_STRIDE ?? 20);
const seed = process.env.SEED ?? "pounce-center-scan-broad-anchored-v1";
const output = process.env.OUT ?? path.resolve(__dirname, "../shared/models/pounce-center-scan.json");
const rolloutMotorMs = Number(process.env.SCAN_HORIZON_MS ?? 9000);
const requestedWorkers = Number(process.env.SCAN_WORKERS ?? 1);
const checkpoint: ScanCheckpoint = existingCheckpoint;
const fittingPrior = checkpoint.fittingPrior ?? { featureNames: checkpoint.featureNames, weights: checkpoint.weights };
assert(Number.isInteger(dealCount) && dealCount >= 5 && Number.isInteger(sampleStride) && sampleStride > 0);
assert(Number.isFinite(rolloutMotorMs) && rolloutMotorMs > 0);
assert(Number.isInteger(requestedWorkers) && requestedWorkers > 0);
const workerCount = Math.min(requestedWorkers, dealCount);

if (isMainThread) {
  fitModel().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
} else {
  assert(parentPort);
  parentPort.postMessage(collectDeals(workerData as DealRange));
}

async function fitModel(): Promise<void> {
  const examples = workerCount === 1 ? collectDeals({ start: 0, end: dealCount }) : await collectInParallel();
  const train = examples.filter(({ deal }) => deal % 7 > 1);
  const calibration = examples.filter(({ deal }) => deal % 7 === 1);
  const holdout = examples.filter(({ deal }) => deal % 7 === 0);
  assert(train.length && calibration.length && holdout.length, "Missing training, calibration, or held-out decisions");
  const priorWeights = alignWeights(fittingPrior);
  const weights = fitAdvantage(train, priorWeights);
  const quietScanLimit = calibration.filter(({ hasMotion, options }) => !hasMotion &&
    bestPositive(options.map(({ features }) => score(features, priorWeights))) >= 0).length;
  const minimumAdvantage = calibrateScanThreshold(calibration, weights, quietScanLimit);
  weights[CENTER_SCAN_FEATURE_NAMES.indexOf("bias")] -= minimumAdvantage;
  assert(weights.every(Number.isFinite));
  fs.writeFileSync(output, JSON.stringify({ featureNames: CENTER_SCAN_FEATURE_NAMES, weights, fittingPrior }, null, 2) + "\n");
  console.log(JSON.stringify({
    seed, dealCount, sampleStride, rolloutMotorMs, workerCount, minimumAdvantage, quietScanLimit,
    train: evaluate(train, weights), calibration: evaluate(calibration, weights), holdout: evaluate(holdout, weights),
    existingHoldout: evaluate(holdout, alignWeights(checkpoint)),
  }, null, 2));
}

function alignWeights(model: ScanWeights): number[] {
  return CENTER_SCAN_FEATURE_NAMES.map((name) => model.weights[model.featureNames.indexOf(name)] ?? 0);
}

async function collectInParallel(): Promise<Example[]> {
  const workers: Worker[] = [];
  try {
    const batches = await Promise.all(Array.from({ length: workerCount }, (_, index) => new Promise<Example[]>((resolve, reject) => {
      const range: DealRange = {
        start: Math.floor(index * dealCount / workerCount),
        end: Math.floor((index + 1) * dealCount / workerCount),
      };
      const worker = new Worker(__filename, {
        execArgv: ["-r", require.resolve("ts-node/register/transpile-only")],
        workerData: range,
      });
      workers.push(worker);
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", (code) => reject(new Error(`Deal worker exited before returning examples (${code})`)));
    })));
    // Preserve deal order so normal-equation sums match the serial fit.
    return batches.flat();
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

function collectDeals({ start, end }: DealRange): Example[] {
  const examples: Example[] = [];
  for (let deal = start; deal < end; deal++) {
    collectDeal(deal, examples);
    if ((deal + 1 - start) % 8 === 0 || deal + 1 === end) {
      console.error(`Deals ${start + 1}-${deal + 1} / ${dealCount}, ${examples.length} decisions`);
    }
  }
  return examples;
}

function collectDeal(deal: number, examples: Example[]): void {
  const seatCounts = [4, 3, 4, 2, 3];
  const levels = [5, 7, 3];
  const seatCount = seatCounts[deal % seatCounts.length];
  const aiLevel = levels[Math.floor(deal / seatCounts.length) % levels.length];
  const board = createTrainingBoard(seatCount, `${seed}:deal:${deal}`);
  const room = createRoomState(0);
  room.board = board;
  room.aiBoard = deepClone(board);
  room.settings.aiMode = "trained";
  room.settings.aiBoardAttention = true;
  room.settings.aiSpeed = aiLevel;
  room.aiSpeed = getAISpeedMultiplier(aiLevel);
  const motorRandom = createSeededRandom(`${seed}:motor:${deal}`);
  const explore = createSeededRandom(`${seed}:explore:${deal}`);
  const sampleScope = createSeededRandom(`${seed}:scope:${deal}`);
  room.aiCooldowns = board.players.map(() => 10000 + motorRandom());
  const pending: PendingBoard[] = [];
  let now = 0;
  let decisions = 0;
  const decisionsByMotion = [0, 0];
  const originalScan = scan.chooseCenterScan;
  const originalRandom = Math.random;
  try {
    Math.random = motorRandom;
    scan.chooseCenterScan = (decision) => {
      decisions++;
      // Like the production chooser, let a visibly staged Pounce play proceed.
      const pounce = peek(decision.board.players[decision.seat].pounceDeck);
      if (pounce && cardEquals(decision.hands[decision.seat]?.item, pounce) &&
        seesIncomingPredecessor(decision.board, decision.seat, decision.hands, pounce)) return;

      const hasMotion = decision.activity.some((activity) => activity > 0);
      const stride = hasMotion ? sampleStride : Math.max(1, Math.floor(sampleStride * 0.7));
      if (decisionsByMotion[Number(hasMotion)]++ % stride === deal % stride) {
        const rolloutSeed = `${seed}:fork:${deal}:${decisions}`;
        const playReturn = rollout(room, pending, now, decision, undefined, rolloutSeed);
        // Validate against every available action. Sample by scope only during fitting.
        const sampled = deal % 7 > 1 ? sampleFittingOptions(decision, hasMotion, sampleScope) : decision.options;
        const options = sampled.map((option) => ({
          kind: option.kind,
          features: getCenterScanFeatures(decision, option),
          advantage: rollout(room, pending, now, decision, option, rolloutSeed) - playReturn,
        }));
        examples.push({ deal, hasMotion, options });
      }
      // Explore observation histories before evaluating each option independently.
      if (explore() >= 0.18) return;
      const scopes = byScanScope(decision.options);
      const options = scopes[Math.floor(explore() * scopes.length)];
      return options?.[Math.floor(explore() * options.length)];
    };
    for (let tick = 0; tick < 1800 && !isGameOver(board); tick++) {
      now = Math.min(...room.aiCooldowns);
      advance(room, pending, now);
    }
  } finally {
    scan.chooseCenterScan = originalScan;
    Math.random = originalRandom;
  }
}

function sampleFittingOptions(decision: CenterScanDecision, hasMotion: boolean, random: () => number): CenterScanOption[] {
  return byScanScope(decision.options).flatMap((options) => {
    if (!hasMotion || options[0].kind !== "pile" || options.length < 2) {
      return [options[Math.floor(random() * options.length)]];
    }
    // Compare the strongest perceived location to another pile in this same state.
    const strongest = options.reduce((best, next) =>
      decision.activity[next.piles[0]] > decision.activity[best.piles[0]] ? next : best);
    const alternatives = options.filter((option) => option !== strongest);
    return [strongest, alternatives[Math.floor(random() * alternatives.length)]];
  });
}

function byScanScope(options: readonly CenterScanOption[]): CenterScanOption[][] {
  const kinds = ["pile", "targeted", "full"] as const;
  return kinds.map((kind) => options.filter((option) => option.kind === kind)).filter((scope) => scope.length > 0);
}

function rollout(
  source: RoomState,
  snapshots: readonly PendingBoard[],
  now: number,
  decision: CenterScanDecision,
  option: CenterScanOption | undefined,
  rolloutSeed: string
): number {
  const { seat } = decision;
  const room: RoomState = {
    ...source,
    board: deepClone(source.board),
    aiCooldowns: source.aiCooldowns.slice(),
    hands: deepClone(source.hands),
    handUpdateVersions: source.handUpdateVersions.slice(),
    aiPileKnowledge: source.aiPileKnowledge.map((piles) => piles.slice()),
    aiCenterRetargetPauses: source.aiCenterRetargetPauses.slice(),
    roundSnapshots: [],
    stuckPlayerIndices: source.stuckPlayerIndices.slice(),
  };
  const pending = snapshots.slice();
  cloneAICursorVisibility(source, room);
  // Carry every bot's memory forward so rival decisions and pending looks remain active.
  const actorAttention = cloneRoomAICenterAttention(source, room, seat);
  assert(actorAttention);
  const timeDivisor = room.aiSpeed * room.timescale;
  if (option) {
    actorAttention.beginScan(option);
    room.aiCooldowns[seat] = now + option.cost / timeDivisor;
  }
  const end = now + rolloutMotorMs / timeDivisor;
  const originalScan = scan.chooseCenterScan;
  const originalExecute = movement.executeMove;
  const originalRandom = Math.random;
  const seatRandom = room.board.players.map((_, index) => createSeededRandom(`${rolloutSeed}:seat:${index}`));
  const defaultRandom = createSeededRandom(rolloutSeed);
  let actingSeat = -1;
  let previousValue = progress(room.board, seat);
  let discountedReturn = 0;
  try {
    // Match motor jitter per seat across options even when the scan shifts turn order.
    Math.random = () => (seatRandom[actingSeat] ?? defaultRandom)();
    scan.chooseCenterScan = () => undefined;
    movement.executeMove = (...args) => {
      if (args[3]) actingSeat = args[1];
      return originalExecute(...args);
    };
    while (!isGameOver(room.board)) {
      const next = Math.max(now, Math.min(...room.aiCooldowns));
      if (next > end) break;
      const result = advance(room, pending, next);
      if (result.actions.length || result.hasUpdate) {
        const value = progress(room.board, seat);
        // A scan pays for information with time. Earlier scoring is worth more
        // even when both alternatives eventually make the same play.
        const discount = Math.exp(-(next - now) * timeDivisor / rolloutMotorMs);
        discountedReturn += discount * (value - previousValue);
        previousValue = value;
      }
    }
  } finally {
    movement.executeMove = originalExecute;
    scan.chooseCenterScan = originalScan;
    Math.random = originalRandom;
  }

  return discountedReturn;
}

function progress(board: BoardState, seat: number): number {
  const points = board.players.map(getCurrentPointsFromCards);
  const rivalPoints = points.filter((_, index) => index !== seat);
  const remaining = board.players[seat].pounceDeck.length;
  const terminal = remaining === 0 ? 2 : isGameOver(board) ? -2 : 0;
  return points[seat] - mean(rivalPoints) - 0.5 * remaining + terminal;
}

function advance(room: RoomState, pending: PendingBoard[], now: number) {
  while (pending.length && pending[0].time <= now) {
    const { time, board } = pending.shift()!;
    publishAIReactionBoard(room, board, time);
  }
  const result = tickRoom(room, now);
  if (result.hasUpdate || result.actions.some(({ move }) => move.type !== "wait")) {
    room.revision++;
    pending.push({ time: now + getReactionDelay(room), board: deepClone(room.board) });
  }
  return result;
}

function fitAdvantage(examples: readonly Example[], prior: readonly number[]): number[] {
  const size = CENTER_SCAN_FEATURE_NAMES.length;
  const matrix = Array.from({ length: size }, () => Array<number>(size + 1).fill(0));
  function addObservation(features: readonly number[], advantage: number, weight: number) {
    assert.equal(features.length, size);
    features.forEach((x, row) => {
      features.forEach((y, column) => { matrix[row][column] += weight * x * y; });
      matrix[row][size] += weight * x * advantage;
    });
  }
  for (const example of examples) {
    const weight = 1 / example.options.length;
    for (const { features, advantage } of example.options) {
      addObservation(features, advantage, weight);
    }
    if (example.hasMotion) {
      const [first, second] = example.options.filter(({ kind }) => kind === "pile");
      if (first && second) addObservation(
        first.features.map((value, index) => value - second.features[index]),
        first.advantage - second.advantage,
        weight
      );
    }
  }
  // Shrink noisy directional coefficients toward those of the live-tested prior.
  for (let row = 1; row < size; row++) {
    const name = CENTER_SCAN_FEATURE_NAMES[row];
    const hasDirectionalPrior = name === "activity" || name === "maxActivity" || name === "pounceActivity";
    const penalty = examples.length * (hasDirectionalPrior ? 0.02 : 0.003);
    matrix[row][row] += penalty;
    if (hasDirectionalPrior) matrix[row][size] += penalty * prior[row];
  }
  for (let pivot = 0; pivot < size; pivot++) {
    const row = matrix[pivot];
    const scale = row[pivot];
    assert(Math.abs(scale) > 1e-12);
    for (let column = pivot; column <= size; column++) row[column] /= scale;
    for (let index = 0; index < size; index++) {
      if (index === pivot) continue;
      const other = matrix[index];
      const factor = other[pivot];
      for (let column = pivot; column <= size; column++) other[column] -= factor * row[column];
    }
  }
  return matrix.map((row) => row[size]);
}

function evaluate(examples: readonly Example[], weights: readonly number[]) {
  return {
    ...summarizeChoices(examples, weights),
    quiet: summarizeChoices(examples.filter(({ hasMotion }) => !hasMotion), weights),
    motion: summarizeChoices(examples.filter(({ hasMotion }) => hasMotion), weights),
  };
}

function summarizeChoices(examples: readonly Example[], weights: readonly number[]) {
  const chosen = { play: 0, pile: 0, targeted: 0, full: 0 };
  const oracle = { play: 0, pile: 0, targeted: 0, full: 0 };
  const advantages: number[] = [];
  for (const { options } of examples) {
    const choice = bestPositive(options.map(({ features }) => score(features, weights)));
    const oracleChoice = bestPositive(options.map(({ advantage }) => advantage));
    chosen[options[choice]?.kind ?? "play"]++;
    oracle[options[oracleChoice]?.kind ?? "play"]++;
    advantages.push(options[choice]?.advantage ?? 0);
  }
  return { decisions: examples.length, chosen, oracle, advantageOverAlwaysPlaying: advantages.length ? mean(advantages) : null };
}

function calibrateScanThreshold(examples: readonly Example[], weights: readonly number[], quietScanLimit: number): number {
  const choices = examples.flatMap(({ hasMotion, options }) => {
    const values = options.map(({ features }) => score(features, weights));
    const choice = bestPositive(values);
    return choice < 0 ? [] : [{ value: values[choice], advantage: options[choice].advantage, hasMotion }];
  }).sort((left, right) => right.value - left.value);
  let bestReturn = 0;
  let bestThreshold = choices[0]?.value ?? 0;
  let totalReturn = 0;
  let quietScans = 0;
  for (let index = 0; index < choices.length; index++) {
    const choice = choices[index];
    const nextValue = choices[index + 1]?.value ?? 0;
    totalReturn += choice.advantage;
    if (!choice.hasMotion) quietScans++;
    if (quietScans <= quietScanLimit && choice.value > nextValue && totalReturn > bestReturn) {
      bestReturn = totalReturn;
      bestThreshold = (choice.value + nextValue) / 2;
    }
  }
  return bestThreshold;
}

function score(features: readonly number[], weights: readonly number[]): number {
  return features.reduce((sum, value, index) => sum + value * weights[index], 0);
}

function bestPositive(values: readonly number[]): number {
  return values.reduce((best, value, index) => value > (values[best] ?? 0) ? index : best, -1);
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
