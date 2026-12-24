import {
  ACTIVE_PLAYER_BOARD_BOTTOM_GAP,
  PLAYER_BOARD_HEIGHT,
} from "../shared/CardLocations";
import {
  COMPACT_HAND_WIDTH,
  MIN_GRAB_HEIGHT,
  compactFieldGeometry,
  compactHandMetrics,
  fieldGeometry,
  handGeometry,
  localHandHeight,
  type Rect,
} from "./cardLayout";

export type Viewport = { width: number; height: number };
export type BoardLayoutMode = "standard" | "compact" | "touchLandscape";
export type BoardLayoutArea =
  | { type: "field" }
  | { type: "player"; playerIndex: number };

type LayoutOptions = {
  viewport: Viewport;
  playerCount: number;
  activePlayerIndex: number;
  focusedPlayerIndex: number | null;
  isTouchDevice: boolean;
  isLeftHanded: boolean;
  zoom: number;
  solo?: boolean;
  longestRun?: number;
};

const empty = { left: 0, top: 0, width: 0, height: 0 };

// Match the original portrait fit, including its two opponent rows on
// shorter phones. Only the field still uses the old hand proportions.
function portraitFieldSize(width: number, height: number, opponents: number) {
  const rows = opponents > 2 ? 2 : 1;
  const columns = Math.ceil(opponents / rows);
  const slot = (width - 8 * (columns - 1)) / columns;
  const hands =
    (width + rows * slot) * (PLAYER_BOARD_HEIGHT / COMPACT_HAND_WIDTH);
  // Header, two gaps, bottom padding, hand lift and gap between opponent rows.
  const fixed = 42 + 3 * 12 + ACTIVE_PLAYER_BOARD_BOTTOM_GAP + (rows - 1) * 8;
  return width * Math.max(0.1, Math.min(1, (height - fixed) / (width + hands)));
}

