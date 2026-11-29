import {
  ACTION_RANKING_FEATURE_NAMES,
  enumerateActionRankingCandidates,
  type ActionRankingCandidate,
  type ActionRankingFeatureName,
  type ActionRankingOptions,
} from "./ActionRankingPolicy";
import type { BoardState } from "./GameUtils";
import type { Move } from "./MoveHandler";
import type {
  ActionRankingImitationCandidate,
  ActionRankingImitationExample,
} from "./ActionRankingImitation";

export type NeuralActionRankingModelV1 = {
  version: 1;
  featureNames: string[];
  inputSize: number;
  hiddenSize: number;
  inputToHidden: number[][];
  hiddenBias: number[];
  hiddenToOutput: number[];
  outputBias: number;
};

export type NeuralActionRankingModelV2 = {
  version: 2;
  featureNames: string[];
  inputSize: number;
  hiddenLayerSizes: number[];
  layerWeights: number[][][];
  layerBiases: number[][];
  outputWeights: number[];
  outputBias: number;
};

export type NeuralActionRankingModelV3 = {
  version: 3;
  featureNames: string[];
  inputSize: number;
  hiddenLayerSizes: number[];
  layerWeights: number[][][];
  layerBiases: number[][];
  outputWeights: number[];
  outputBias: number;
  recurrentStateSize: number;
  recurrentInputWeights: number[][];
  recurrentStateWeights: number[][];
  recurrentBiases: number[];
  memoryFeatureOutputWeights: number[][];
};

export type NeuralActionRankingModel =
  | NeuralActionRankingModelV1
  | NeuralActionRankingModelV2
  | NeuralActionRankingModelV3;

export type ActionRankingPrediction = {
  candidate: ActionRankingCandidate;
  score: number;
  probability: number;
};

export type ImitationTrainingOptions = {
  epochs?: number;
  learningRate?: number;
  l2?: number;
  shuffleSeed?: string;
  equivalentTargets?: boolean;
  trainableLayers?: TrainableLayerMode;
};

export type ImitationTrainingStats = {
  epochs: number;
  examples: number;
  updates: number;
  averageLoss: number;
  accuracy: number;
  pairs?: number;
  averagePairReturnGap?: number;
  averagePairWeight?: number;
};

export type TrainableLayerMode = "all" | "output" | "memory";

export type RewardTargetTrainingOptions = ImitationTrainingOptions & {
  targetTemperature?: number;
};

export type PairwiseFeatureMode = "raw" | "delta" | "tactical";

export type PreferenceTrainingOptions = ImitationTrainingOptions & {
  minReturnGap?: number;
  maxPairsPerExample?: number;
  temperature?: number;
  preferenceScope?: "all" | "behavior";
  targetMargin?: number;
  pairWeightMode?: "uniform" | "return_gap";
  pairWeightScale?: number;
  pairWeightMax?: number;
  featureMode?: PairwiseFeatureMode;
  stopMargin?: number;
};

export type ValueRegressionTrainingOptions = ImitationTrainingOptions & {
  centerTargets?: boolean;
  targetScale?: number;
  targetMode?: "absolute" | "residual";
  huberDelta?: number;
};

type ForwardPass = {
  layerInputs: number[][];
  activations: number[][];
  score: number;
};

type ScoreGradientInput = {
  modelFeatures: number[];
  forward: ForwardPass;
  dScore: number;
};

type RecurrentTrainingStep = {
  previousMemoryState: number[];
  selectedFeatureInputs: number[];
  currentMemoryState: number[];
};

type RecurrentTrainingContext = {
  currentMemoryState: number[];
  steps: RecurrentTrainingStep[];
};

export type NeuralPolicyGradientAccumulator = {
  outputWeights: number[];
  outputBias: number;
  memoryFeatureOutputWeights: number[][];
  layerWeights: number[][][];
  layerBiases: number[][];
  recurrentInputWeights: number[][];
  recurrentStateWeights: number[][];
  recurrentBiases: number[];
  updateCount: number;
};

export type RecurrentMemoryStep = {
  previousMemoryState: readonly number[];
  selectedFeatures: readonly number[];
};

export type RecurrentMemoryTransition = RecurrentMemoryStep & {
  steps?: readonly RecurrentMemoryStep[];
};

export type ClippedPolicyGradientBatchUpdate = {
  candidates: readonly Pick<ActionRankingCandidate, "features">[];
  selectedCandidateIndex: number;
  advantage: number;
  oldProbability?: number;
  memoryState?: readonly number[];
  recurrentMemoryTransition?: RecurrentMemoryTransition;
};

export type ClippedPolicyGradientSequenceStep = {
  candidates: readonly Pick<ActionRankingCandidate, "features">[];
  selectedCandidateIndex: number;
  advantage: number;
  oldProbability?: number;
};

export type ClippedPolicyGradientSequenceUpdate = {
  initialMemoryState?: readonly number[];
  steps: readonly ClippedPolicyGradientSequenceStep[];
};

export type ClippedPolicyGradientBatchStats = {
  appliedUpdates: number;
  gradientBatches: number;
  clippedUpdates: number;
  measuredUpdates: number;
  averageEntropy: number;
  averageApproximateKl: number;
  clippedUpdateRate: number;
};

export type ClippedPolicyGradientBatchGradient = ClippedPolicyGradientBatchStats & {
  gradient: NeuralPolicyGradientAccumulator;
};

export type NeuralPolicyGradientApplyOptions = {
  memoryInputGradientScale?: number;
  recurrentGradientScale?: number;
};

const DEFAULT_HIDDEN_LAYER_SIZES = [48];
const DEFAULT_LEARNING_RATE = 0.02;
const FEATURE_COUNT_BEFORE_PREMOVE_CUES = ACTION_RANKING_FEATURE_NAMES.indexOf("opponent.playablePredecessorExposedCount");

export class NeuralActionRankingPolicy {
  private model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3;
  private featureInputIndices: number[];

  constructor(model?: NeuralActionRankingModel) {
    this.model = model
      ? alignModelToCurrentFeatures(toCurrentModelVersion(model))
      : createNeuralActionRankingModel();
    assertModelShape(this.model);
    this.featureInputIndices = getFeatureInputIndices(this.model.featureNames);
  }

  static create(
    options: {
      hiddenSize?: number;
      hiddenLayerSizes?: readonly number[];
      recurrentStateSize?: number;
      seed?: string;
    } = {}
  ) {
    return new NeuralActionRankingPolicy(
      createNeuralActionRankingModel(
        options.hiddenLayerSizes ?? options.hiddenSize,
        options.seed,
        options.recurrentStateSize
      )
    );
  }

  getModel(): NeuralActionRankingModel {
    return cloneModel(this.model);
  }

  rankCandidates(
    candidates: readonly ActionRankingCandidate[],
    temperature = 1,
    memoryState?: readonly number[]
  ): ActionRankingPrediction[] {
    if (candidates.length === 0) {
      return [];
    }

    const scores = candidates.map((candidate) =>
      this.scoreFeatures(candidate.features, memoryState)
    );
    const probabilities = softmax(scores, temperature);
    return candidates
      .map((candidate, index) => ({
        candidate,
        score: scores[index],
        probability: probabilities[index],
      }))
      .sort((a, b) => b.score - a.score);
  }

  chooseMove(
    board: BoardState,
    playerIndex: number,
    options: {
      temperature?: number;
      random?: () => number;
      sample?: boolean;
      actionOptions?: ActionRankingOptions;
      memoryState?: readonly number[];
    } = {}
  ): Move | undefined {
    const candidates = enumerateActionRankingCandidates(
      board,
      playerIndex,
      options.actionOptions
    );
    const selected = this.chooseCandidate(candidates, options);
    return selected?.move;
  }

  chooseCandidate(
    candidates: readonly ActionRankingCandidate[],
    options: {
      temperature?: number;
      random?: () => number;
      sample?: boolean;
      memoryState?: readonly number[];
    } = {}
  ): ActionRankingCandidate | undefined {
    if (candidates.length === 0) {
      return;
    }

    const scores = candidates.map((candidate) =>
      this.scoreFeatures(candidate.features, options.memoryState)
    );
    if (!options.sample) {
      return candidates[getBestIndex(scores)];
    }

    const probabilities = softmax(scores, options.temperature ?? 1);
    return candidates[sampleIndex(probabilities, options.random ?? Math.random)];
  }

  chooseCandidateWithMemory(
    candidates: readonly ActionRankingCandidate[],
    memoryState: readonly number[],
    options: { temperature?: number; random?: () => number; sample?: boolean } = {}
  ): { candidate: ActionRankingCandidate; memoryState: number[] } | undefined {
    const candidate = this.chooseCandidate(candidates, {
      ...options,
      memoryState,
    });
    if (!candidate) {
      return;
    }
    return {
      candidate,
      memoryState: this.advanceMemoryState(memoryState, candidate.features),
    };
  }

  scoreFeatures(
    features: readonly number[],
    memoryState?: readonly number[]
  ): number {
    return this.forward(this.prepareFeatures(features, memoryState)).score;
  }

  getRecurrentStateSize(): number {
    return getModelRecurrentStateSize(this.model);
  }

  createInitialMemoryState(): number[] {
    return Array.from({ length: this.getRecurrentStateSize() }, () => 0);
  }

  advanceMemoryState(
    memoryState: readonly number[],
    selectedFeatures: readonly number[]
  ): number[] {
    if (!isRecurrentModel(this.model)) {
      return [];
    }
    const featureInputs = this.prepareFeatureInputs(selectedFeatures);
    const previousState = normalizeMemoryState(
      memoryState,
      this.model.recurrentStateSize
    );
    return this.computeRecurrentMemoryState(previousState, featureInputs);
  }

  private computeRecurrentMemoryState(
    previousState: readonly number[],
    featureInputs: readonly number[]
  ): number[] {
    if (!isRecurrentModel(this.model)) {
      return [];
    }
    const model = this.model;
    return model.recurrentBiases.map((bias, stateIndex) => {
      const featureInput = model.recurrentInputWeights[stateIndex].reduce(
        (sum, weight, inputIndex) => sum + weight * featureInputs[inputIndex],
        0
      );
      const stateInput = model.recurrentStateWeights[stateIndex].reduce(
        (sum, weight, inputIndex) => sum + weight * previousState[inputIndex],
        0
      );
      return Math.tanh(bias + featureInput + stateInput);
    });
  }

  private getRecurrentTrainingContext(
    update: ClippedPolicyGradientBatchUpdate
  ): RecurrentTrainingContext | undefined {
    if (!isRecurrentModel(this.model) || !update.recurrentMemoryTransition) {
      return;
    }
    const rawSteps =
      update.recurrentMemoryTransition.steps &&
      update.recurrentMemoryTransition.steps.length > 0
        ? update.recurrentMemoryTransition.steps
        : [update.recurrentMemoryTransition];
    const steps: RecurrentTrainingStep[] = [];
    let previousMemoryState = normalizeMemoryState(
      rawSteps[0]?.previousMemoryState,
      this.model.recurrentStateSize
    );

    rawSteps.forEach((step) => {
      const selectedFeatureInputs = this.prepareFeatureInputs(
        step.selectedFeatures
      );
      const currentMemoryState = this.computeRecurrentMemoryState(
        previousMemoryState,
        selectedFeatureInputs
      );
      steps.push({
        previousMemoryState,
        selectedFeatureInputs,
        currentMemoryState,
      });
      previousMemoryState = currentMemoryState;
    });

    if (steps.length === 0) {
      return;
    }
    return {
      currentMemoryState: steps[steps.length - 1].currentMemoryState,
      steps,
    };
  }

