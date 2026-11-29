import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";

import {
  CARD_HEIGHT,
  CARD_WIDTH,
  getBoardPileCardLocation,
} from "../shared/CardLocations";
import type { BoardState } from "../shared/GameUtils";
import styles from "./AIScanRays.module.css";
import { useBoardLayout } from "./BoardLayout";
import type { DisplayAICenterScan } from "./SocketState";
import { CARD_BASE_SCALE } from "./cardLayout";

type Point = [number, number];

export default observer(function AIScanRays({
  board,
  scans,
  getOrigin,
  animate,
}: {
  board: BoardState;
  scans: readonly DisplayAICenterScan[];
  getOrigin: (playerIndex: number) => Point | null;
  animate: boolean;
}) {
  const layout = useBoardLayout();
  const [lastExpiry, setLastExpiry] = useState(0);
  const now = Math.max(lastExpiry, Date.now());
  const activeScans = scans.filter(({ expiresAt }) => expiresAt > now);
  const nextExpiry = Math.min(...activeScans.map(({ expiresAt }) => expiresAt));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const elapsed = window.setTimeout(
      () => setLastExpiry(nextExpiry),
      Math.max(0, Math.ceil(nextExpiry - Date.now()))
    );
    return () => window.clearTimeout(elapsed);
  }, [nextExpiry]);

  if (activeScans.length === 0) return null;
  const fieldArea = { type: "field" } as const;
  const fieldCardScale = layout.getScale(fieldArea) * CARD_BASE_SCALE;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={styles.overlay}
      data-animated={animate ? "true" : undefined}
    >
      {activeScans.map((scan) => {
        const player = board.players[scan.playerIndex];
        if (!player || player.socketId != null || player.isSpectating) return null;
        const origin = getOrigin(scan.playerIndex);
        if (!origin) return null;
        const [x1, y1] = origin;
        const targets = scan.piles.flatMap((pileIndex) => {
          if (!board.pileLocs[pileIndex] || !board.piles[pileIndex]) return [];
          const topIndex = Math.max(0, board.piles[pileIndex].length - 1);
          const [x, y] = layout.mapPoint(
            getBoardPileCardLocation(board, pileIndex, topIndex),
            fieldArea
          );
          return [{
            pileIndex,
            x2: x + (CARD_WIDTH * fieldCardScale) / 2,
            y2: y + (CARD_HEIGHT * fieldCardScale) / 2,
          }];
        });
        if (targets.length === 0) return null;

        return (
          <g
            key={scan.playerIndex}
            className={styles.scan}
            data-scan-kind={scan.kind}
            fill={player.color}
            stroke={player.color}
          >
            {targets.map(({ pileIndex, x2, y2 }) => (
              <g key={pileIndex}>
                <line className={styles.edge} x1={x1} y1={y1} x2={x2} y2={y2} />
                <line className={styles.beam} x1={x1} y1={y1} x2={x2} y2={y2} />
                <circle className={styles.marker} cx={x2} cy={y2} r={3} />
              </g>
            ))}
            <circle className={styles.marker} cx={x1} cy={y1} r={4} />
          </g>
        );
      })}
    </svg>
  );
});
