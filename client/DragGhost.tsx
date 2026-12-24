import { useRef, type CSSProperties } from "react";
import { observer } from "mobx-react-lite";
import { CARD_HEIGHT, CARD_WIDTH } from "../shared/CardLocations";
import type { CardState } from "../shared/GameUtils";
import CardFace from "./CardFace";
import {
  getCardKey,
  getLandingDurationMs,
  getRemainingDragFraction,
  nearestRotation,
  type CardScreenGeometry,
} from "./cardGeometry";
import { useClientContext } from "./ClientContext";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

type GhostPosition = {
  previewPile: number | null;
  rect: DOMRect;
  opacity: number;
  angle: number;
  scale: number;
};
export type DragGhosts = Map<string, () => GhostPosition | null>;

export function takeDragGhost(dragGhosts: DragGhosts, key: string) {
  const take = dragGhosts.get(key);
  dragGhosts.delete(key);
  return take?.();
}

export const DragGhost = observer(function DragGhost({
  card,
  pile,
  previewPile = null,
  className,
  style,
}: {
  card: CardState;
  pile?: CardState[];
  previewPile?: number | null;
  className: string;
  style: CSSProperties;
}) {
  const { dragGhosts } = useClientContext();
  const ref = useRef<HTMLDivElement>(null);
  const key = getCardKey(card);
  // An opponent's target determines whether to bounce back on release.
  // Moving between targets must not turn or replace the held card.
  const target = useRef(previewPile);
  useIsomorphicLayoutEffect(() => {
    target.current = previewPile;
  }, [previewPile]);

  useIsomorphicLayoutEffect(() => {
    const node = ref.current!;
    // A center pile travels as one face. Solitaire previews have one per card.
    const keys = pile ? pile.map(getCardKey) : [key];
    let position: GhostPosition | undefined;

    const capture = () => {
      if (position !== undefined) return position;
      // A local preview is hidden offscreen until the first pointer update.
      const rect = node.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        getComputedStyle(node).visibility !== "visible"
      ) {
        return null;
      }
      position = {
        rect,
        opacity: Number(getComputedStyle(node.parentElement!).opacity),
        angle: 0,
        scale: rect.width / CARD_WIDTH,
        previewPile: target.current,
      };
      return position;
    };
    const take = () => {
      const result = capture();
      // The move can arrive before the hand clears.
      node.style.visibility = "hidden";
      return result;
    };

    keys.forEach((id) => dragGhosts.set(id, take));
    return () => {
      // When the preview unmounts first, keep its last painted position
      // available for this commit. Cancelled drags expire on the next frame.
      if (!keys.some((id) => dragGhosts.get(id) === take)) return;
      capture();
      requestAnimationFrame(() => {
        keys.forEach((id) => {
          if (dragGhosts.get(id) === take) dragGhosts.delete(id);
        });
      });
    };
  }, [dragGhosts, key, pile]);

  return (
    <div ref={ref} className={className} style={style}>
      <CardFace suit={card.suit} value={card.value} />
    </div>
  );
});

export function useDragHandoff(
  card: CardState,
  boardX: number,
  boardY: number,
  geometry: CardScreenGeometry,
  isRoundEnd: boolean
) {
  const { dragGhosts } = useClientContext();
  const ref = useRef<HTMLDivElement>(null);
  const key = getCardKey(card);
  const { centerX, centerY, rotationDegrees, screenScale } = geometry;
  const onField = geometry.area.type === "field";
  const previous = useRef({
    boardX,
    boardY,
    centerX,
    centerY,
    angle: rotationDegrees,
  });

  useIsomorphicLayoutEffect(() => {
    const from = previous.current;
    const node = ref.current;
    if (!node) return;
    // Layout changes move cards on screen without moving them on the board.
    const moved = boardX !== from.boardX || boardY !== from.boardY;
    const parent =
      moved && !isRoundEnd && dragGhosts.has(key) ? node.offsetParent : null;
    const ghost =
      parent && typeof node.getAnimations === "function"
        ? takeDragGhost(dragGhosts, key)
        : null;

    // Turn from the upright preview on drop. Later pile moves take the
    // shortest turn from the card's previous orientation.
    const angle =
      onField && !isRoundEnd
        ? nearestRotation(rotationDegrees, ghost?.angle ?? from.angle)
        : rotationDegrees;
    previous.current = { boardX, boardY, centerX, centerY, angle };
    if (angle !== rotationDegrees) {
      node.style.setProperty("--landing-angle", `${angle}deg`);
    } else if (node.style.getPropertyValue("--landing-angle")) {
      node.style.removeProperty("--landing-angle");
    }
    if (!ghost || !parent) return;

    const bounds = parent.getBoundingClientRect();
    const { rect, opacity } = ghost;
    const x = rect.left - bounds.left;
    const y = rect.top - bounds.top;
    const origin = { centerX: x + rect.width / 2, centerY: y + rect.height / 2 };
    const destination = { centerX, centerY };
    const fraction = getRemainingDragFraction(from, origin, destination);

    // Update the CSS transitions so later moves can still interrupt them.
    // With animations disabled there are no transitions to change.
    for (const animation of node.getAnimations()) {
      const { effect } = animation;
      if (
        !("transitionProperty" in animation) ||
        !(effect instanceof KeyframeEffect) ||
        !effect.setKeyframes
      ) {
        continue;
      }
      if (animation.transitionProperty === "opacity") {
        effect.setKeyframes([{ opacity }, { opacity: 1 }]);
      }
      if (animation.transitionProperty !== "transform") continue;
      const startScale = ghost.scale;
      const startAngle = onField
        ? ghost.angle
        : nearestRotation(ghost.angle, angle);
      const turn = angle - startAngle;
      const travelMs = Number(effect.getTiming().duration) * fraction;
      const duration = onField
        ? getLandingDurationMs(travelMs, turn, screenScale - startScale)
        : travelMs;
      if (!duration) {
        animation.cancel();
        continue;
      }

      const start = fraction > 0 ? origin : destination;
      const frames: Keyframe[] = [
        { transform: cardTransform(start, startScale, startAngle) },
      ];
      // A short slide can finish while the card keeps turning about its center.
      if (travelMs > 0 && travelMs < duration) {
        const offset = travelMs / duration;
        frames.push({
          offset,
          transform: cardTransform(
            destination,
            startScale + (screenScale - startScale) * offset,
            startAngle + turn * offset
          ),
          easing: "ease-out",
        });
      }
      frames.push({ transform: effect.getKeyframes()[1].transform });
      effect.setKeyframes(frames);
      if (fraction < 1) {
        effect.updateTiming({
          duration,
          easing: fraction === 0 ? "cubic-bezier(0.22, 0.45, 0.35, 1)" : "linear",
        });
      }
    }
  }, [
    boardX,
    boardY,
    centerX,
    centerY,
    dragGhosts,
    isRoundEnd,
    key,
    rotationDegrees,
    screenScale,
    onField,
  ]);

  return ref;
}

function cardTransform(
  { centerX, centerY }: Pick<CardScreenGeometry, "centerX" | "centerY">,
  scale: number,
  rotation: number
) {
  // Match the transform list in Card.module.css so rotation stays centered.
  const cx = CARD_WIDTH / 2;
  const cy = CARD_HEIGHT / 2;
  const x = centerX - cx * scale;
  const y = centerY - cy * scale;
  return (
    `translate(${x}px, ${y}px) scale(${scale}) ` +
    `translate(${cx}px, ${cy}px) rotate(${rotation}deg) translate(${-cx}px, ${-cy}px)`
  );
}