  trainImitation(
    examples: readonly ActionRankingImitationExample[],
    options: ImitationTrainingOptions = {}
  ): ImitationTrainingStats {
    const epochs = Math.max(1, Math.floor(options.epochs ?? 1));
    const learningRate = options.learningRate ?? DEFAULT_LEARNING_RATE;
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const random = createSeededRandom(options.shuffleSeed ?? "imitation");
    let totalLoss = 0;
    let totalExamples = 0;
    let correct = 0;
    let updates = 0;

    for (let epoch = 0; epoch < epochs; epoch++) {
      const shuffled = shuffleCopy(examples, random);
      shuffled.forEach((example) => {
        if (
          example.selectedCandidateIndex == null ||
          example.selectedCandidateIndex < 0 ||
          example.selectedCandidateIndex >= example.candidates.length
        ) {
          return;
        }

        const candidates = example.candidates.map((candidate) => ({
          key: candidate.key,
          equivalenceKey: candidate.equivalenceKey,
          move: candidate.move,
          features: candidate.features,
          immediatePointDelta: candidate.immediatePointDelta,
          immediatePointDifferentialDelta:
            candidate.immediatePointDifferentialDelta,
          endsRound: candidate.endsRound,
        }));
        const scores = candidates.map((candidate) =>
          this.scoreFeatures(candidate.features)
        );
        const probabilities = softmax(scores);
        const targetProbabilities = getImitationTargetProbabilities(
          example,
          options.equivalentTargets ?? false
        );
        totalLoss += targetProbabilities.reduce((sum, target, index) => {
          return sum - target * Math.log(Math.max(1e-12, probabilities[index]));
        }, 0);
        totalExamples += 1;
        if (isImitationPredictionCorrect(example, getBestIndex(scores), options)) {
          correct += 1;
        }

        this.applyDistributionGradient(
          candidates,
          probabilities,
          targetProbabilities,
          learningRate,
          1,
          l2,
          trainableLayers
        );
        updates += 1;
      });
    }

    return {
      epochs,
      examples: totalExamples,
      updates,
      averageLoss: totalExamples === 0 ? 0 : totalLoss / totalExamples,
      accuracy: totalExamples === 0 ? 0 : correct / totalExamples,
    };
  }

  trainPolicyGradient(
    candidates: readonly Pick<ActionRankingCandidate, "features">[],
    selectedCandidateIndex: number,
    advantage: number,
    learningRate: number,
    temperature = 1,
    l2 = 0,
    trainableLayers: TrainableLayerMode = "all"
  ): void {
    if (
      candidates.length === 0 ||
      selectedCandidateIndex < 0 ||
      selectedCandidateIndex >= candidates.length ||
      advantage === 0
    ) {
      return;
    }

    const scores = candidates.map((candidate) =>
      this.scoreFeatures(candidate.features)
    );
    const probabilities = softmax(scores, temperature);
    this.applyListwiseGradient(
      candidates,
      probabilities,
      selectedCandidateIndex,
      learningRate,
      advantage,
      l2,
      trainableLayers
    );
  }

  trainClippedPolicyGradient(
    candidates: readonly Pick<ActionRankingCandidate, "features">[],
    selectedCandidateIndex: number,
    advantage: number,
    oldProbability: number,
    learningRate: number,
    options: {
      temperature?: number;
      clipRatio?: number;
      entropyBonus?: number;
      l2?: number;
      trainableLayers?: TrainableLayerMode;
    } = {}
  ): {
    applied: boolean;
    ratio: number;
    clipped: boolean;
    entropy: number;
    approximateKl: number;
  } {
    if (
      candidates.length === 0 ||
      selectedCandidateIndex < 0 ||
      selectedCandidateIndex >= candidates.length ||
      advantage === 0
    ) {
      return {
        applied: false,
        ratio: 1,
        clipped: false,
        entropy: 0,
        approximateKl: 0,
      };
    }

    const temperature = options.temperature ?? 1;
    const scores = candidates.map((candidate) =>
      this.scoreFeatures(candidate.features)
    );
    const probabilities = softmax(scores, temperature);
    const currentProbability = Math.max(
      1e-12,
      probabilities[selectedCandidateIndex]
    );
    const safeOldProbability = Math.max(1e-12, oldProbability);
    const ratio = currentProbability / safeOldProbability;
    const clipRatio = Math.max(0, options.clipRatio ?? 0.2);
    const upper = 1 + clipRatio;
    const lower = 1 - clipRatio;
    const clipped =
      clipRatio > 0 &&
      ((advantage > 0 && ratio > upper) ||
        (advantage < 0 && ratio < lower));
    const entropy = getEntropy(probabilities);
    const approximateKl =
      Math.log(safeOldProbability) - Math.log(currentProbability);

    if (!clipped) {
      this.applyListwiseGradient(
        candidates,
        probabilities,
        selectedCandidateIndex,
        learningRate,
        advantage * ratio,
        options.l2 ?? 0,
        options.trainableLayers ?? "all"
      );
    }

    const entropyBonus = Math.max(0, options.entropyBonus ?? 0);
    if (entropyBonus > 0) {
      this.applyEntropyGradient(
        candidates,
        probabilities,
        entropy,
        learningRate,
        entropyBonus,
        options.l2 ?? 0,
        options.trainableLayers ?? "all"
      );
    }

    return {
      applied: !clipped || entropyBonus > 0,
      ratio,
      clipped,
      entropy,
      approximateKl,
    };
  }

  trainClippedPolicyGradientBatch(
    updates: readonly ClippedPolicyGradientBatchUpdate[],
    learningRate: number,
    options: {
      temperature?: number;
      clipRatio?: number;
      entropyBonus?: number;
      l2?: number;
      trainableLayers?: TrainableLayerMode;
      miniBatchSize?: number;
      gradientScale?: "sum" | "mean";
      memoryInputGradientScale?: number;
      recurrentGradientScale?: number;
    } = {}
  ): ClippedPolicyGradientBatchStats {
    const temperature = options.temperature ?? 1;
    const clipRatio = Math.max(0, options.clipRatio ?? 0.2);
    const upper = 1 + clipRatio;
    const lower = 1 - clipRatio;
    const entropyBonus = Math.max(0, options.entropyBonus ?? 0);
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const miniBatchSize = Math.max(1, Math.floor(options.miniBatchSize ?? 1));
    const gradientScale = options.gradientScale ?? "sum";
    let appliedUpdates = 0;
    let gradientBatches = 0;
    let clippedUpdates = 0;
    let entropyTotal = 0;
    let approximateKlTotal = 0;
    let measuredUpdates = 0;

    for (
      let batchStart = 0;
      batchStart < updates.length;
      batchStart += miniBatchSize
    ) {
      const batchEnd = Math.min(updates.length, batchStart + miniBatchSize);
      const gradientResult = this.computeClippedPolicyGradientBatchGradient(
        updates.slice(batchStart, batchEnd),
        {
          temperature,
          clipRatio,
          entropyBonus,
          l2,
          trainableLayers,
        }
      );

      if (gradientResult.gradient.updateCount > 0) {
        this.applyGradientAccumulator(
          gradientResult.gradient,
          learningRate,
          gradientScale === "mean" ? gradientResult.gradient.updateCount : 1,
          {
            memoryInputGradientScale: options.memoryInputGradientScale,
            recurrentGradientScale: options.recurrentGradientScale,
          }
        );
        gradientBatches += 1;
      }
      appliedUpdates += gradientResult.appliedUpdates;
      clippedUpdates += gradientResult.clippedUpdates;
      entropyTotal +=
        gradientResult.averageEntropy * gradientResult.measuredUpdates;
      approximateKlTotal +=
        gradientResult.averageApproximateKl * gradientResult.measuredUpdates;
      measuredUpdates += gradientResult.measuredUpdates;
    }

    return {
      appliedUpdates,
      gradientBatches,
      clippedUpdates,
      measuredUpdates,
      averageEntropy: measuredUpdates === 0 ? 0 : entropyTotal / measuredUpdates,
      averageApproximateKl:
        measuredUpdates === 0 ? 0 : approximateKlTotal / measuredUpdates,
      clippedUpdateRate:
        measuredUpdates === 0 ? 0 : clippedUpdates / measuredUpdates,
    };
  }

  computeClippedPolicyGradientBatchGradient(
    updates: readonly ClippedPolicyGradientBatchUpdate[],
    options: {
      temperature?: number;
      clipRatio?: number;
      entropyBonus?: number;
      l2?: number;
      trainableLayers?: TrainableLayerMode;
    } = {}
  ): ClippedPolicyGradientBatchGradient {
    const temperature = options.temperature ?? 1;
    const clipRatio = Math.max(0, options.clipRatio ?? 0.2);
    const upper = 1 + clipRatio;
    const lower = 1 - clipRatio;
    const entropyBonus = Math.max(0, options.entropyBonus ?? 0);
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const accumulator = this.createGradientAccumulator();
    let appliedUpdates = 0;
    let clippedUpdates = 0;
    let entropyTotal = 0;
    let approximateKlTotal = 0;
    let measuredUpdates = 0;

    updates.forEach((update) => {
      if (
        update.candidates.length === 0 ||
        update.selectedCandidateIndex < 0 ||
        update.selectedCandidateIndex >= update.candidates.length ||
        update.advantage === 0
      ) {
        return;
      }

      const recurrentContext = this.getRecurrentTrainingContext(update);
      const memoryState = recurrentContext?.currentMemoryState ?? update.memoryState;
      const memoryGradient = Array.from(
        { length: getModelRecurrentStateSize(this.model) },
        () => 0
      );
      const candidateForwards = update.candidates.map((candidate) => {
        const modelFeatures = this.prepareFeatures(
          candidate.features,
          memoryState
        );
        return {
          modelFeatures,
          forward: this.forward(modelFeatures),
        };
      });
      const scores = candidateForwards.map(({ forward }) => forward.score);
      const probabilities = softmax(scores, temperature);
      const currentProbability = Math.max(
        1e-12,
        probabilities[update.selectedCandidateIndex]
      );
      const safeOldProbability = Math.max(1e-12, update.oldProbability ?? 1);
      const ratio = currentProbability / safeOldProbability;
      const clipped =
        clipRatio > 0 &&
        ((update.advantage > 0 && ratio > upper) ||
          (update.advantage < 0 && ratio < lower));
      const entropy = getEntropy(probabilities);
      const approximateKl =
        Math.log(safeOldProbability) - Math.log(currentProbability);
      let contributedGradient = false;

      if (!clipped) {
        const scale = update.advantage * ratio;
        candidateForwards.forEach((candidateForward, candidateIndex) => {
          const target =
            candidateIndex === update.selectedCandidateIndex ? 1 : 0;
          const dScore = scale * (probabilities[candidateIndex] - target);
          const inputGradients = this.accumulateScoreGradient(
            accumulator,
            candidateForward.modelFeatures,
            candidateForward.forward,
            dScore,
            l2,
            trainableLayers
          );
          addMemoryInputGradients(memoryGradient, inputGradients, this.model);
        });
        contributedGradient = true;
      }

      if (entropyBonus > 0) {
        candidateForwards.forEach((candidateForward, candidateIndex) => {
          const probability = Math.max(
            1e-12,
            probabilities[candidateIndex] ?? 0
          );
          const dScore =
            entropyBonus * probability * (Math.log(probability) + entropy);
          const inputGradients = this.accumulateScoreGradient(
            accumulator,
            candidateForward.modelFeatures,
            candidateForward.forward,
            dScore,
            l2,
            trainableLayers
          );
          addMemoryInputGradients(memoryGradient, inputGradients, this.model);
        });
        contributedGradient = true;
      }

      if (contributedGradient) {
        this.accumulateRecurrentMemoryGradient(
          accumulator,
          recurrentContext,
          memoryGradient,
          l2,
          trainableLayers
        );
        appliedUpdates += 1;
        accumulator.updateCount += 1;
      }
      if (clipped) {
        clippedUpdates += 1;
      }
      entropyTotal += entropy;
      approximateKlTotal += approximateKl;
      measuredUpdates += 1;
    });

    return {
      gradient: accumulator,
      appliedUpdates,
      gradientBatches: accumulator.updateCount > 0 ? 1 : 0,
      clippedUpdates,
      measuredUpdates,
      averageEntropy: measuredUpdates === 0 ? 0 : entropyTotal / measuredUpdates,
      averageApproximateKl:
        measuredUpdates === 0 ? 0 : approximateKlTotal / measuredUpdates,
      clippedUpdateRate:
        measuredUpdates === 0 ? 0 : clippedUpdates / measuredUpdates,
    };
  }

