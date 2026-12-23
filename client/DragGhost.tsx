import { useRef, type CSSProperties } from "react";
import { CARD_HEIGHT, CARD_WIDTH } from "../shared/CardLocations";
import type { CardState } from "../shared/GameUtils";
import CardFace from "./CardFace";
import {
  getCardKey,
  getRemainingDragFraction,
  type CardScreenGeometry,
} from "./cardGeometry";
import { useClientContext } from "./ClientContext";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

type GhostPosition = { rect: DOMRect; opacity: number };
export type DragGhosts = Map<string, () => GhostPosition | null>;

export function DragGhost({
  card,
  pile,
  className,
  style,
}: {
  card: CardState;
  pile?: CardState[];
  className: string;
  style: CSSProperties;
}) {
  const { dragGhosts } = useClientContext();
  const ref = useRef<HTMLDivElement>(null);
  const key = getCardKey(card);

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
      const opacity = Number(getComputedStyle(node.parentElement!).opacity);
      position = { rect, opacity };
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
}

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
  const { centerX, centerY, rotationDegrees } = geometry;
  const previous = useRef({ boardX, boardY, centerX, centerY });

  useIsomorphicLayoutEffect(() => {
    const from = previous.current;
    previous.current = { boardX, boardY, centerX, centerY };
    // Layout changes move cards on screen without moving them on the board.
    if (isRoundEnd || (boardX === from.boardX && boardY === from.boardY)) return;

    const take = dragGhosts.get(key);
    const node = ref.current;
    if (!take || !node?.offsetParent || !node.getAnimations) return;
    dragGhosts.delete(key);
    const ghost = take();
    if (!ghost) return;

    const parent = node.offsetParent.getBoundingClientRect();
    const { rect, opacity } = ghost;
    const x = rect.left - parent.left;
    const y = rect.top - parent.top;
    const fraction = getRemainingDragFraction(
      from,
      { centerX: x + rect.width / 2, centerY: y + rect.height / 2 },
      { centerX, centerY }
    );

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
      if (fraction === 0) {
        animation.cancel();
        continue;
      }

      const start = ghostTransform(x, y, rect.width, rotationDegrees);
      const end = effect.getKeyframes()[1].transform;
      effect.setKeyframes([{ transform: start }, { transform: end }]);
      if (fraction < 1) {
        // Continue the cursor's linear motion at its original speed.
        effect.updateTiming({
          duration: Number(effect.getTiming().duration) * fraction,
          easing: "linear",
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
  ]);

  return ref;
}

function ghostTransform(x: number, y: number, width: number, rotation: number) {
  // Match the transform list in Card.module.css so rotation stays centered.
  // Start upright at the nearest full turn to avoid spinning on short drops.
  const turn = Math.round(rotation / 360);
  const cx = CARD_WIDTH / 2;
  const cy = CARD_HEIGHT / 2;
  return (
    `translate(${x}px, ${y}px) scale(${width / CARD_WIDTH}) ` +
    `translate(${cx}px, ${cy}px) rotate(${turn}turn) translate(${-cx}px, ${-cy}px)`
  );
}
