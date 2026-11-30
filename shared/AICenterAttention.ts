import type { CenterScanOption } from "./CenterScanPolicy";
import { cardEquals, peek } from "./CardUtils";
import { isCardCursorLocation, type BoardState, type CardState, type CursorState } from "./GameUtils";
import type { Move } from "./MoveHandler";

export type AICenterScan = {
  playerIndex: number;
  kind: CenterScanOption["kind"];
  piles: readonly number[];
  remainingMs: number;
};

// A sparse pile records occupancy without inventing a card identity or a legal Ace slot.
const unreadPile = new Array<CardState>(1);
const ACTIVITY_LIFETIME_MS = 1800;
const ACTIVITY_POSITION_NOISE = 0.13;
const ACTIVITY_SPREAD = 0.17;
const RANDOM_RANGE = 2 ** 32;

type ActivityPulse = { x: number; y: number; heardAt: number };

export class AICenterAttention {
  private piles: CardState[][];
  private ages: number[];
  private heardLengths: number[];
  private lastReadAt: number[];
  private activityPulses: ActivityPulse[] = [];
  private noiseState: number;
  private scanning?: Readonly<Pick<CenterScanOption, "kind" | "piles"> & { endsAt?: number }>;
  private focusedPile: number | undefined;

  constructor(board: Pick<BoardState, "piles">, noiseSeed = 0) {
    this.piles = board.piles.map((pile) => pile.length ? unreadPile : []);
    this.ages = board.piles.map(() => 0);
    this.heardLengths = board.piles.map((pile) => pile.length);
    this.lastReadAt = board.piles.map(() => -Infinity);
    this.noiseState = noiseSeed >>> 0;
  }

  clone(): AICenterAttention {
    const copy = new AICenterAttention({ piles: this.piles }, this.noiseState);
    copy.piles = this.piles.slice();
    copy.ages = this.ages.slice();
    copy.heardLengths = this.heardLengths.slice();
    copy.lastReadAt = this.lastReadAt.slice();
    copy.activityPulses = this.activityPulses.slice();
    copy.scanning = this.scanning;
    copy.focusedPile = this.focusedPile;
    return copy;
  }

  hearBoard(delayedBoard: BoardState, seat: number, heardAt: number): void {
    this.activityPulses = this.activityPulses.filter((pulse) => heardAt - pulse.heardAt < ACTIVITY_LIFETIME_MS);
    delayedBoard.piles.forEach((pile, index) => {
      const heardLength = this.heardLengths[index] ?? 0;
      if (pile.length <= heardLength) return;
      this.heardLengths[index] = pile.length;
      const location = delayedBoard.pileLocs[index];
      if (!location) return;
      for (const card of pile.slice(heardLength)) {
        if (!card || card.player === seat) continue;
        // Draw one noisy point per audible placement, independent of motor timing.
        // Keeping the sampled point stable prevents triangulation by repeated decisions.
        const radius = ACTIVITY_POSITION_NOISE * Math.sqrt(-2 * Math.log(this.nextNoise()));
        const angle = 2 * Math.PI * this.nextNoise();
        this.activityPulses.push({
          x: location[0] + radius * Math.cos(angle),
          y: location[1] + radius * Math.sin(angle),
          heardAt,
        });
      }
    });
  }