  trainClippedPolicyGradientSequenceBatch(
    sequences: readonly ClippedPolicyGradientSequenceUpdate[],
    learningRate: number,
    options: {
      temperature?: number;
      clipRatio?: number;
      entropyBonus?: number;
      l2?: number;
      trainableLayers?: TrainableLayerMode;
      miniBatchSize?: number;
      gradientScale?: "sum" | "mean";
      memoryInputGradientScale?: number;
      recurrentGradientScale?: number;
    } = {}
  ): ClippedPolicyGradientBatchStats {
    const miniBatchSize = Math.max(1, Math.floor(options.miniBatchSize ?? 1));
    const gradientScale = options.gradientScale ?? "sum";
    let appliedUpdates = 0;
    let gradientBatches = 0;
    let clippedUpdates = 0;
    let entropyTotal = 0;
    let approximateKlTotal = 0;
    let measuredUpdates = 0;
    let sequenceBatch: ClippedPolicyGradientSequenceUpdate[] = [];
    let sequenceBatchSteps = 0;

    const flushBatch = () => {
      if (sequenceBatch.length === 0) {
        return;
      }
      const gradientResult = this.computeClippedPolicyGradientSequenceBatchGradient(
        sequenceBatch,
        options
      );
      if (gradientResult.gradient.updateCount > 0) {
        this.applyGradientAccumulator(
          gradientResult.gradient,
          learningRate,
          gradientScale === "mean" ? gradientResult.gradient.updateCount : 1,
          {
            memoryInputGradientScale: options.memoryInputGradientScale,
            recurrentGradientScale: options.recurrentGradientScale,
          }
        );
        gradientBatches += 1;
      }
      appliedUpdates += gradientResult.appliedUpdates;
      clippedUpdates += gradientResult.clippedUpdates;
      entropyTotal +=
        gradientResult.averageEntropy * gradientResult.measuredUpdates;
      approximateKlTotal +=
        gradientResult.averageApproximateKl * gradientResult.measuredUpdates;
      measuredUpdates += gradientResult.measuredUpdates;
      sequenceBatch = [];
      sequenceBatchSteps = 0;
    };

    sequences.forEach((sequence) => {
      sequenceBatch.push(sequence);
      sequenceBatchSteps += sequence.steps.length;
      if (sequenceBatchSteps >= miniBatchSize) {
        flushBatch();
      }
    });
    flushBatch();

    return {
      appliedUpdates,
      gradientBatches,
      clippedUpdates,
      measuredUpdates,
      averageEntropy: measuredUpdates === 0 ? 0 : entropyTotal / measuredUpdates,
      averageApproximateKl:
        measuredUpdates === 0 ? 0 : approximateKlTotal / measuredUpdates,
      clippedUpdateRate:
        measuredUpdates === 0 ? 0 : clippedUpdates / measuredUpdates,
    };
  }

  computeClippedPolicyGradientSequenceBatchGradient(
    sequences: readonly ClippedPolicyGradientSequenceUpdate[],
    options: {
      temperature?: number;
      clipRatio?: number;
      entropyBonus?: number;
      l2?: number;
      trainableLayers?: TrainableLayerMode;
    } = {}
  ): ClippedPolicyGradientBatchGradient {
    const temperature = options.temperature ?? 1;
    const clipRatio = Math.max(0, options.clipRatio ?? 0.2);
    const upper = 1 + clipRatio;
    const lower = 1 - clipRatio;
    const entropyBonus = Math.max(0, options.entropyBonus ?? 0);
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const recurrentStateSize = getModelRecurrentStateSize(this.model);
    const accumulator = this.createGradientAccumulator();
    let appliedUpdates = 0;
    let clippedUpdates = 0;
    let entropyTotal = 0;
    let approximateKlTotal = 0;
    let measuredUpdates = 0;

    sequences.forEach((sequence) => {
      let memoryState = normalizeMemoryState(
        sequence.initialMemoryState,
        recurrentStateSize
      );
      const forwardSteps: {
        recurrentStep?: RecurrentTrainingStep;
        memoryGradient: number[];
      }[] = [];

      sequence.steps.forEach((step) => {
        const selectedCandidate = step.candidates[step.selectedCandidateIndex];
        const memoryGradient = Array.from(
          { length: recurrentStateSize },
          () => 0
        );
        let recurrentStep: RecurrentTrainingStep | undefined;

        if (selectedCandidate && isRecurrentModel(this.model)) {
          const selectedFeatureInputs = this.prepareFeatureInputs(
            selectedCandidate.features
          );
          recurrentStep = {
            previousMemoryState: memoryState.slice(),
            selectedFeatureInputs,
            currentMemoryState: this.computeRecurrentMemoryState(
              memoryState,
              selectedFeatureInputs
            ),
          };
        }

        if (
          step.candidates.length > 0 &&
          step.selectedCandidateIndex >= 0 &&
          step.selectedCandidateIndex < step.candidates.length &&
          step.advantage !== 0
        ) {
          const candidateForwards = step.candidates.map((candidate) => {
            const modelFeatures = this.prepareFeatures(
              candidate.features,
              memoryState
            );
            return {
              modelFeatures,
              forward: this.forward(modelFeatures),
            };
          });
          const scores = candidateForwards.map(({ forward }) => forward.score);
          const probabilities = softmax(scores, temperature);
          const currentProbability = Math.max(
            1e-12,
            probabilities[step.selectedCandidateIndex]
          );
          const safeOldProbability = Math.max(1e-12, step.oldProbability ?? 1);
          const ratio = currentProbability / safeOldProbability;
          const clipped =
            clipRatio > 0 &&
            ((step.advantage > 0 && ratio > upper) ||
              (step.advantage < 0 && ratio < lower));
          const entropy = getEntropy(probabilities);
          const approximateKl =
            Math.log(safeOldProbability) - Math.log(currentProbability);
          let contributedGradient = false;

          if (!clipped) {
            const scale = step.advantage * ratio;
            candidateForwards.forEach((candidateForward, candidateIndex) => {
              const target =
                candidateIndex === step.selectedCandidateIndex ? 1 : 0;
              const dScore = scale * (probabilities[candidateIndex] - target);
              const inputGradients = this.accumulateScoreGradient(
                accumulator,
                candidateForward.modelFeatures,
                candidateForward.forward,
                dScore,
                l2,
                trainableLayers
              );
              addMemoryInputGradients(
                memoryGradient,
                inputGradients,
                this.model
              );
            });
            contributedGradient = true;
          }

          if (entropyBonus > 0) {
            candidateForwards.forEach((candidateForward, candidateIndex) => {
              const probability = Math.max(
                1e-12,
                probabilities[candidateIndex] ?? 0
              );
              const dScore =
                entropyBonus * probability * (Math.log(probability) + entropy);
              const inputGradients = this.accumulateScoreGradient(
                accumulator,
                candidateForward.modelFeatures,
                candidateForward.forward,
                dScore,
                l2,
                trainableLayers
              );
              addMemoryInputGradients(
                memoryGradient,
                inputGradients,
                this.model
              );
            });
            contributedGradient = true;
          }

          if (contributedGradient) {
            appliedUpdates += 1;
            accumulator.updateCount += 1;
          }
          if (clipped) {
            clippedUpdates += 1;
          }
          entropyTotal += entropy;
          approximateKlTotal += approximateKl;
          measuredUpdates += 1;
        }

        forwardSteps.push({ recurrentStep, memoryGradient });
        memoryState = recurrentStep?.currentMemoryState ?? memoryState;
      });

      if (trainableLayers === "output" || !isRecurrentModel(this.model)) {
        return;
      }

      let stateGradient = Array.from(
        { length: recurrentStateSize },
        () => 0
      );
      for (
        let stepIndex = forwardSteps.length - 1;
        stepIndex >= 0;
        stepIndex--
      ) {
        const step = forwardSteps[stepIndex];
        if (step.recurrentStep) {
          stateGradient = this.accumulateRecurrentStepGradient(
            accumulator,
            step.recurrentStep,
            stateGradient,
            l2
          );
        }
        step.memoryGradient.forEach((gradient, stateIndex) => {
          stateGradient[stateIndex] += gradient;
        });
      }
    });

    return {
      gradient: accumulator,
      appliedUpdates,
      gradientBatches: accumulator.updateCount > 0 ? 1 : 0,
      clippedUpdates,
      measuredUpdates,
      averageEntropy: measuredUpdates === 0 ? 0 : entropyTotal / measuredUpdates,
      averageApproximateKl:
        measuredUpdates === 0 ? 0 : approximateKlTotal / measuredUpdates,
      clippedUpdateRate:
        measuredUpdates === 0 ? 0 : clippedUpdates / measuredUpdates,
    };
  }

  applyPolicyGradientAccumulator(
    accumulator: NeuralPolicyGradientAccumulator,
    learningRate: number,
    divisor: number,
    options: NeuralPolicyGradientApplyOptions = {}
  ): void {
    this.applyGradientAccumulator(accumulator, learningRate, divisor, options);
  }

  trainRewardTargets(
    examples: readonly ActionRankingImitationExample[],
    options: RewardTargetTrainingOptions = {}
  ): ImitationTrainingStats {
    const epochs = Math.max(1, Math.floor(options.epochs ?? 1));
    const learningRate = options.learningRate ?? DEFAULT_LEARNING_RATE;
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const targetTemperature = options.targetTemperature ?? 4;
    const random = createSeededRandom(options.shuffleSeed ?? "reward-targets");
    let totalLoss = 0;
    let totalExamples = 0;
    let correct = 0;
    let updates = 0;

    for (let epoch = 0; epoch < epochs; epoch++) {
      const shuffled = shuffleCopy(examples, random);
      shuffled.forEach((example) => {
        if (
          example.candidates.length === 0 ||
          example.candidates.some(
            (candidate) => getCandidateReturn(candidate) == null
          )
        ) {
          return;
        }

        const candidates = example.candidates.map((candidate) => ({
          key: candidate.key,
          move: candidate.move,
          features: candidate.features,
          immediatePointDelta: candidate.immediatePointDelta,
          immediatePointDifferentialDelta:
            candidate.immediatePointDifferentialDelta,
          endsRound: candidate.endsRound,
        }));
        const targetScores = example.candidates.map(
          (candidate) => getCandidateReturn(candidate) ?? 0
        );
        const targetProbabilities = softmax(targetScores, targetTemperature);
        const scores = candidates.map((candidate) =>
          this.scoreFeatures(candidate.features)
        );
        const probabilities = softmax(scores);
        totalLoss += targetProbabilities.reduce((sum, target, index) => {
          return sum - target * Math.log(Math.max(1e-12, probabilities[index]));
        }, 0);
        totalExamples += 1;
        if (getBestIndex(scores) === getBestIndex(targetScores)) {
          correct += 1;
        }

        this.applyDistributionGradient(
          candidates,
          probabilities,
          targetProbabilities,
          learningRate,
          1,
          l2,
          trainableLayers
        );
        updates += 1;
      });
    }

    return {
      epochs,
      examples: totalExamples,
      updates,
      averageLoss: totalExamples === 0 ? 0 : totalLoss / totalExamples,
      accuracy: totalExamples === 0 ? 0 : correct / totalExamples,
    };
  }