export function createBoardLayout({
  viewport,
  playerCount,
  activePlayerIndex,
  focusedPlayerIndex,
  isTouchDevice,
  isLeftHanded,
  zoom,
  solo,
  longestRun = 13,
}: LayoutOptions) {
  const { width, height } = viewport;
  const mode: BoardLayoutMode =
    height >= width || width < 560
      ? "compact"
      : isTouchDevice || (width <= 1180 && height <= 820) || height < 520
        ? "touchLandscape"
        : "standard";
  const active = activePlayerIndex;
  const opponents = Array.from(
    { length: playerCount },
    (_, index) => index
  ).filter((i) => i !== active && !solo);
  const focus =
    mode === "compact" &&
    focusedPlayerIndex != null &&
    opponents.includes(focusedPlayerIndex)
      ? focusedPlayerIndex
      : null;
  const slots = Array.from({ length: playerCount }, () => empty);
  const count = opponents.length;
  let felt: Rect;
  const header = solo ? 94 : mode === "standard" ? 72 : 56;

  let playBottom = height - 5;
  let compactHand: ReturnType<typeof compactHandMetrics> | undefined;
  if (mode === "standard") {
    // Keep the player's hand above the opponents, beside the square field.
    const pad = Math.min(32, width * 0.022);
    const gap = Math.min(22, width * 0.016);
    const h = height - header - pad;
    const w = Math.min(width - 2 * pad, h * 1.85);
    const left = (width - w) / 2;
    const handWidth = Math.min(w * 0.45, h * 0.83);
    const size = Math.min(w - handWidth - gap, h);
    felt = {
      left: left + handWidth + gap,
      top: header,
      width: size,
      height: size,
    };
    let rowTop = header;
    if (active >= 0) {
      const handHeight = localHandHeight(handWidth, h, -5);
      slots[active] = {
        left,
        top: header,
        width: handWidth,
        height: handHeight,
      };
      playBottom = header + handHeight - 5;
      rowTop = header + handHeight + gap;
    }
    if (count) {
      const rowHeight = Math.min(
        (header + h - rowTop) / count,
        handWidth * 0.5
      );
      opponents.forEach((index, row) => {
        slots[index] = {
          left,
          top: rowTop + row * rowHeight,
          width: handWidth,
          height: rowHeight - 6,
        };
      });
    }
  } else {
    const pad = 12;
    const horizontal = mode === "touchLandscape";
    const gap = horizontal ? 4 : 6;
    // Short landscape screens use the compact floating toolbar.
    const rowTop = horizontal && height < 520 && !solo ? 48 : header;
    const w = Math.max(1, width - 2 * pad);
    const h = Math.max(1, height - rowTop - pad);
    const dock = horizontal ? Math.min(width / 2, COMPACT_HAND_WIDTH) : w;
    const handLeft = horizontal && !isLeftHanded ? width - pad - dock : pad;
    const fieldLeft = horizontal && isLeftHanded ? dock + 2 * pad : pad;
    const fieldWidth = horizontal ? w - dock - pad : w;

    // In landscape, put opponents above our hand whenever a full run
    // leaves room for a row. Short phones use the field column instead.
    const bottomMargin = playBottom - (height - pad);
    // Leave the field and opponents room even in a short split-screen window.
    compactHand = compactHandMetrics(
      dock,
      horizontal,
      (horizontal ? h : 0.6 * h) + bottomMargin,
      longestRun
    );
    const minHandHeight = compactHand.minHeight - bottomMargin;
    const roomAboveHand = h - minHandHeight - gap;
    const minRowHeight = 30;
    const maxRows = Math.min(
      3,
      Math.floor((roomAboveHand + gap) / (minRowHeight + gap))
    );
    const aboveHand = horizontal && (count === 0 || maxRows > 0);
    const rowLeft = aboveHand ? handLeft : fieldLeft;
    const rowWidth = aboveHand ? dock : fieldWidth;

    // Reserve a full-width square and enough space to pick up every
    // card in a run. Use the rest for larger opponents in portrait.
    const roomOutsideSquare = h - w - gap;
    const roomForRows =
      roomOutsideSquare - (active < 0 ? 0 : minHandHeight + gap);
    const compactRow = Math.min(w * 0.12, h * 0.068);
    let columns = Math.max(1, Math.min(count, 3));
    if (aboveHand && count) {
      columns = Math.ceil(count / maxRows);
    } else if (!horizontal && count >= 3 && roomForRows >= 2 * compactRow + gap) {
      columns = Math.ceil(count / 2);
    }
    const rows = Math.ceil(count / columns);
    const slotWidth = Math.max(0, (rowWidth - gap * (columns - 1)) / columns);
    const rowGaps = Math.max(0, rows - 1) * gap;
    let rowHeight: number;
    if (horizontal) {
      const limit =
        aboveHand && rows
          ? (Math.min(roomAboveHand, h * 0.45) - rowGaps) / rows
          : h * 0.11;
      rowHeight = Math.min(slotWidth * 0.38, limit);
    } else {
      const space = (roomForRows - rowGaps) / Math.max(1, rows);
      rowHeight = Math.min(
        slotWidth * 0.46,
        h * 0.14,
        Math.max(compactRow, space)
      );
    }
    const gridHeight = rows * rowHeight + rowGaps;
    const opponentsHeight =
      focus !== null ? Math.min(h * 0.19, dock * 0.46) : gridHeight;
    const afterOpponents = rowTop + (rows ? opponentsHeight + gap : 0);
    if (focus !== null) {
      slots[focus] = {
        left: rowLeft,
        top: rowTop,
        width: rowWidth,
        height: opponentsHeight,
      };
    } else {
      opponents.forEach((index, i) => {
        const row = Math.floor(i / columns);
        const inRow = Math.min(count - row * columns, columns);
        slots[index] = {
          left:
            rowLeft +
            ((columns - inRow) / 2 + (i % columns)) * (slotWidth + gap),
          top: rowTop + row * (rowHeight + gap),
          width: slotWidth,
          height: rowHeight,
        };
      });
    }

    // Base the hand position on the normal grid, even when zooming an opponent.
    const target =
      !horizontal && active >= 0 && count > 0
        ? Math.min(portraitFieldSize(w, height, count), w * zoom)
        : fieldWidth;
    let handTop = aboveHand ? afterOpponents : rowTop;
    let offset = MIN_GRAB_HEIGHT;
    if (!horizontal) {
      const remaining = roomOutsideSquare - (rows ? gridHeight + gap : 0);
      const handHeight = Math.max(
        minHandHeight,
        Math.min(localHandHeight(dock, h, bottomMargin), remaining)
      );
      handTop = height - pad - handHeight;
      const room = handTop - gap - (rowTop + gridHeight + gap);
      if (count) offset = Math.max(offset, target - room);
    }
    if (active >= 0) {
      const top = handTop + Math.min(offset, compactHand.maxOffset);
      slots[active] = {
        left: handLeft,
        top,
        width: dock,
        height: Math.max(1, height - pad - top),
      };
    }

    // The toolbar occupies the right side on phones. A left-side field
    // can use the full screen height without overlapping the controls.
    const clearHeader = isLeftHanded || solo || !isTouchDevice;
    const top = aboveHand ? (clearHeader ? header : pad) : afterOpponents;
    // Keep the field anchored as runs grow. Only a short screen can force
    // a smaller square when the hand needs all the space below it.
    const besideHand = horizontal || active < 0;
    const bottom = besideHand ? height - pad : handTop - gap;
    const limit = besideHand ? bottom : slots[active].top - gap;
    const size = Math.min(target, Math.max(1, limit - top));
    felt = {
      left: fieldLeft + (fieldWidth - size) / 2,
      top: top + Math.max(0, (bottom - top - size) / 2),
      width: size,
      height: size,
    };
  }

  const fullSizePlayerIndices = [active, focus].filter(
    (i): i is number => i != null && i >= 0
  );
  const hands = slots.map((rect, i) =>
    handGeometry(
      rect,
      fullSizePlayerIndices.includes(i),
      zoom,
      i === active ? playBottom : undefined,
      i === active ? compactHand : undefined
    )
  );
  return {
    viewport,
    mode,
    fullSizePlayerIndices,
    focusedPlayerIndex: focus,
    field:
      mode === "standard"
        ? fieldGeometry(felt, zoom)
        : compactFieldGeometry(felt),
    hands,
  };
}

export type BoardLayout = ReturnType<typeof createBoardLayout>;
