import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";

import { BoardState } from "../shared/GameUtils";
import { fieldPoint, type Point } from "./cardLayout";
import {
  createBoardLayout,
  type BoardLayout as TableLayout,
  type Viewport,
} from "./tableLayout";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

export type { BoardLayoutArea, BoardLayoutMode } from "./tableLayout";
export type BoardLayout = TableLayout & { piles: Point[] };

const BoardLayoutContext = createContext<BoardLayout | null>(null);

export function BoardLayoutProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: BoardLayout;
}) {
  return (
    <BoardLayoutContext.Provider value={value}>
      {children}
    </BoardLayoutContext.Provider>
  );
}

export function useBoardLayout() {
  const layout = useContext(BoardLayoutContext);
  if (!layout) throw new Error("Missing board layout");
  return layout;
}

export function useResponsiveBoardLayout({
  activePlayerIndex,
  board,
  focusedPlayerIndex,
  isLeftHanded,
  isTouchDevice,
  zoom,
  solo,
}: {
  activePlayerIndex: number;
  board: BoardState;
  focusedPlayerIndex: number | null;
  isLeftHanded: boolean;
  isTouchDevice: boolean;
  zoom: number;
  solo: boolean;
}) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ width: 0, height: 0 });
  const ref = useCallback((element: HTMLDivElement | null) => {
    setNode(element);
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!node) {
      return;
    }
    const updateViewport = () => {
      const rect = node.getBoundingClientRect();
      const nextViewport = { width: rect.width, height: rect.height };
      setViewport((current) =>
        current.width === nextViewport.width &&
        current.height === nextViewport.height
          ? current
          : nextViewport
      );
    };

    updateViewport();
    window.addEventListener("resize", updateViewport);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateViewport);
      resizeObserver.observe(node);
    }

    return () => {
      window.removeEventListener("resize", updateViewport);
      resizeObserver?.disconnect();
    };
  }, [node]);

  const isReady = viewport.width > 0 && viewport.height > 0;

  const playerCount = board.players.length;
  const stacks = board.players[activePlayerIndex]?.stacks;
  const longestRun = stacks
    ? Math.max(...stacks.map((stack) => stack.length))
    : 0;
  const table = useMemo(
    () =>
      createBoardLayout({
        playerCount,
        longestRun,
        activePlayerIndex,
        focusedPlayerIndex,
        viewport,
        isTouchDevice,
        isLeftHanded,
        zoom,
        solo,
      }),
    [
      playerCount,
      longestRun,
      activePlayerIndex,
      focusedPlayerIndex,
      viewport,
      isTouchDevice,
      isLeftHanded,
      zoom,
      solo,
    ]
  );
  // MobX updates shared coordinates in place. Hand contents and pile
  // occupancy have no bearing on where a shared card is displayed.
  const pileKey = board.pileLocs.map(([x, y]) => x + "," + y).join("|");
  const layout = useMemo(
    () => ({
      ...table,
      piles: board.pileLocs.map((point) => fieldPoint(table.field, point)),
    }),
    [table, board, pileKey]
  );

  return { isReady, layout, ref };
}