  trainPairwisePreferences(
    examples: readonly ActionRankingImitationExample[],
    options: PreferenceTrainingOptions = {}
  ): ImitationTrainingStats {
    const epochs = Math.max(1, Math.floor(options.epochs ?? 1));
    const learningRate = options.learningRate ?? DEFAULT_LEARNING_RATE;
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const minReturnGap = Math.max(0, options.minReturnGap ?? 1);
    const maxPairsPerExample = Math.max(
      0,
      Math.floor(options.maxPairsPerExample ?? 12)
    );
    const temperature = Math.max(1e-6, options.temperature ?? 1);
    const preferenceScope = options.preferenceScope ?? "all";
    const targetMargin = Math.max(0, options.targetMargin ?? 0);
    const pairWeightMode = options.pairWeightMode ?? "uniform";
    const pairWeightScale = Math.max(
      1e-6,
      options.pairWeightScale ?? Math.max(1, minReturnGap)
    );
    const pairWeightMax = Math.max(0, options.pairWeightMax ?? 1);
    const featureMode = options.featureMode ?? "raw";
    const stopMargin = options.stopMargin ?? -1;
    const hasStopMargin = Number.isFinite(stopMargin) && stopMargin >= 0;
    const random = createSeededRandom(options.shuffleSeed ?? "preferences");
    let totalLoss = 0;
    let totalExamples = 0;
    let correct = 0;
    let updates = 0;
    let returnGapTotal = 0;
    let pairWeightTotal = 0;

    for (let epoch = 0; epoch < epochs; epoch++) {
      const shuffled = shuffleCopy(examples, random);
      shuffled.forEach((example) => {
        const pairs = getPreferencePairs(
          example,
          minReturnGap,
          maxPairsPerExample,
          random,
          preferenceScope
        );
        if (pairs.length === 0) {
          return;
        }

        totalExamples += 1;
        pairs.forEach((pair) => {
          const winner = example.candidates[pair.winnerIndex];
          const loser = example.candidates[pair.loserIndex];
          const pairWeight = getPreferencePairWeight(pair.returnGap, {
            mode: pairWeightMode,
            scale: pairWeightScale,
            max: pairWeightMax,
          });
          if (pairWeight <= 0) {
            return;
          }

          const winnerScore = this.scoreFeatures(winner.features);
          const loserScore = this.scoreFeatures(loser.features);
          const margin = (winnerScore - loserScore) / temperature;
          if (hasStopMargin && margin >= stopMargin) {
            if (winnerScore > loserScore) {
              correct += 1;
            }
            return;
          }
          const marginError = targetMargin - margin;
          const mistakeProbability = sigmoid(marginError);
          totalLoss += pairWeight * softplus(marginError);
          returnGapTotal += pair.returnGap;
          pairWeightTotal += pairWeight;
          if (winnerScore > loserScore) {
            correct += 1;
          }

          const effectiveLearningRate = learningRate * pairWeight;
          const [winnerTrainingFeatures, loserTrainingFeatures] =
            getPairwiseTrainingFeatures(winner, loser, featureMode);
          this.applyScoreGradient(
            winnerTrainingFeatures,
            -mistakeProbability / temperature,
            effectiveLearningRate,
            l2,
            trainableLayers
          );
          this.applyScoreGradient(
            loserTrainingFeatures,
            mistakeProbability / temperature,
            effectiveLearningRate,
            l2,
            trainableLayers
          );
          updates += 1;
        });
      });
    }

    return {
      epochs,
      examples: totalExamples,
      updates,
      averageLoss: updates === 0 ? 0 : totalLoss / updates,
      accuracy: updates === 0 ? 0 : correct / updates,
      pairs: updates,
      averagePairReturnGap: updates === 0 ? 0 : returnGapTotal / updates,
      averagePairWeight: updates === 0 ? 0 : pairWeightTotal / updates,
    };
  }

  trainValueRegression(
    examples: readonly ActionRankingImitationExample[],
    options: ValueRegressionTrainingOptions = {}
  ): ImitationTrainingStats {
    const epochs = Math.max(1, Math.floor(options.epochs ?? 1));
    const learningRate = options.learningRate ?? DEFAULT_LEARNING_RATE;
    const l2 = options.l2 ?? 0;
    const trainableLayers = options.trainableLayers ?? "all";
    const targetScale = Math.max(1e-6, options.targetScale ?? 4);
    const targetMode = options.targetMode ?? "absolute";
    const anchorPolicy =
      targetMode === "residual"
        ? new NeuralActionRankingPolicy(this.getModel())
        : null;
    const huberDelta = Math.max(0, options.huberDelta ?? 0);
    const centerTargets = options.centerTargets ?? true;
    const random = createSeededRandom(options.shuffleSeed ?? "value-regression");
    let totalLoss = 0;
    let totalExamples = 0;
    let correct = 0;
    let updates = 0;

    for (let epoch = 0; epoch < epochs; epoch++) {
      const shuffled = shuffleCopy(examples, random);
      shuffled.forEach((example) => {
        const returns = example.candidates.map(
          (candidate) => getCandidateReturn(candidate)
        );
        if (
          example.candidates.length === 0 ||
          returns.some((value) => value == null)
        ) {
          return;
        }

        const numericReturns = returns as number[];
        const center =
          centerTargets && numericReturns.length > 0
            ? mean(numericReturns)
            : 0;
        const targets = numericReturns.map(
          (value, candidateIndex) =>
            (anchorPolicy == null
              ? 0
              : anchorPolicy.scoreFeatures(
                  example.candidates[candidateIndex].features
                )) +
            (value - center) / targetScale
        );
        const scores = example.candidates.map((candidate) =>
          this.scoreFeatures(candidate.features)
        );
        totalExamples += 1;
        if (getBestIndex(scores) === getBestIndex(numericReturns)) {
          correct += 1;
        }

        example.candidates.forEach((candidate, candidateIndex) => {
          const error = scores[candidateIndex] - targets[candidateIndex];
          totalLoss += getRegressionLoss(error, huberDelta);
          this.applyScoreGradient(
            candidate.features,
            getRegressionGradient(error, huberDelta),
            learningRate,
            l2,
            trainableLayers
          );
          updates += 1;
        });
      });
    }

    return {
      epochs,
      examples: totalExamples,
      updates,
      averageLoss: updates === 0 ? 0 : totalLoss / updates,
      accuracy: totalExamples === 0 ? 0 : correct / totalExamples,
    };
  }

  private applyListwiseGradient(
    candidates: readonly Pick<ActionRankingCandidate, "features">[],
    probabilities: readonly number[],
    selectedCandidateIndex: number,
    learningRate: number,
    scale: number,
    l2: number,
    trainableLayers: TrainableLayerMode
  ): void {
    candidates.forEach((candidate, candidateIndex) => {
      const target = candidateIndex === selectedCandidateIndex ? 1 : 0;
      const dScore = scale * (probabilities[candidateIndex] - target);
      this.applyScoreGradient(
        candidate.features,
        dScore,
        learningRate,
        l2,
        trainableLayers
      );
    });
  }

  private applyDistributionGradient(
    candidates: readonly Pick<ActionRankingCandidate, "features">[],
    probabilities: readonly number[],
    targets: readonly number[],
    learningRate: number,
    scale: number,
    l2: number,
    trainableLayers: TrainableLayerMode
  ): void {
    candidates.forEach((candidate, candidateIndex) => {
      const dScore =
        scale * (probabilities[candidateIndex] - targets[candidateIndex]);
      this.applyScoreGradient(
        candidate.features,
        dScore,
        learningRate,
        l2,
        trainableLayers
      );
    });
  }

  private applyEntropyGradient(
    candidates: readonly Pick<ActionRankingCandidate, "features">[],
    probabilities: readonly number[],
    entropy: number,
    learningRate: number,
    entropyBonus: number,
    l2: number,
    trainableLayers: TrainableLayerMode
  ): void {
    candidates.forEach((candidate, candidateIndex) => {
      const probability = Math.max(1e-12, probabilities[candidateIndex] ?? 0);
      const dScore = entropyBonus * probability * (Math.log(probability) + entropy);
      this.applyScoreGradient(
        candidate.features,
        dScore,
        learningRate,
        l2,
        trainableLayers
      );
    });
  }

  private createGradientAccumulator(): NeuralPolicyGradientAccumulator {
    const recurrentStateSize = getModelRecurrentStateSize(this.model);
    return {
      outputWeights: Array.from(
        { length: this.model.outputWeights.length },
        () => 0
      ),
      outputBias: 0,
      memoryFeatureOutputWeights: Array.from(
        { length: recurrentStateSize },
        () => Array.from({ length: this.model.featureNames.length }, () => 0)
      ),
      layerWeights: this.model.layerWeights.map((layer) =>
        layer.map((weights) => Array.from({ length: weights.length }, () => 0))
      ),
      layerBiases: this.model.layerBiases.map((biases) =>
        Array.from({ length: biases.length }, () => 0)
      ),
      recurrentInputWeights: Array.from({ length: recurrentStateSize }, () =>
        Array.from({ length: this.model.featureNames.length }, () => 0)
      ),
      recurrentStateWeights: Array.from({ length: recurrentStateSize }, () =>
        Array.from({ length: recurrentStateSize }, () => 0)
      ),
      recurrentBiases: Array.from({ length: recurrentStateSize }, () => 0),
      updateCount: 0,
    };
  }

  private accumulateScoreGradient(
    accumulator: NeuralPolicyGradientAccumulator,
    modelFeatures: readonly number[],
    forward: ForwardPass,
    dScore: number,
    l2: number,
    trainableLayers: TrainableLayerMode = "all"
  ): number[] {
    const lastActivation = forward.activations[forward.activations.length - 1];
    const trainOutputLayer = trainableLayers !== "memory";

    if (trainOutputLayer) {
      for (
        let outputIndex = 0;
        outputIndex < this.model.outputWeights.length;
        outputIndex++
      ) {
        accumulator.outputWeights[outputIndex] +=
          dScore * lastActivation[outputIndex] +
          l2 * this.model.outputWeights[outputIndex];
      }
      accumulator.outputBias += dScore;
    }

    if (isRecurrentModel(this.model)) {
      const model = this.model;
      const memoryOffset = model.featureNames.length;
      const featureValues = modelFeatures.slice(0, model.featureNames.length);
      for (
        let stateIndex = 0;
        stateIndex < model.recurrentStateSize;
        stateIndex++
      ) {
        const memoryValue = modelFeatures[memoryOffset + stateIndex] ?? 0;
        featureValues.forEach((featureValue, featureIndex) => {
          accumulator.memoryFeatureOutputWeights[stateIndex][featureIndex] +=
            dScore * memoryValue * featureValue +
            l2 * model.memoryFeatureOutputWeights[stateIndex][featureIndex];
        });
      }
    }

    if (trainableLayers === "output") {
      return Array.from({ length: modelFeatures.length }, () => 0);
    }

    if (trainableLayers === "memory") {
      const inputGradients = Array.from(
        { length: modelFeatures.length },
        () => 0
      );
      addMemoryFeatureOutputInputGradients(
        inputGradients,
        modelFeatures,
        dScore,
        this.model
      );
      return inputGradients;
    }

    const scoreGradient: ScoreGradientInput = {
      modelFeatures: modelFeatures.slice(),
      forward,
      dScore,
    };
    const deltas = this.getHiddenLayerDeltas(scoreGradient);
    const inputGradients = Array.from(
      { length: scoreGradient.modelFeatures.length },
      () => 0
    );
    const firstLayerWeights = this.model.layerWeights[0] ?? [];
    (deltas[0] ?? []).forEach((delta, hiddenIndex) => {
      firstLayerWeights[hiddenIndex]?.forEach((weight, inputIndex) => {
        inputGradients[inputIndex] += delta * weight;
      });
    });
    addMemoryFeatureOutputInputGradients(
      inputGradients,
      modelFeatures,
      dScore,
      this.model
    );

    for (
      let layerIndex = 0;
      layerIndex < this.model.hiddenLayerSizes.length;
      layerIndex++
    ) {
      const previousActivation =
        layerIndex === 0
          ? scoreGradient.modelFeatures
          : forward.activations[layerIndex - 1];
      for (
        let hiddenIndex = 0;
        hiddenIndex < this.model.hiddenLayerSizes[layerIndex];
        hiddenIndex++
      ) {
        const delta = deltas[layerIndex][hiddenIndex];
        for (
          let inputIndex = 0;
          inputIndex < previousActivation.length;
          inputIndex++
        ) {
          accumulator.layerWeights[layerIndex][hiddenIndex][inputIndex] +=
            delta * previousActivation[inputIndex] +
            l2 * this.model.layerWeights[layerIndex][hiddenIndex][inputIndex];
        }
        accumulator.layerBiases[layerIndex][hiddenIndex] += delta;
      }
    }

    return inputGradients;
  }

