import {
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
};

const empty = { left: 0, top: 0, width: 0, height: 0 };

export function createBoardLayout({
  viewport,
  playerCount,
  activePlayerIndex,
  focusedPlayerIndex,
  isTouchDevice,
  isLeftHanded,
  zoom,
  solo,
}: LayoutOptions) {
  const { width, height } = viewport;
  const mode: BoardLayoutMode =
    height >= width || width < 560
      ? "compact"
      : isTouchDevice || height < 520 || width < 900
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
  let rail: Rect | null = null;
  const header = solo ? 94 : mode === "standard" ? 72 : 56;

  const playBottom = height - 5;
  if (mode === "standard") {
    const pad = Math.min(32, width * 0.022);
    const gap = Math.min(22, width * 0.016);
    const h = height - header - pad;
    const w = Math.min(width - 2 * pad, h * 2.2);
    const x = (width - w) / 2;
    const side = count ? Math.min(w * 0.34, h * 0.73) : 0;
    const playWidth = count ? w - side - gap : Math.min(w, h * 1.32);
    const left = count
      ? x + (isLeftHanded ? side + gap : 0)
      : (width - playWidth) / 2;
    const handHeight = active < 0 ? 0 : localHandHeight(playWidth, h, pad - 5);
    felt = {
      left,
      top: header,
      width: playWidth,
      height: h - handHeight - (handHeight ? gap : 0),
    };
    if (active >= 0) {
      slots[active] = {
        left,
        top: header + h - handHeight,
        width: playWidth,
        height: handHeight,
      };
    }
    if (count) {
      const railX = isLeftHanded ? x : left + playWidth + gap;
      rail = { left: railX, top: header, width: side, height: h };
      const rowHeight = Math.min((h - 12) / count, side * 0.56);
      opponents.forEach((index, row) => {
        slots[index] = {
          left: railX + 6,
          width: side - 12,
          height: rowHeight,
          top: header + (h - count * rowHeight) / 2 + row * rowHeight,
        };
      });
    }
  } else {
    const gap = 8;
    const horizontal = mode === "touchLandscape";
    const pad = Math.min(12, width * 0.022);
    const w = width - 2 * pad;
    const h = Math.max(1, height - header - pad);
    const dock = horizontal ? Math.min(w * 0.5, h * 1.6) : w;
    const x = horizontal && !isLeftHanded ? width - pad - dock : pad;
    // In landscape the full height of the hand column is available to
    // drag long runs. Opponent rows stay above the felt throughout play.
    const opponentsLeft =
      horizontal && !isLeftHanded ? pad : horizontal ? x + dock + gap : x;
    const opponentsWidth = horizontal ? w - dock - gap : dock;
    const columns =
      focus !== null || count <= 1 ? 1 : Math.max(2, Math.ceil(count / 2));
    const rows = focus !== null ? 1 : count ? Math.ceil(count / columns) : 0;
    const slotWidth = Math.max(
      0,
      (opponentsWidth - gap * (columns - 1)) / columns
    );
    const handHeight =
      active < 0 ? 0 : horizontal ? h : localHandHeight(dock, h, pad - 5);
    // Keep the hand in place when an opponent is focused. Limit the
    // opponent rows in portrait so a small phone still has a usable field.
    const rowSpace =
      slotWidth * (horizontal ? 0.42 : 0.52) * rows +
      Math.max(0, rows - 1) * gap;
    const opponentsHeight = Math.min(rowSpace, h * (horizontal ? 0.32 : 0.19));
    const rowHeight = rows
      ? Math.max(0, (opponentsHeight - (rows - 1) * gap) / rows)
      : 0;
    if (active >= 0) {
      slots[active] = {
        left: x,
        top: header + h - handHeight,
        width: dock,
        height: handHeight,
      };
    }
    if (focus !== null) {
      slots[focus] = {
        left: x,
        top: header,
        width: dock,
        height: opponentsHeight,
      };
    } else {
      opponents.forEach((index, i) => {
        const row = Math.floor(i / columns);
        const inRow = Math.min(count - row * columns, columns);
        slots[index] = {
          left:
            opponentsLeft +
            ((columns - inRow) / 2 + (i % columns)) * (slotWidth + gap),
          top: header + row * (rowHeight + gap),
          width: slotWidth,
          height: rowHeight,
        };
      });
    }
    const middleTop = header + (rows ? opponentsHeight + gap : 0);
    const available = Math.max(1, header + h - handHeight - gap - middleTop);
    const size = Math.min(w, available);
    felt = horizontal
      ? {
          left: opponentsLeft,
          top: middleTop,
          width: opponentsWidth,
          height: Math.max(1, header + h - middleTop),
        }
      : {
          left: pad,
          top: middleTop + (available - size) / 2,
          width: w,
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
      i === active ? playBottom : undefined
    )
  );
  return {
    viewport,
    mode,
    fullSizePlayerIndices,
    focusedPlayerIndex: focus,
    field: fieldGeometry(felt, zoom),
    hands,
    rail,
  };
}

export type BoardLayout = ReturnType<typeof createBoardLayout>;