  observe(
    delayedBoard: BoardState,
    player: BoardState["players"][number],
    hands: readonly CursorState[],
    seat: number,
    now: number
  ) {
    // Room publication handles timed cues. Also accept a snapshot passed directly to observation.
    this.hearBoard(delayedBoard, seat, now);
    const scanned = new Set(this.scanning?.piles);
    this.scanning = undefined;
    const focusedPiles = new Set(Array.from(scanned));
    if (this.focusedPile != null) focusedPiles.add(this.focusedPile);
    for (let index = 0; index < this.piles.length; index++) {
      const delayedPile = delayedBoard.piles[index];
      if (!delayedPile) continue;
      if (scanned.has(index)) {
        if (delayedPile.length >= this.piles[index].length) this.piles[index] = delayedPile.slice();
        this.lastReadAt[index] = now;
        this.ages[index] = 0;
      } else if (!this.piles[index].length && delayedPile.length > 0) {
        this.piles[index] = unreadPile;
        this.ages[index] = 0;
      } else if (this.piles[index].length > 0) {
        this.ages[index]++;
      }
    }

    const board = { ...delayedBoard, players: delayedBoard.players.slice(), piles: this.piles.slice() };
    board.players[seat] = player;
    const focused = Array.from(focusedPiles);
    const visibleHands = board.players.map((_, index) => {
      const hand = hands[index];
      if (!hand) return {};
      if (index === seat) return hand;
      const location = hand.location;
      if (!isCardCursorLocation(location)) return {};
      const returnsFromObservedDrag = !hand.item && location.player === index;
      return returnsFromObservedDrag || focused.some((dest) =>
        board.piles[dest]?.some((card) => cardEquals(card, location))
      ) ? hand : {};
    });
    return {
      board,
      hands: visibleHands,
      focusedPiles,
      ages: this.ages.slice(),
      activity: this.piles.map((pile, index) => {
        const location = delayedBoard.pileLocs[index];
        return pile.length && location ? this.activityAt(location, this.lastReadAt[index], now) : 0;
      }),
      finishedScan: scanned.size > 0,
    };
  }

  getScanOptions(board: BoardState, focusedPiles: ReadonlySet<number>): CenterScanOption[] {
    const sectors: number[][] = [[], [], [], []];
    const options: CenterScanOption[] = [];
    board.piles.forEach((pile, index) => {
      const location = board.pileLocs[index];
      if (pile.length === 0 || peek(pile)?.value === 13 || !location || focusedPiles.has(index)) return;
      const [x, y] = location;
      sectors[Number(x >= 0.5) + 2 * Number(y >= 0.5)].push(index);
      options.push({ kind: "pile", piles: [index], cost: 520 });
    });
    const occupiedSectors = sectors.filter((piles) => piles.length > 0);
    for (const piles of occupiedSectors) {
      if (piles.length > 1) options.push({ kind: "targeted", piles, cost: 700 + 120 * piles.length });
    }
    if (occupiedSectors.length > 1) {
      const work = occupiedSectors.reduce((total, piles) => total + piles.length, 0);
      options.push({
        kind: "full",
        piles: board.piles.map((_, index) => index),
        cost: 1500 + 115 * work,
      });
    }
    return options;
  }

  beginScan(option: CenterScanOption, endsAt?: number): void {
    this.scanning = { kind: option.kind, piles: option.piles.slice(), endsAt };
  }

  getActiveScan(playerIndex: number, now: number): AICenterScan | undefined {
    const scan = this.scanning;
    if (!scan || scan.endsAt == null || scan.endsAt <= now) return;
    return {
      playerIndex,
      kind: scan.kind,
      piles: scan.piles.slice(),
      remainingMs: scan.endsAt - now,
    };
  }

  rememberDecision(move: Move | undefined): void {
    this.focusedPile = move?.type === "c2c" ? move.dest : undefined;
  }

  observeTarget(board: BoardState, index: number, now: number): void {
    const pile = board.piles[index];
    if (!pile) return;
    this.piles[index] = pile.slice();
    this.heardLengths[index] = Math.max(this.heardLengths[index], pile.length);
    this.ages[index] = 0;
    this.lastReadAt[index] = now;
    this.focusedPile = index;
  }

  private activityAt([x, y]: readonly number[], lastReadAt: number, now: number): number {
    let activity = 0;
    for (const pulse of this.activityPulses) {
      if (pulse.heardAt <= lastReadAt) continue;
      const elapsed = now - pulse.heardAt;
      if (elapsed < 0 || elapsed >= ACTIVITY_LIFETIME_MS) continue;
      const distanceSquared = (x - pulse.x) ** 2 + (y - pulse.y) ** 2;
      const proximity = Math.exp(-distanceSquared / (2 * ACTIVITY_SPREAD ** 2));
      activity += proximity * (1 - elapsed / ACTIVITY_LIFETIME_MS);
    }
    return Math.min(2, activity);
  }

  private nextNoise(): number {
    this.noiseState = (Math.imul(1664525, this.noiseState) + 1013904223) >>> 0;
    return (this.noiseState + 1) / (RANDOM_RANGE + 1);
  }
}