  private accumulateRecurrentMemoryGradient(
    accumulator: NeuralPolicyGradientAccumulator,
    context: RecurrentTrainingContext | undefined,
    memoryGradient: readonly number[],
    l2: number,
    trainableLayers: TrainableLayerMode
  ): void {
    const model = this.model;
    if (trainableLayers === "output" || !context || !isRecurrentModel(model)) {
      return;
    }

    let stateGradient = Array.from(
      { length: model.recurrentStateSize },
      (_, stateIndex) => memoryGradient[stateIndex] ?? 0
    );

    for (let stepIndex = context.steps.length - 1; stepIndex >= 0; stepIndex--) {
      stateGradient = this.accumulateRecurrentStepGradient(
        accumulator,
        context.steps[stepIndex],
        stateGradient,
        l2
      );
    }
  }

  private accumulateRecurrentStepGradient(
    accumulator: NeuralPolicyGradientAccumulator,
    step: RecurrentTrainingStep,
    stateGradient: readonly number[],
    l2: number
  ): number[] {
    const model = this.model;
    if (!isRecurrentModel(model)) {
      return [];
    }
    const previousStateGradient = Array.from(
      { length: model.recurrentStateSize },
      () => 0
    );

    step.currentMemoryState.forEach((memoryValue, stateIndex) => {
      const dMemory = stateGradient[stateIndex] ?? 0;
      if (dMemory === 0) {
        return;
      }
      const dPreActivation = dMemory * (1 - memoryValue * memoryValue);
      accumulator.recurrentBiases[stateIndex] += dPreActivation;

      step.selectedFeatureInputs.forEach((featureValue, inputIndex) => {
        accumulator.recurrentInputWeights[stateIndex][inputIndex] +=
          dPreActivation * featureValue +
          l2 * model.recurrentInputWeights[stateIndex][inputIndex];
      });
      step.previousMemoryState.forEach((stateValue, inputIndex) => {
        accumulator.recurrentStateWeights[stateIndex][inputIndex] +=
          dPreActivation * stateValue +
          l2 * model.recurrentStateWeights[stateIndex][inputIndex];
        previousStateGradient[inputIndex] +=
          dPreActivation * model.recurrentStateWeights[stateIndex][inputIndex];
      });
    });

    return previousStateGradient;
  }

  private applyGradientAccumulator(
    accumulator: NeuralPolicyGradientAccumulator,
    learningRate: number,
    divisor: number,
    options: NeuralPolicyGradientApplyOptions = {}
  ): void {
    const scale = learningRate / Math.max(1, divisor);
    const memoryInputGradientScale = getNonNegativeFiniteNumber(
      options.memoryInputGradientScale,
      1
    );
    const recurrentGradientScale = getNonNegativeFiniteNumber(
      options.recurrentGradientScale,
      1
    );

    for (
      let outputIndex = 0;
      outputIndex < this.model.outputWeights.length;
      outputIndex++
    ) {
      this.model.outputWeights[outputIndex] -=
        scale * accumulator.outputWeights[outputIndex];
    }
    this.model.outputBias -= scale * accumulator.outputBias;

    if (isRecurrentModel(this.model)) {
      for (
        let stateIndex = 0;
        stateIndex < this.model.recurrentStateSize;
        stateIndex++
      ) {
        for (
          let featureIndex = 0;
          featureIndex < this.model.featureNames.length;
          featureIndex++
        ) {
          this.model.memoryFeatureOutputWeights[stateIndex][featureIndex] -=
            scale *
            memoryInputGradientScale *
            (accumulator.memoryFeatureOutputWeights[stateIndex]?.[
              featureIndex
            ] ?? 0);
        }
      }
    }

    for (
      let layerIndex = 0;
      layerIndex < this.model.hiddenLayerSizes.length;
      layerIndex++
    ) {
      for (
        let hiddenIndex = 0;
        hiddenIndex < this.model.hiddenLayerSizes[layerIndex];
        hiddenIndex++
      ) {
        for (
          let inputIndex = 0;
          inputIndex <
          this.model.layerWeights[layerIndex][hiddenIndex].length;
          inputIndex++
        ) {
          const inputGradientScale =
            layerIndex === 0 && inputIndex >= this.model.featureNames.length
              ? memoryInputGradientScale
              : 1;
          this.model.layerWeights[layerIndex][hiddenIndex][inputIndex] -=
            scale *
            inputGradientScale *
            accumulator.layerWeights[layerIndex][hiddenIndex][inputIndex];
        }
        this.model.layerBiases[layerIndex][hiddenIndex] -=
          scale * accumulator.layerBiases[layerIndex][hiddenIndex];
      }
    }

    if (isRecurrentModel(this.model)) {
      for (
        let stateIndex = 0;
        stateIndex < this.model.recurrentStateSize;
        stateIndex++
      ) {
        for (
          let inputIndex = 0;
          inputIndex < this.model.recurrentInputWeights[stateIndex].length;
          inputIndex++
        ) {
          this.model.recurrentInputWeights[stateIndex][inputIndex] -=
            scale *
            recurrentGradientScale *
            (accumulator.recurrentInputWeights[stateIndex]?.[inputIndex] ?? 0);
        }
        for (
          let inputIndex = 0;
          inputIndex < this.model.recurrentStateWeights[stateIndex].length;
          inputIndex++
        ) {
          this.model.recurrentStateWeights[stateIndex][inputIndex] -=
            scale *
            recurrentGradientScale *
            (accumulator.recurrentStateWeights[stateIndex]?.[inputIndex] ?? 0);
        }
        this.model.recurrentBiases[stateIndex] -=
          scale *
          recurrentGradientScale *
          (accumulator.recurrentBiases[stateIndex] ?? 0);
      }
    }
  }

  private applyScoreGradient(
    features: readonly number[],
    dScore: number,
    learningRate: number,
    l2: number,
    trainableLayers: TrainableLayerMode = "all"
  ): void {
    const modelFeatures = this.prepareFeatures(features);
    const forward = this.forward(modelFeatures);
    const lastActivation = forward.activations[forward.activations.length - 1];
    const oldOutputWeights = this.model.outputWeights.slice();
    const trainOutputLayer = trainableLayers !== "memory";

    if (trainOutputLayer) {
      for (
        let outputIndex = 0;
        outputIndex < this.model.outputWeights.length;
        outputIndex++
      ) {
        const outputGrad =
          dScore * lastActivation[outputIndex] +
          l2 * this.model.outputWeights[outputIndex];
        this.model.outputWeights[outputIndex] -= learningRate * outputGrad;
      }
      this.model.outputBias -= learningRate * dScore;
    }

    if (trainableLayers === "output" || trainableLayers === "memory") {
      return;
    }

    const deltas = this.getHiddenLayerDeltas(
      {
        modelFeatures,
        forward,
        dScore,
      },
      oldOutputWeights
    );

    for (
      let layerIndex = 0;
      layerIndex < this.model.hiddenLayerSizes.length;
      layerIndex++
    ) {
      const previousActivation =
        layerIndex === 0 ? modelFeatures : forward.activations[layerIndex - 1];
      for (
        let hiddenIndex = 0;
        hiddenIndex < this.model.hiddenLayerSizes[layerIndex];
        hiddenIndex++
      ) {
        const delta = deltas[layerIndex][hiddenIndex];
        for (
          let inputIndex = 0;
          inputIndex < previousActivation.length;
          inputIndex++
        ) {
          const inputGrad =
            delta * previousActivation[inputIndex] +
            l2 * this.model.layerWeights[layerIndex][hiddenIndex][inputIndex];
          this.model.layerWeights[layerIndex][hiddenIndex][inputIndex] -=
            learningRate * inputGrad;
        }
        this.model.layerBiases[layerIndex][hiddenIndex] -= learningRate * delta;
      }
    }
  }

  private getHiddenLayerDeltas(
    scoreGradient: ScoreGradientInput,
    outputWeights = this.model.outputWeights,
    layerWeights = this.model.layerWeights
  ): number[][] {
    const deltas = this.model.hiddenLayerSizes.map((size) =>
      Array.from({ length: size }, () => 0)
    );
    const lastLayerIndex = this.model.hiddenLayerSizes.length - 1;
    for (
      let hiddenIndex = 0;
      hiddenIndex < this.model.hiddenLayerSizes[lastLayerIndex];
      hiddenIndex++
    ) {
      const activation =
        scoreGradient.forward.activations[lastLayerIndex][hiddenIndex];
      deltas[lastLayerIndex][hiddenIndex] =
        scoreGradient.dScore *
        outputWeights[hiddenIndex] *
        (1 - activation * activation);
    }

    for (let layerIndex = lastLayerIndex - 1; layerIndex >= 0; layerIndex--) {
      for (
        let hiddenIndex = 0;
        hiddenIndex < this.model.hiddenLayerSizes[layerIndex];
        hiddenIndex++
      ) {
        const downstream = deltas[layerIndex + 1].reduce(
          (sum, downstreamDelta, downstreamIndex) => {
            return (
              sum +
              downstreamDelta *
                layerWeights[layerIndex + 1][downstreamIndex][hiddenIndex]
            );
          },
          0
        );
        const activation =
          scoreGradient.forward.activations[layerIndex][hiddenIndex];
        deltas[layerIndex][hiddenIndex] =
          downstream * (1 - activation * activation);
      }
    }

    return deltas;
  }

  private forward(features: readonly number[]): ForwardPass {
    if (features.length !== this.model.inputSize) {
      throw new Error(
        `Expected ${this.model.inputSize} features, received ${features.length}`
      );
    }

    const layerInputs: number[][] = [];
    const activations: number[][] = [];
    const nonzeroInputs: number[] = [];
    for (let index = 0; index < features.length; index++) {
      if (features[index] !== 0) {
        nonzeroInputs.push(index);
      }
    }
    let previousActivation = features;

    this.model.layerWeights.forEach((weightsForLayer, layerIndex) => {
      const biases = this.model.layerBiases[layerIndex];
      const raw = new Array<number>(weightsForLayer.length);
      const activation = new Array<number>(weightsForLayer.length);
      const sparse = layerIndex === 0 && nonzeroInputs.length * 2 < features.length;
      for (let hiddenIndex = 0; hiddenIndex < weightsForLayer.length; hiddenIndex++) {
        const weights = weightsForLayer[hiddenIndex];
        let weightedInput = 0;
        if (sparse) {
          for (let index = 0; index < nonzeroInputs.length; index++) {
            const inputIndex = nonzeroInputs[index];
            weightedInput += weights[inputIndex] * features[inputIndex];
          }
        } else {
          for (let inputIndex = 0; inputIndex < weights.length; inputIndex++) {
            weightedInput += weights[inputIndex] * previousActivation[inputIndex];
          }
        }
        const value = biases[hiddenIndex] + weightedInput;
        raw[hiddenIndex] = value;
        activation[hiddenIndex] = Math.tanh(value);
      }
      layerInputs.push(raw);
      activations.push(activation);
      previousActivation = activation;
    });

    const lastActivation = activations[activations.length - 1];
    const score =
      this.model.outputBias +
      lastActivation.reduce((sum, value, hiddenIndex) => {
        return sum + value * this.model.outputWeights[hiddenIndex];
      }, 0) +
      getMemoryFeatureOutputScore(this.model, features);

    return { layerInputs, activations, score };
  }

