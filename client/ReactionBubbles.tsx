import type { CSSProperties } from "react";
import { useEffect } from "react";
import { observer } from "mobx-react-lite";

import type { BoardState } from "../shared/GameUtils";
import { getReactionOption, type PlayerReaction } from "../shared/Reactions";
import { type BoardLayout, useBoardLayout } from "./BoardLayout";
import { useClientContext } from "./ClientContext";
import styles from "./ReactionBubbles.module.css";

const REACTION_BUBBLE_DURATION_MS = 4800;
const REACTION_PLATE_TOP_OFFSET = 24;
const REACTION_FIELD_EDGE_INSET = 46;
const POSTGAME_SCOREBOARD_MAX_WIDTH = 600;
const POSTGAME_SCOREBOARD_MIN_WIDTH = 280;
const POSTGAME_SCOREBOARD_MAX_HEIGHT = 360;
const POSTGAME_SCOREBOARD_MIN_HEIGHT = 180;

type ReactionBubblePresentation = "board" | "postgame";

export default observer(function ReactionBubbles({
  presentation = "board",
}: {
  presentation?: ReactionBubblePresentation;
}) {
  const { state } = useClientContext();
  const board = state.board;
  const layout = useBoardLayout();

  if (!board || state.reactions.length === 0) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={styles.layer}
      data-presentation={presentation}
    >
      {state.reactions.map((reaction) => (
        <ReactionBubble
          board={board}
          key={reaction.eventId}
          layout={layout}
          presentation={presentation}
          reaction={reaction}
        />
      ))}
    </div>
  );
});

function ReactionBubble({
  board,
  layout,
  presentation,
  reaction,
}: {
  board: BoardState;
  layout: BoardLayout;
  presentation: ReactionBubblePresentation;
  reaction: PlayerReaction;
}) {
  const { state } = useClientContext();
  const option = getReactionOption(reaction.reactionId);
  const anchor = getBubbleAnchor({
    board,
    layout,
    presentation,
    reaction,
  });

  useEffect(() => {
    const timeoutId = window.setTimeout(
      () => state.removeReaction(reaction.eventId),
      REACTION_BUBBLE_DURATION_MS
    );
    return () => window.clearTimeout(timeoutId);
  }, [reaction.eventId, state]);

  if (!option || !anchor) {
    return null;
  }

  return (
    <span
      className={styles.bubble}
      style={
        {
          "--reaction-color": reaction.playerColor,
          "--reaction-arc-x": `${anchor.arcX}px`,
          "--reaction-arc-y": `${anchor.arcY}px`,
          "--reaction-rotation": `${anchor.rotation}deg`,
          "--reaction-travel-x": `${anchor.travelX}px`,
          "--reaction-travel-y": `${anchor.travelY}px`,
          "--reaction-x": `${anchor.x}px`,
          "--reaction-y": `${anchor.y}px`,
        } as CSSProperties
      }
      title={`${reaction.playerName}: ${option.label}`}
    >
      {option.emoji}
    </span>
  );
}

function getBubbleAnchor({
  board,
  layout,
  presentation,
  reaction,
}: {
  board: BoardState;
  layout: BoardLayout;
  presentation: ReactionBubblePresentation;
  reaction: PlayerReaction;
}) {
  const player = board.players[reaction.playerIndex];
  if (!player || player.isSpectating) {
    return null;
  }

  const hash = hashString(reaction.eventId);
  const hand = layout.hands[reaction.playerIndex];
  if (!hand?.scale) return null;
  const { field } = layout;
  const fieldCenter: [number, number] = [
    field.left + field.width / 2,
    field.top + field.height / 2,
  ];
  const x = clamp(
    fieldCenter[0],
    hand.left + 0.15 * hand.width,
    hand.left + 0.85 * hand.width
  );
  const y =
    hand.top + (REACTION_PLATE_TOP_OFFSET + ((hash >>> 11) % 18)) * hand.scale;
  const fieldTarget =
    presentation === "postgame"
      ? getPostGameScoreboardTarget({
          hash,
          layout,
          fallbackCenter: fieldCenter,
        })
      : getNearestFieldEdgeTarget({
          layout,
          startX: x,
          startY: y,
        });
  const travelX = fieldTarget.x - x;
  const travelY = fieldTarget.y - y;
  const travelLength = Math.hypot(travelX, travelY);
  const arcDistance = 18 + ((hash >>> 17) % 22);
  const arcSign = (hash >>> 23) % 2 === 0 ? 1 : -1;
  const arcX =
    travelLength > 0 ? (-travelY / travelLength) * arcDistance * arcSign : 0;
  const arcY =
    (travelLength > 0
      ? (travelX / travelLength) * arcDistance * arcSign
      : -arcDistance) - 18;

  return {
    rotation: ((hash >>> 28) % 19) - 9,
    arcX,
    arcY,
    travelX,
    travelY,
    x,
    y,
  };
}

function getPostGameScoreboardTarget({
  fallbackCenter,
  hash,
  layout,
}: {
  fallbackCenter: [number, number];
  hash: number;
  layout: BoardLayout;
}) {
  const { height, width } = layout.viewport;
  const centerX = width > 0 ? width / 2 : fallbackCenter[0];
  const centerY = height > 0 ? height / 2 : fallbackCenter[1];
  const scoreboardWidth =
    width > 0
      ? clamp(
          width - 48,
          POSTGAME_SCOREBOARD_MIN_WIDTH,
          POSTGAME_SCOREBOARD_MAX_WIDTH
        )
      : POSTGAME_SCOREBOARD_MAX_WIDTH;
  const scoreboardHeight =
    height > 0
      ? clamp(
          height * 0.5,
          POSTGAME_SCOREBOARD_MIN_HEIGHT,
          POSTGAME_SCOREBOARD_MAX_HEIGHT
        )
      : POSTGAME_SCOREBOARD_MAX_HEIGHT;

  return {
    x: centerX + getSignedHashUnit(hash, 7) * scoreboardWidth * 0.42,
    y: centerY - 12 + getSignedHashUnit(hash, 17) * scoreboardHeight * 0.3,
  };
}

function getNearestFieldEdgeTarget({
  layout,
  startX,
  startY,
}: {
  layout: BoardLayout;
  startX: number;
  startY: number;
}) {
  const { field } = layout;
  const inset = REACTION_FIELD_EDGE_INSET * field.scale;
  const { left: fieldLeft, top: fieldTop } = field;
  const fieldRight = fieldLeft + field.width;
  const fieldBottom = fieldTop + field.height;
  const targetLeft = Math.min(fieldLeft, fieldRight) + inset;
  const targetRight = Math.max(fieldLeft, fieldRight) - inset;
  const targetTop = Math.min(fieldTop, fieldBottom) + inset;
  const targetBottom = Math.max(fieldTop, fieldBottom) - inset;
  const clampedX = clamp(startX, targetLeft, targetRight);
  const clampedY = clamp(startY, targetTop, targetBottom);
  const edgeCandidates = [
    { x: targetLeft, y: clampedY },
    { x: targetRight, y: clampedY },
    { x: clampedX, y: targetTop },
    { x: clampedX, y: targetBottom },
  ];

  return edgeCandidates.reduce((nearest, point) =>
    getDistanceSquared([point.x, point.y], [startX, startY]) <
    getDistanceSquared([nearest.x, nearest.y], [startX, startY])
      ? point
      : nearest
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function getDistanceSquared(a: [number, number], b: [number, number]) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
}

function getSignedHashUnit(hash: number, shift: number) {
  return (((hash >>> shift) & 0xff) / 255) * 2 - 1;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
