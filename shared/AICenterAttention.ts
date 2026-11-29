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

export class AICenterAttention {
  private piles: CardState[][];
  private ages: number[];
  private heardLengths: number[];
  private opponentPlays: number[];
  private scanning?: Readonly<Pick<CenterScanOption, "kind" | "piles"> & { endsAt?: number }>;
  private focusedPile: number | undefined;

  constructor(board: Pick<BoardState, "piles">) {
    this.piles = board.piles.map((pile) => pile.length ? unreadPile : []);
    this.ages = board.piles.map(() => 0);
    this.heardLengths = board.piles.map((pile) => pile.length);
    this.opponentPlays = board.piles.map(() => 0);
  }

  clone(): AICenterAttention {
    const copy = new AICenterAttention({ piles: this.piles });
    copy.piles = this.piles.slice();
    copy.ages = this.ages.slice();
    copy.heardLengths = this.heardLengths.slice();
    copy.opponentPlays = this.opponentPlays.slice();
    copy.scanning = this.scanning;
    copy.focusedPile = this.focusedPile;
    return copy;
  }

  observe(
    delayedBoard: BoardState,
    player: BoardState["players"][number],
    hands: readonly CursorState[],
    seat: number
  ) {
    const scanned = new Set(this.scanning?.piles);
    this.scanning = undefined;
    const focusedPiles = new Set(Array.from(scanned));
    if (this.focusedPile != null) focusedPiles.add(this.focusedPile);
    for (let index = 0; index < this.piles.length; index++) {
      const delayedPile = delayedBoard.piles[index];
      if (!delayedPile) continue;
      if (delayedPile.length > this.heardLengths[index]) {
        const plays = delayedPile.slice(this.heardLengths[index]).filter((card) => card.player !== seat).length;
        this.opponentPlays[index] = Math.min(3, this.opponentPlays[index] + plays);
        this.heardLengths[index] = delayedPile.length;
      }
      if (scanned.has(index)) {
        if (delayedPile.length >= this.piles[index].length) this.piles[index] = delayedPile.slice();
        this.opponentPlays[index] = 0;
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
      // A sound/motion cue carries no precise count, suit, rank, or card owner.
      activity: this.opponentPlays.map((count) => count === 3 ? 2 : Number(count > 0)),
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

  observeTarget(board: BoardState, index: number): void {
    const pile = board.piles[index];
    if (!pile) return;
    this.piles[index] = pile.slice();
    this.heardLengths[index] = Math.max(this.heardLengths[index], pile.length);
    this.ages[index] = 0;
    this.opponentPlays[index] = 0;
    this.focusedPile = index;
  }
}