  private prepareFeatures(
    features: readonly number[],
    memoryState?: readonly number[]
  ): number[] {
    const featureInputs = this.prepareFeatureInputs(features);
    if (!isRecurrentModel(this.model)) {
      return featureInputs;
    }
    return [
      ...featureInputs,
      ...normalizeMemoryState(memoryState, this.model.recurrentStateSize),
    ];
  }

  private prepareFeatureInputs(features: readonly number[]): number[] {
    const padding = ACTION_RANKING_FEATURE_NAMES.length - features.length;
    // Previously recorded examples have no observations for the appended cues.
    if (features.length === FEATURE_COUNT_BEFORE_PREMOVE_CUES) {
      features = features.concat(Array<number>(padding).fill(0));
    } else if (padding !== 0) {
      throw new Error(
        `Expected ${ACTION_RANKING_FEATURE_NAMES.length} features, received ${features.length}`
      );
    }
    return this.featureInputIndices.map((featureIndex) => features[featureIndex]);
  }
}

function getPairwiseTrainingFeatures(
  winner: ActionRankingImitationCandidate,
  loser: ActionRankingImitationCandidate,
  featureMode: PairwiseFeatureMode
): [number[], number[]] {
  if (featureMode === "raw") {
    return [winner.features, loser.features];
  }

  const [winnerDeltaFeatures, loserDeltaFeatures] =
    getPairwiseDeltaTrainingFeatures(winner.features, loser.features);
  if (featureMode === "delta") {
    return [winnerDeltaFeatures, loserDeltaFeatures];
  }

  return [
    getPairwiseTacticalTrainingFeatures(winner, winnerDeltaFeatures),
    shouldSuppressPairwiseLoserFeatures(winner, loser)
      ? loserDeltaFeatures.map(() => 0)
      : getPairwiseTacticalTrainingFeatures(loser, loserDeltaFeatures),
  ];
}

function getPairwiseDeltaTrainingFeatures(
  winnerFeatures: readonly number[],
  loserFeatures: readonly number[]
): [number[], number[]] {
  const winnerTrainingFeatures = winnerFeatures.slice();
  const loserTrainingFeatures = loserFeatures.slice();
  for (
    let featureIndex = 0;
    featureIndex < winnerTrainingFeatures.length &&
    featureIndex < loserTrainingFeatures.length;
    featureIndex++
  ) {
    if (
      Math.abs(winnerTrainingFeatures[featureIndex] - loserTrainingFeatures[featureIndex]) <
      1e-9
    ) {
      winnerTrainingFeatures[featureIndex] = 0;
      loserTrainingFeatures[featureIndex] = 0;
    }
  }
  return [winnerTrainingFeatures, loserTrainingFeatures];
}

function getPairwiseTacticalTrainingFeatures(
  candidate: ActionRankingImitationCandidate,
  features: readonly number[]
): number[] {
  return features.map((value, featureIndex) =>
    isPairwiseTacticalFeature(
      ACTION_RANKING_FEATURE_NAMES[featureIndex],
      candidate
    )
      ? value
      : 0
  );
}

function shouldSuppressPairwiseLoserFeatures(
  winner: ActionRankingImitationCandidate,
  loser: ActionRankingImitationCandidate
): boolean {
  return isCycleLikeMove(winner.move) !== isCycleLikeMove(loser.move);
}

function isPairwiseTacticalFeature(
  featureName: string | undefined,
  candidate: ActionRankingImitationCandidate
): boolean {
  if (!featureName || featureName === "bias") {
    return false;
  }

  const moveType = candidate.move.type;
  if (moveType === "cycle" || moveType === "flip_deck") {
    return (
      featureName.startsWith("cycle.") ||
      featureName.startsWith("own.waste") ||
      featureName === "own.stockFraction" ||
      featureName === "own.wasteFraction" ||
      featureName === "own.playedDeckCardThisCycle"
    );
  }

  if (moveType === "c2s" || moveType === "s2s") {
    return (
      featureName.startsWith("solitaire.") ||
      featureName.startsWith("source.exposed") ||
      featureName === "source.exposesCard" ||
      featureName === "card.canPlaySoon" ||
      featureName === "card.matchesPounceParity" ||
      featureName === "card.pounceConnectorCloseness" ||
      featureName === "card.ownSolitaireDestinationCount" ||
      featureName === "card.ownSolitaireConnectorForPounce" ||
      featureName === "move.clearsPounce" ||
      featureName === "move.immediatePointDelta" ||
      featureName === "move.immediatePointDifferentialDelta"
    );
  }

  if (moveType === "c2c") {
    return (
      featureName.startsWith("center.") ||
      featureName === "card.centerPlayableDestinationCount" ||
      featureName === "move.clearsPounce" ||
      featureName === "move.immediatePointDelta" ||
      featureName === "move.immediatePointDifferentialDelta"
    );
  }

  if (moveType === "premove") {
    return (
      featureName === "move.premove" ||
      featureName.startsWith("premove.") ||
      featureName.startsWith("source.") ||
      featureName === "card.centerDistance" ||
      featureName === "card.canPlaySoon" ||
      featureName === "card.matchesPounceParity" ||
      featureName === "card.pounceConnectorCloseness" ||
      featureName === "card.ownSolitaireDestinationCount" ||
      featureName === "card.ownSolitaireConnectorForPounce" ||
      featureName === "own.pounceCount" ||
      featureName === "own.currentPoints" ||
      featureName === "own.pointDifferential" ||
      featureName === "opponent.minPounceCount" ||
      featureName === "opponent.maxPouncePressure"
    );
  }

  return false;
}

function isCycleLikeMove(move: Move): boolean {
  return move.type === "cycle" || move.type === "flip_deck";
}

function getImitationTargetProbabilities(
  example: ActionRankingImitationExample,
  equivalentTargets: boolean
): number[] {
  if (!equivalentTargets) {
    return example.candidates.map((_, index) =>
      index === example.selectedCandidateIndex ? 1 : 0
    );
  }

  const targetEquivalenceKey =
    example.candidates[example.selectedCandidateIndex!].equivalenceKey;
  const targetCount = Math.max(
    1,
    example.candidates.filter(
      (candidate) => candidate.equivalenceKey === targetEquivalenceKey
    ).length
  );
  return example.candidates.map((candidate) =>
    candidate.equivalenceKey === targetEquivalenceKey ? 1 / targetCount : 0
  );
}

function isImitationPredictionCorrect(
  example: ActionRankingImitationExample,
  predictedIndex: number,
  options: ImitationTrainingOptions
): boolean {
  if (options.equivalentTargets) {
    return (
      example.candidates[predictedIndex].equivalenceKey ===
      example.candidates[example.selectedCandidateIndex!].equivalenceKey
    );
  }
  return predictedIndex === example.selectedCandidateIndex;
}

function getPreferencePairs(
  example: ActionRankingImitationExample,
  minReturnGap: number,
  maxPairsPerExample: number,
  random: () => number,
  preferenceScope: "all" | "behavior"
): { winnerIndex: number; loserIndex: number; returnGap: number }[] {
  if (preferenceScope === "behavior") {
    return getBehaviorPreferencePairs(example, minReturnGap);
  }

  const pairs: { winnerIndex: number; loserIndex: number; returnGap: number }[] =
    [];

  for (let leftIndex = 0; leftIndex < example.candidates.length; leftIndex++) {
    const leftReturn = getCandidateReturn(example.candidates[leftIndex]);
    if (leftReturn == null) {
      continue;
    }

    for (
      let rightIndex = leftIndex + 1;
      rightIndex < example.candidates.length;
      rightIndex++
    ) {
      const rightReturn = getCandidateReturn(example.candidates[rightIndex]);
      if (rightReturn == null) {
        continue;
      }

      const returnGap = Math.abs(leftReturn - rightReturn);
      if (returnGap === 0 || returnGap < minReturnGap) {
        continue;
      }

      pairs.push(
        leftReturn > rightReturn
          ? {
              winnerIndex: leftIndex,
              loserIndex: rightIndex,
              returnGap,
            }
          : {
              winnerIndex: rightIndex,
              loserIndex: leftIndex,
              returnGap,
            }
      );
    }
  }

  pairs.sort((a, b) => b.returnGap - a.returnGap || random() - 0.5);
  return maxPairsPerExample === 0 ? pairs : pairs.slice(0, maxPairsPerExample);
}

function getBehaviorPreferencePairs(
  example: ActionRankingImitationExample,
  minReturnGap: number
): { winnerIndex: number; loserIndex: number; returnGap: number }[] {
  if (
    example.selectedCandidateIndex == null ||
    example.behaviorActionKey == null
  ) {
    return [];
  }

  const behaviorIndex = example.candidates.findIndex(
    (candidate) => candidate.key === example.behaviorActionKey
  );
  if (
    behaviorIndex < 0 ||
    behaviorIndex === example.selectedCandidateIndex
  ) {
    return [];
  }

  const selectedReturn =
    getCandidateReturn(example.candidates[example.selectedCandidateIndex]);
  const behaviorReturn = getCandidateReturn(example.candidates[behaviorIndex]);
  if (selectedReturn == null || behaviorReturn == null) {
    return [];
  }

  const returnGap = Math.abs(selectedReturn - behaviorReturn);
  if (returnGap === 0 || returnGap < minReturnGap) {
    return [];
  }

  return [
    selectedReturn > behaviorReturn
      ? {
          winnerIndex: example.selectedCandidateIndex,
          loserIndex: behaviorIndex,
          returnGap,
        }
      : {
          winnerIndex: behaviorIndex,
          loserIndex: example.selectedCandidateIndex,
          returnGap,
        },
  ];
}

function getPreferencePairWeight(
  returnGap: number,
  options: {
    mode: "uniform" | "return_gap";
    scale: number;
    max: number;
  }
): number {
  if (options.mode === "uniform") {
    return 1;
  }

  return Math.min(options.max, Math.abs(returnGap) / options.scale);
}

function getCandidateReturn(
  candidate: Pick<
    ActionRankingImitationExample["candidates"][number],
    "rolloutObjectiveReturn" | "rolloutPointDifferentialReturn"
  >
): number | undefined {
  return (
    candidate.rolloutObjectiveReturn ?? candidate.rolloutPointDifferentialReturn
  );
}

