import { createPounceLaneLayoutTracker } from "../PounceActionAdvantage";
import { NeuralActionRankingPolicy, type NeuralActionRankingModel } from "../NeuralActionRankingPolicy";
import championModel from "../models/pounceChampion/strategy-format-candidate.json";
import threePlayerPremoveCueModel from "../models/pounceChampion/pounce-premove-cues-v1.json";
import fourPlayerPremoveCueModel from "../models/pounceChampion/pounce-premove-cues-4p-v1.json";
import scopedCheckpoint from "../models/pounceChampion/pounce-gpu-ppo-wide-terminal-v1.json";
import { createCenterDeadlineReviewer } from "./centerDeadline";
import { supportsPounceChampion } from "./format";
import { createDeadlineBankReviewer } from "./foundationDeadline";
import { createDelayedOutcomeReviewer } from "./foundationGuard";
import { createParallelLanesReviewer } from "./parallelLanes";
import { createTerminalReadoutReviewer } from "./terminalReadout";
import type { PounceRoomReviewer } from "./types";
import { assertCompatiblePouncePpoReference, bestIndex, greedyGuard, isEarlyStall, reviewProtectedPouncePpoDecision, scorePouncePpoReference } from "./upperPolicyUtils";

export const pounceChampionModel = championModel as NeuralActionRankingModel;
let scorer: NeuralActionRankingPolicy | undefined;
let threePlayerScorer: NeuralActionRankingPolicy | undefined;
let fourPlayerScorer: NeuralActionRankingPolicy | undefined;
let scopedPolicy: NeuralActionRankingPolicy | undefined;

export function getPounceChampionScorer(activePlayers?: number): NeuralActionRankingPolicy {
  if (activePlayers === 3) {
    return threePlayerScorer ??= new NeuralActionRankingPolicy(threePlayerPremoveCueModel as NeuralActionRankingModel);
  }
  if (activePlayers === 4) {
    return fourPlayerScorer ??= new NeuralActionRankingPolicy(fourPlayerPremoveCueModel as NeuralActionRankingModel);
  }
  return scorer ??= new NeuralActionRankingPolicy(pounceChampionModel);
}

function getScopedPolicy(): NeuralActionRankingPolicy {
  if (!scopedPolicy) {
    const policy = new NeuralActionRankingPolicy(scopedCheckpoint as NeuralActionRankingModel);
    assertCompatiblePouncePpoReference(getPounceChampionScorer().getModel(), policy.getModel());
    scopedPolicy = policy;
  }
  return scopedPolicy;
}

function createScopedPpoReviewer(base: PounceRoomReviewer): PounceRoomReviewer {
  const scoped = getScopedPolicy();
  const layout = createPounceLaneLayoutTracker();
  const options = { earlyStallScope: true, protectNonproductiveChanges: true };
  return {
    ...base,
    reviewDecision(decision) {
      const { candidates, hands, playerIndex } = decision;
      const hand = hands[playerIndex];
      // The network owns staging and every choice about what to do with a card in hand.
      if (hand?.item || hand?.items?.length ||
          candidates[bestIndex(decision.scores)]?.move.type === "premove") return;

      const scores = decision.scores.slice();
      const inScope = supportsPounceChampion(decision.board);
      const updated = inScope && isEarlyStall(decision)
        ? { ...decision, scores: scorePouncePpoReference(scoped, decision) }
        : decision;
      const allowsLayout = inScope ? layout(decision) : undefined;
      const protectedScores = inScope ? greedyGuard(updated, scores, options, allowsLayout) : scores;
      const ranking = reviewProtectedPouncePpoDecision(base, updated, protectedScores) ?? protectedScores ??
        (updated === decision ? undefined : updated.scores);
      if (ranking && candidates[bestIndex(ranking)]?.move.type === "premove") return;
      return ranking;
    },
  };
}

/** Build the same reviewer stack for live rooms and benchmark replays. */
export function createPounceChampionReviewer(): PounceRoomReviewer {
  const deadline = createDeadlineBankReviewer(createDelayedOutcomeReviewer("candidate"));
  const center = createCenterDeadlineReviewer(deadline, createDelayedOutcomeReviewer("baseline"));
  const lanes = createParallelLanesReviewer(center);
  const terminal = createTerminalReadoutReviewer(lanes, createDelayedOutcomeReviewer("baseline"));
  return createScopedPpoReviewer(terminal);
}
