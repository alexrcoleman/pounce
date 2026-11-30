import { canMoveToSolitairePile, canPlayOnCenterPile, cardEquals, peek } from "./CardUtils";
import type { BoardState, CardState, CursorState } from "./GameUtils";
import model from "./models/pounce-center-scan.json";
import { seesIncomingPredecessor } from "./PounceIncomingPremove";

export type CenterScanOption = {
  kind: "pile" | "targeted" | "full";
  piles: readonly number[];
  cost: number;
};

export type CenterScanDecision = {
  board: BoardState;
  seat: number;
  hands: readonly CursorState[];
  ages: readonly number[];
  activity: readonly number[];
  options: readonly CenterScanOption[];
  focusedPiles?: ReadonlySet<number>;
};

export const CENTER_SCAN_FEATURE_NAMES = [
  "bias", "full", "cost", "lanes", "meanAge", "maxAge",
  "bestOpportunity", "totalOpportunity", "stalePlayable", "duplicateCoverage",
  "knownCenter", "freshCenter", "pounceCenter", "pounceTableau",
  "tableau", "stock", "nearFinish", "stockExhausted", "blockedOpportunity", "blockedFull",
  "singlePile", "unread", "unreadWithTwo", "unreadWithLowPounce", "activity", "maxActivity",
  "pounceOpportunity", "pounceActivity", "wasteOpportunity", "pounceSetupOpportunity",
  "pounceOneAwayActivity", "singlePounceOneAwayActivity",
] as const;

const chooseBundledScan = createCenterScanChooser(model);

export function getCenterScanFeatures(decision: CenterScanDecision, option: CenterScanOption): number[] {
  return getFeaturesForOption(getScanContext(decision), option);
}

export function chooseCenterScan(decision: CenterScanDecision): CenterScanOption | undefined {
  return chooseBundledScan(decision);
}

export function createCenterScanChooser(model: { featureNames: readonly string[]; weights: readonly number[] }) {
  const weights = CENTER_SCAN_FEATURE_NAMES.map((name) => model.weights[model.featureNames.indexOf(name)] ?? 0);
  return (decision: CenterScanDecision): CenterScanOption | undefined => {
    const context = getScanContext(decision);
    // Complete an already staged play before choosing a new look.
    if (context.stagedPounce) return;
    let best: CenterScanOption | undefined;
    let bestValue = 0;
    for (const option of decision.options) {
      const features = getFeaturesForOption(context, option);
      const value = weights.reduce((sum, weight, index) => sum + weight * features[index], 0);
      if (value > bestValue) {
        best = option;
        bestValue = value;
      }
    }
    return best;
  };
}

type Source = { card: CardState; kind: "pounce" | "waste" | "tableau"; opensPounce: boolean };

function getScanContext({ board, seat, hands, ages, activity }: CenterScanDecision) {
  const player = board.players[seat];
  const pounce = peek(player.pounceDeck);
  const waste = peek(player.flippedDeck);
  const sources: Source[] = [];
  if (pounce) sources.push({ card: pounce, kind: "pounce", opensPounce: false });
  if (waste) sources.push({ card: waste, kind: "waste", opensPounce: false });
  player.stacks.forEach((stack) => {
    const card = peek(stack);
    if (!card) return;
    const opensSlot = !canMoveToSolitairePile(pounce, stack) && canMoveToSolitairePile(pounce, stack.slice(0, -1));
    const feedsPounce = pounce?.suit === card.suit && pounce.value === card.value + 1;
    sources.push({ card, kind: "tableau", opensPounce: opensSlot || feedsPounce });
  });
  const center = new Set(sources.filter(({ card }) => board.piles.some((pile) => canPlayOnCenterPile(pile, card))));
  const ordinaryCenter = sources.filter((source) => source.kind !== "pounce" && center.has(source));
  const fresh = ordinaryCenter.filter(({ card }) => board.piles.some((pile, index) =>
    ages[index] === 0 && canPlayOnCenterPile(pile, card)
  ));
  const pounceCenter = sources.some((source) => source.kind === "pounce" && center.has(source));
  const stagedPounce = Boolean(pounce && cardEquals(hands[seat]?.item, pounce) &&
    seesIncomingPredecessor(board, seat, hands, pounce));
  const pounceTableau = player.stacks.some((stack) => canMoveToSolitairePile(pounce, stack));
  const tableau = player.stacks.some((stack, dest) => canMoveToSolitairePile(waste, stack) ||
    player.stacks.some((source, index) => index !== dest && source.some((card, start) =>
      (start > 0 || stack.length > 0) && canMoveToSolitairePile(card, stack)
    )));
  return { board, ages, activity, sources, center, ordinaryCenter, fresh, pounce, pounceCenter, stagedPounce, pounceTableau, tableau, player };
}