export function createNeuralActionRankingModel(
  hiddenLayerInput: number | readonly number[] = DEFAULT_HIDDEN_LAYER_SIZES,
  seed = "neural-action-ranking",
  recurrentStateSizeInput = 0
): NeuralActionRankingModelV2 | NeuralActionRankingModelV3 {
  const recurrentStateSize = Math.max(
    0,
    Math.floor(recurrentStateSizeInput)
  );
  const inputSize = ACTION_RANKING_FEATURE_NAMES.length + recurrentStateSize;
  const hiddenLayerSizes = normalizeHiddenLayerSizes(hiddenLayerInput);
  const random = createSeededRandom(seed);
  const layerWeights = hiddenLayerSizes.map((layerSize, layerIndex) => {
    const previousSize =
      layerIndex === 0 ? inputSize : hiddenLayerSizes[layerIndex - 1];
    const inputScale = Math.sqrt(2 / (previousSize + layerSize));
    return Array.from({ length: layerSize }, () =>
      Array.from(
        { length: previousSize },
        () => randomCentered(random) * inputScale
      )
    );
  });
  const outputScale = Math.sqrt(2 / hiddenLayerSizes[hiddenLayerSizes.length - 1]);

  const base: NeuralActionRankingModelV2 = {
    version: 2,
    featureNames: ACTION_RANKING_FEATURE_NAMES.slice(),
    inputSize,
    hiddenLayerSizes,
    layerWeights,
    layerBiases: hiddenLayerSizes.map((layerSize) =>
      Array.from({ length: layerSize }, () => 0)
    ),
    outputWeights: Array.from(
      { length: hiddenLayerSizes[hiddenLayerSizes.length - 1] },
      () => randomCentered(random) * outputScale
    ),
    outputBias: 0,
  };
  if (recurrentStateSize <= 0) {
    return base;
  }

  const recurrentInputScale = Math.sqrt(
    1 / Math.max(1, ACTION_RANKING_FEATURE_NAMES.length)
  );
  const recurrentStateScale = Math.sqrt(1 / Math.max(1, recurrentStateSize));
  return {
    ...base,
    version: 3,
    recurrentStateSize,
    recurrentInputWeights: Array.from({ length: recurrentStateSize }, () =>
      Array.from(
        { length: ACTION_RANKING_FEATURE_NAMES.length },
        () => randomCentered(random) * recurrentInputScale
      )
    ),
    recurrentStateWeights: Array.from({ length: recurrentStateSize }, () =>
      Array.from(
        { length: recurrentStateSize },
        () => randomCentered(random) * recurrentStateScale * 0.25
      )
    ),
    recurrentBiases: Array.from({ length: recurrentStateSize }, () => 0),
    memoryFeatureOutputWeights: Array.from({ length: recurrentStateSize }, () =>
      Array.from({ length: ACTION_RANKING_FEATURE_NAMES.length }, () => 0)
    ),
  };
}

export function mergeNeuralPolicyGradientAccumulators(
  accumulators: readonly NeuralPolicyGradientAccumulator[]
): NeuralPolicyGradientAccumulator {
  if (accumulators.length === 0) {
    throw new Error("Cannot merge an empty gradient accumulator list.");
  }

  const first = accumulators[0];
  const merged: NeuralPolicyGradientAccumulator = {
    outputWeights: Array.from({ length: first.outputWeights.length }, () => 0),
    outputBias: 0,
    memoryFeatureOutputWeights: first.memoryFeatureOutputWeights.map(
      (weights) => Array.from({ length: weights.length }, () => 0)
    ),
    layerWeights: first.layerWeights.map((layer) =>
      layer.map((weights) => Array.from({ length: weights.length }, () => 0))
    ),
    layerBiases: first.layerBiases.map((biases) =>
      Array.from({ length: biases.length }, () => 0)
    ),
    recurrentInputWeights: first.recurrentInputWeights.map((weights) =>
      Array.from({ length: weights.length }, () => 0)
    ),
    recurrentStateWeights: first.recurrentStateWeights.map((weights) =>
      Array.from({ length: weights.length }, () => 0)
    ),
    recurrentBiases: Array.from(
      { length: first.recurrentBiases.length },
      () => 0
    ),
    updateCount: 0,
  };

  accumulators.forEach((accumulator) => {
    accumulator.outputWeights.forEach((value, index) => {
      merged.outputWeights[index] += value;
    });
    merged.outputBias += accumulator.outputBias;
    accumulator.memoryFeatureOutputWeights.forEach((weights, stateIndex) => {
      weights.forEach((value, featureIndex) => {
        merged.memoryFeatureOutputWeights[stateIndex][featureIndex] += value;
      });
    });
    accumulator.layerWeights.forEach((layer, layerIndex) => {
      layer.forEach((weights, hiddenIndex) => {
        weights.forEach((value, inputIndex) => {
          merged.layerWeights[layerIndex][hiddenIndex][inputIndex] += value;
        });
      });
    });
    accumulator.layerBiases.forEach((biases, layerIndex) => {
      biases.forEach((value, hiddenIndex) => {
        merged.layerBiases[layerIndex][hiddenIndex] += value;
      });
    });
    accumulator.recurrentInputWeights.forEach((weights, stateIndex) => {
      weights.forEach((value, inputIndex) => {
        merged.recurrentInputWeights[stateIndex][inputIndex] += value;
      });
    });
    accumulator.recurrentStateWeights.forEach((weights, stateIndex) => {
      weights.forEach((value, inputIndex) => {
        merged.recurrentStateWeights[stateIndex][inputIndex] += value;
      });
    });
    accumulator.recurrentBiases.forEach((value, stateIndex) => {
      merged.recurrentBiases[stateIndex] += value;
    });
    merged.updateCount += accumulator.updateCount;
  });

  return merged;
}

export function resizeNeuralActionRankingModel(
  model: NeuralActionRankingModel,
  hiddenLayerInput: number | readonly number[],
  seed = "neural-action-ranking-resize",
  recurrentStateSizeInput?: number
): NeuralActionRankingModelV2 | NeuralActionRankingModelV3 {
  const source = alignModelToCurrentFeatures(toCurrentModelVersion(model));
  const targetRecurrentStateSize =
    recurrentStateSizeInput == null
      ? getModelRecurrentStateSize(source)
      : Math.max(0, Math.floor(recurrentStateSizeInput));
  const targetHiddenLayerSizes = normalizeHiddenLayerSizes(hiddenLayerInput);
  if (targetHiddenLayerSizes.length !== source.hiddenLayerSizes.length) {
    throw new Error(
      "Cannot resize a neural action ranking model to a different hidden layer count."
    );
  }
  source.hiddenLayerSizes.forEach((sourceLayerSize, layerIndex) => {
    const targetLayerSize = targetHiddenLayerSizes[layerIndex];
    if (targetLayerSize < sourceLayerSize) {
      throw new Error(
        "Cannot resize a neural action ranking model to a smaller hidden layer."
      );
    }
  });
  if (targetRecurrentStateSize < getModelRecurrentStateSize(source)) {
    throw new Error(
      "Cannot resize a neural action ranking model to a smaller recurrent state."
    );
  }

  const resized = createNeuralActionRankingModel(
    targetHiddenLayerSizes,
    seed,
    targetRecurrentStateSize
  );
  source.hiddenLayerSizes.forEach((sourceLayerSize, layerIndex) => {
    const previousSourceSize =
      layerIndex === 0
        ? source.inputSize
        : source.hiddenLayerSizes[layerIndex - 1];
    for (let hiddenIndex = 0; hiddenIndex < sourceLayerSize; hiddenIndex++) {
      resized.layerBiases[layerIndex][hiddenIndex] =
        source.layerBiases[layerIndex][hiddenIndex];
      for (
        let inputIndex = 0;
        inputIndex < resized.layerWeights[layerIndex][hiddenIndex].length;
        inputIndex++
      ) {
        resized.layerWeights[layerIndex][hiddenIndex][inputIndex] =
          inputIndex < previousSourceSize
            ? source.layerWeights[layerIndex][hiddenIndex][inputIndex] ?? 0
            : 0;
      }
    }
  });

  if (isRecurrentModel(resized)) {
    if (isRecurrentModel(source)) {
      copyRecurrentWeights(source, resized);
    } else {
      resized.layerWeights[0].forEach((weights) => {
        for (
          let inputIndex = ACTION_RANKING_FEATURE_NAMES.length;
          inputIndex < weights.length;
          inputIndex++
        ) {
          weights[inputIndex] = 0;
        }
      });
    }
  }

  source.outputWeights.forEach((weight, outputIndex) => {
    resized.outputWeights[outputIndex] = weight;
  });
  for (
    let outputIndex = source.outputWeights.length;
    outputIndex < resized.outputWeights.length;
    outputIndex++
  ) {
    resized.outputWeights[outputIndex] = 0;
  }
  resized.outputBias = source.outputBias;
  assertModelShape(resized);
  return resized;
}

function assertModelShape(
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): void {
  const version = (model as { version: number }).version;
  if (version !== 2 && version !== 3) {
    throw new Error(`Unsupported neural action ranking model: ${version}`);
  }
  const recurrentStateSize = getModelRecurrentStateSize(model);
  if (model.inputSize !== model.featureNames.length + recurrentStateSize) {
    throw new Error(
      `Model input size ${model.inputSize} does not match feature and memory count ${model.featureNames.length + recurrentStateSize}`
    );
  }
  const featureSet = new Set<string>(ACTION_RANKING_FEATURE_NAMES);
  if (model.featureNames.some((name) => !featureSet.has(name))) {
    throw new Error("Model uses feature names that do not exist in this build.");
  }
  if (model.hiddenLayerSizes.length === 0) {
    throw new Error("Model must have at least one hidden layer.");
  }
  if (
    model.layerWeights.length !== model.hiddenLayerSizes.length ||
    model.layerBiases.length !== model.hiddenLayerSizes.length ||
    model.outputWeights.length !==
      model.hiddenLayerSizes[model.hiddenLayerSizes.length - 1]
  ) {
    throw new Error("Model weight matrix shape is invalid.");
  }
  model.hiddenLayerSizes.forEach((layerSize, layerIndex) => {
    const previousSize =
      layerIndex === 0 ? model.inputSize : model.hiddenLayerSizes[layerIndex - 1];
    if (
      layerSize <= 0 ||
      model.layerWeights[layerIndex].length !== layerSize ||
      model.layerBiases[layerIndex].length !== layerSize ||
      model.layerWeights[layerIndex].some(
        (weights) => weights.length !== previousSize
      )
    ) {
      throw new Error("Model weight matrix shape is invalid.");
    }
  });

  if (isRecurrentModel(model)) {
    if (
      model.recurrentStateSize <= 0 ||
      model.recurrentInputWeights.length !== model.recurrentStateSize ||
      model.recurrentStateWeights.length !== model.recurrentStateSize ||
      model.recurrentBiases.length !== model.recurrentStateSize ||
      model.memoryFeatureOutputWeights.length !== model.recurrentStateSize
    ) {
      throw new Error("Model recurrent weight matrix shape is invalid.");
    }
    model.recurrentInputWeights.forEach((weights) => {
      if (weights.length !== model.featureNames.length) {
        throw new Error("Model recurrent weight matrix shape is invalid.");
      }
    });
    model.recurrentStateWeights.forEach((weights) => {
      if (weights.length !== model.recurrentStateSize) {
        throw new Error("Model recurrent weight matrix shape is invalid.");
      }
    });
    model.memoryFeatureOutputWeights.forEach((weights) => {
      if (weights.length !== model.featureNames.length) {
        throw new Error("Model recurrent weight matrix shape is invalid.");
      }
    });
  }
}

function getFeatureInputIndices(modelFeatureNames: readonly string[]): number[] {
  const currentIndexByName = new Map(
    ACTION_RANKING_FEATURE_NAMES.map((name, index) => [name, index])
  );
  return modelFeatureNames.map((name) => {
    const index = currentIndexByName.get(name as ActionRankingFeatureName);
    if (index == null) {
      throw new Error(`Model feature ${name} does not exist in this build.`);
    }
    return index;
  });
}

function cloneModel(model: NeuralActionRankingModel): NeuralActionRankingModel {
  if (model.version === 1) {
    return {
      version: model.version,
      featureNames: model.featureNames.slice(),
      inputSize: model.inputSize,
      hiddenSize: model.hiddenSize,
      inputToHidden: model.inputToHidden.map((weights) => weights.slice()),
      hiddenBias: model.hiddenBias.slice(),
      hiddenToOutput: model.hiddenToOutput.slice(),
      outputBias: model.outputBias,
    };
  }
  const base = {
    featureNames: model.featureNames.slice(),
    inputSize: model.inputSize,
    hiddenLayerSizes: model.hiddenLayerSizes.slice(),
    layerWeights: model.layerWeights.map((layer) =>
      layer.map((weights) => weights.slice())
    ),
    layerBiases: model.layerBiases.map((biases) => biases.slice()),
    outputWeights: model.outputWeights.slice(),
    outputBias: model.outputBias,
  };
  if (model.version === 3) {
    return {
      ...base,
      version: 3,
      recurrentStateSize: model.recurrentStateSize,
      recurrentInputWeights: model.recurrentInputWeights.map((weights) =>
        weights.slice()
      ),
      recurrentStateWeights: model.recurrentStateWeights.map((weights) =>
        weights.slice()
      ),
      recurrentBiases: model.recurrentBiases.slice(),
      memoryFeatureOutputWeights: getModelMemoryFeatureOutputWeights(model),
    };
  }
  return {
    ...base,
    version: 2,
  };
}

function alignModelToCurrentFeatures(
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): NeuralActionRankingModelV2 | NeuralActionRankingModelV3 {
  if (arraysEqual(model.featureNames, ACTION_RANKING_FEATURE_NAMES)) {
    return cloneModel(model) as NeuralActionRankingModelV2 | NeuralActionRankingModelV3;
  }

  const currentFeatureIndex = new Map(
    ACTION_RANKING_FEATURE_NAMES.map((name, index) => [name, index])
  );
  const recurrentStateSize = getModelRecurrentStateSize(model);
  const expandFeatureWeights = (weights: readonly number[]) => {
    const expanded = Array.from(
      { length: ACTION_RANKING_FEATURE_NAMES.length },
      () => 0
    );
    model.featureNames.forEach((name, oldIndex) => {
      const newIndex = currentFeatureIndex.get(name as ActionRankingFeatureName);
      if (newIndex != null) {
        expanded[newIndex] = weights[oldIndex] ?? 0;
      }
    });
    return expanded;
  };
  const expandedInputWeights = model.layerWeights[0].map((weights) => [
    ...expandFeatureWeights(weights),
    ...Array.from({ length: recurrentStateSize }, (_, index) =>
      weights[model.featureNames.length + index] ?? 0
    ),
  ]);

  const base = {
    featureNames: ACTION_RANKING_FEATURE_NAMES.slice(),
    inputSize: ACTION_RANKING_FEATURE_NAMES.length + recurrentStateSize,
    hiddenLayerSizes: model.hiddenLayerSizes.slice(),
    layerWeights: [
      expandedInputWeights,
      ...model.layerWeights
        .slice(1)
        .map((layer) => layer.map((weights) => weights.slice())),
    ],
    layerBiases: model.layerBiases.map((biases) => biases.slice()),
    outputWeights: model.outputWeights.slice(),
    outputBias: model.outputBias,
  };
  if (!isRecurrentModel(model)) {
    return {
      ...base,
      version: 2,
    };
  }

  return {
    ...base,
    version: 3,
    recurrentStateSize: model.recurrentStateSize,
    recurrentInputWeights: model.recurrentInputWeights.map(expandFeatureWeights),
    recurrentStateWeights: model.recurrentStateWeights.map((weights) =>
      weights.slice()
    ),
    recurrentBiases: model.recurrentBiases.slice(),
    memoryFeatureOutputWeights: getModelMemoryFeatureOutputWeights(model).map(expandFeatureWeights),
  };
}

function toCurrentModelVersion(
  model: NeuralActionRankingModel
): NeuralActionRankingModelV2 | NeuralActionRankingModelV3 {
  if (model.version === 2 || model.version === 3) {
    return cloneModel(model) as NeuralActionRankingModelV2 | NeuralActionRankingModelV3;
  }

  return {
    version: 2,
    featureNames: model.featureNames.slice(),
    inputSize: model.inputSize,
    hiddenLayerSizes: [model.hiddenSize],
    layerWeights: [model.inputToHidden.map((weights) => weights.slice())],
    layerBiases: [model.hiddenBias.slice()],
    outputWeights: model.hiddenToOutput.slice(),
    outputBias: model.outputBias,
  };
}

function isRecurrentModel(
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): model is NeuralActionRankingModelV3 {
  return model.version === 3;
}

function getModelRecurrentStateSize(
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): number {
  return isRecurrentModel(model) ? model.recurrentStateSize : 0;
}

function getModelMemoryFeatureOutputWeights(
  model: NeuralActionRankingModelV3
): number[][] {
  const weights = (
    model as { memoryFeatureOutputWeights?: readonly (readonly number[])[] }
  ).memoryFeatureOutputWeights;
  return Array.from({ length: model.recurrentStateSize }, (_, stateIndex) =>
    Array.from({ length: model.featureNames.length }, (_, featureIndex) => {
      const value = weights?.[stateIndex]?.[featureIndex] ?? 0;
      return Number.isFinite(value) ? value : 0;
    })
  );
}

function getMemoryFeatureOutputScore(
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3,
  modelFeatures: readonly number[]
): number {
  if (!isRecurrentModel(model)) {
    return 0;
  }
  const memoryOffset = model.featureNames.length;
  return model.memoryFeatureOutputWeights.reduce(
    (stateSum, weights, stateIndex) => {
      const memoryValue = modelFeatures[memoryOffset + stateIndex] ?? 0;
      if (memoryValue === 0) {
        return stateSum;
      }
      return (
        stateSum +
        memoryValue *
          weights.reduce((featureSum, weight, featureIndex) => {
            return featureSum + weight * (modelFeatures[featureIndex] ?? 0);
          }, 0)
      );
    },
    0
  );
}

function normalizeMemoryState(
  memoryState: readonly number[] | undefined,
  recurrentStateSize: number
): number[] {
  return Array.from({ length: recurrentStateSize }, (_, index) => {
    const value = memoryState?.[index] ?? 0;
    return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
  });
}

function getNonNegativeFiniteNumber(
  value: number | undefined,
  fallback: number
): number {
  return value == null || !Number.isFinite(value) ? fallback : Math.max(0, value);
}

function addMemoryInputGradients(
  memoryGradient: number[],
  inputGradients: readonly number[],
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): void {
  const recurrentStateSize = getModelRecurrentStateSize(model);
  if (recurrentStateSize === 0) {
    return;
  }
  const memoryOffset = model.featureNames.length;
  for (let stateIndex = 0; stateIndex < recurrentStateSize; stateIndex++) {
    memoryGradient[stateIndex] +=
      inputGradients[memoryOffset + stateIndex] ?? 0;
  }
}

function addMemoryFeatureOutputInputGradients(
  inputGradients: number[],
  modelFeatures: readonly number[],
  dScore: number,
  model: NeuralActionRankingModelV2 | NeuralActionRankingModelV3
): void {
  if (!isRecurrentModel(model)) {
    return;
  }
  const memoryOffset = model.featureNames.length;
  for (let stateIndex = 0; stateIndex < model.recurrentStateSize; stateIndex++) {
    inputGradients[memoryOffset + stateIndex] +=
      dScore *
      model.memoryFeatureOutputWeights[stateIndex].reduce(
        (sum, weight, featureIndex) => {
          return sum + weight * (modelFeatures[featureIndex] ?? 0);
        },
        0
      );
  }
}

function copyRecurrentWeights(
  source: NeuralActionRankingModelV3,
  target: NeuralActionRankingModelV3
): void {
  const stateCount = Math.min(
    source.recurrentStateSize,
    target.recurrentStateSize
  );
  const sourceMemoryFeatureOutputWeights =
    getModelMemoryFeatureOutputWeights(source);
  for (let stateIndex = 0; stateIndex < stateCount; stateIndex++) {
    for (
      let featureIndex = 0;
      featureIndex < target.recurrentInputWeights[stateIndex].length;
      featureIndex++
    ) {
      target.recurrentInputWeights[stateIndex][featureIndex] =
        source.recurrentInputWeights[stateIndex][featureIndex] ?? 0;
    }
    for (let inputIndex = 0; inputIndex < stateCount; inputIndex++) {
      target.recurrentStateWeights[stateIndex][inputIndex] =
        source.recurrentStateWeights[stateIndex][inputIndex] ?? 0;
    }
    target.recurrentBiases[stateIndex] =
      source.recurrentBiases[stateIndex] ?? 0;
    for (
      let featureIndex = 0;
      featureIndex < target.memoryFeatureOutputWeights[stateIndex].length;
      featureIndex++
    ) {
      target.memoryFeatureOutputWeights[stateIndex][featureIndex] =
        sourceMemoryFeatureOutputWeights[stateIndex]?.[featureIndex] ?? 0;
    }
  }
}

function arraysEqual(
  left: readonly unknown[],
  right: readonly unknown[]
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function normalizeHiddenLayerSizes(
  hiddenLayerInput: number | readonly number[]
): number[] {
  const sizes =
    typeof hiddenLayerInput === "number"
      ? [hiddenLayerInput]
      : hiddenLayerInput.slice();
  const normalized = sizes
    .map((size) => Math.max(0, Math.floor(size)))
    .filter((size) => size > 0);
  return normalized.length > 0
    ? normalized
    : DEFAULT_HIDDEN_LAYER_SIZES.slice();
}

function softmax(scores: readonly number[], temperature = 1): number[] {
  const safeTemperature = Math.max(1e-6, temperature);
  const scaled = scores.map((score) => score / safeTemperature);
  const maxScore = Math.max(...scaled);
  const exps = scaled.map((score) => Math.exp(score - maxScore));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map((value) => value / total);
}

function getEntropy(probabilities: readonly number[]): number {
  return probabilities.reduce((sum, probability) => {
    if (probability <= 0) {
      return sum;
    }
    return sum - probability * Math.log(probability);
  }, 0);
}

function sigmoid(value: number): number {
  if (value >= 0) {
    const exp = Math.exp(-value);
    return 1 / (1 + exp);
  }
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function softplus(value: number): number {
  if (value > 40) {
    return value;
  }
  if (value < -40) {
    return Math.exp(value);
  }
  return Math.log(1 + Math.exp(value));
}

function getBestIndex(scores: readonly number[]): number {
  return scores.reduce((bestIndex, score, index) => {
    return index === 0 || score > scores[bestIndex] ? index : bestIndex;
  }, 0);
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function getRegressionLoss(error: number, huberDelta: number): number {
  if (huberDelta <= 0 || Math.abs(error) <= huberDelta) {
    return 0.5 * error * error;
  }
  return huberDelta * (Math.abs(error) - 0.5 * huberDelta);
}

function getRegressionGradient(error: number, huberDelta: number): number {
  if (huberDelta <= 0 || Math.abs(error) <= huberDelta) {
    return error;
  }
  return Math.sign(error) * huberDelta;
}

function sampleIndex(probabilities: readonly number[], random: () => number) {
  const roll = random();
  let cumulative = 0;
  for (let index = 0; index < probabilities.length; index++) {
    cumulative += probabilities[index];
    if (roll <= cumulative) {
      return index;
    }
  }
  return probabilities.length - 1;
}

function shuffleCopy<T>(items: readonly T[], random: () => number): T[] {
  const shuffled = items.slice();
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [
      shuffled[swapIndex],
      shuffled[index],
    ];
  }
  return shuffled;
}

function randomCentered(random: () => number): number {
  return random() * 2 - 1;
}

export function createSeededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    state ^= seed.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }

  return () => {
    state += 0x6d2b79f5;
    let next = state;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}