function getFeaturesForOption(context: ReturnType<typeof getScanContext>, option: CenterScanOption): number[] {
  const { board, ages, activity, sources, center, ordinaryCenter, fresh, pounce, pounceCenter, pounceTableau, tableau, player } = context;
  let lanes = 0;
  let totalAge = 0;
  let maxAge = 0;
  let stalePlayable = 0;
  let duplicateCoverage = 0;
  let unread = 0;
  let totalActivity = 0;
  let maxActivity = 0;
  let pounceActivity = 0;
  let pounceOneAwayActivity = 0;
  const opportunities = sources.map(() => 0);
  for (const index of option.piles) {
    const pile = board.piles[index];
    const top = peek(pile);
    if (!pile.length || top?.value === 13) continue;
    const age = Math.min(1, (ages[index] ?? 0) / 6);
    const localActivity = activity[index] ?? 0;
    const motion = localActivity / 2;
    lanes++;
    totalAge += age;
    maxAge = Math.max(maxAge, age);
    totalActivity += motion;
    maxActivity = Math.max(maxActivity, motion);
    if (!top) {
      unread++;
      continue;
    }
    // Use the remembered rank and the soft cue independently of the actual pile top.
    if (!pounceCenter && pounce?.suit === top.suit && pounce.value === top.value + 2) {
      pounceOneAwayActivity = Math.max(pounceOneAwayActivity, Math.min(1, localActivity));
    }
    sources.forEach((source, sourceIndex) => {
      const { card, kind } = source;
      if (card.suit !== top.suit) return;
      const gap = card.value - top.value - 1;
      if (gap === 0) stalePlayable += Math.max(age, motion);
      if (kind === "pounce" && gap >= 0) pounceActivity = Math.max(pounceActivity, motion / (gap + 1));
      if (gap <= 0 || gap > 6 || center.has(source)) return;
      const chance = Math.max(age, motion) / gap;
      if (kind !== "pounce") duplicateCoverage += Math.min(opportunities[sourceIndex], chance);
      opportunities[sourceIndex] = Math.max(opportunities[sourceIndex], chance);
    });
  }
  const bestFor = (matches: (source: Source) => boolean) =>
    opportunities.reduce((best, chance, i) => matches(sources[i]) ? Math.max(best, chance) : best, 0);
  const totalOpportunity = opportunities.reduce((sum, chance, index) => sources[index].kind === "pounce" ? sum : sum + chance, 0);
  const blocked = !pounceCenter && !pounceTableau && ordinaryCenter.length === 0 && !tableau;
  const full = Number(option.kind === "full");
  const single = Number(option.kind === "pile");
  return [
    1, full, option.cost / 2000, lanes / 8, lanes ? totalAge / lanes : 0, maxAge,
    bestFor((source) => source.kind !== "pounce"), totalOpportunity / 3, stalePlayable / 3, duplicateCoverage / 3,
    ordinaryCenter.length / 5, fresh.length / 5, Number(pounceCenter), Number(pounceTableau),
    Number(tableau), player.deck.length / 36, Number(player.pounceDeck.length <= 2),
    Number(player.deck.length === 0), Number(blocked) * totalOpportunity, Number(blocked) * full,
    single, unread / 4, unread / 4 * Number(sources.some(({ card }) => card.value === 2)),
    unread / 4 * Number(pounce != null && pounce.value >= 2 && pounce.value <= 4), totalActivity / 4, maxActivity,
    bestFor((source) => source.kind === "pounce"), pounceActivity, bestFor((source) => source.kind === "waste"),
    bestFor((source) => source.opensPounce),
    pounceOneAwayActivity, single * pounceOneAwayActivity,
  ];
}
