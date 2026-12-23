import { useRef, type RefObject } from "react";
import type { CardState } from "../shared/GameUtils";
import { useClientContext } from "./ClientContext";
import { takeDragGhost } from "./DragGhost";
import {
  getCardKey,
  nearestRotation,
  type CardLocation,
  type CardScreenGeometry,
} from "./cardGeometry";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

/** Only give feedback for the current player's actual drag. A card on the
 * optimistic board may still lose a race for its pile. */
export default function useDropFeedback(
  cardRef: RefObject<HTMLDivElement>,
  card: CardState,
  location: CardLocation,
  geometry: CardScreenGeometry,
  isDragging: boolean,
  enabled: boolean
) {
  const { state, settings, dragGhosts } = useClientContext();
  const bodyRef = useRef<HTMLDivElement>(null);
  const phase = useRef<
    "idle" | "dragging" | { pending: ReturnType<typeof readPosition> }
  >("idle");
  const key = getCardKey(card);
  const active = enabled && settings.useAnimations;
  const onField = location.type === "field_stack";
  const placed =
    active && onField
      ? state.serverBoard?.piles[location.stackIndex]?.[location.cardIndex]
      : undefined;
  const confirmed = !!placed && getCardKey(placed) === key;
  const { centerX, centerY, screenScale, rotationDegrees } = geometry;

  useIsomorphicLayoutEffect(() => {
    const node = cardRef.current;
    const body = bodyRef.current;
    if (!active || !node?.animate || !body || screenScale <= 0) {
      phase.current = "idle";
      return;
    }
    if (isDragging && !onField) {
      phase.current = "dragging";
      return;
    }
    const previous = phase.current;
    if (previous === "idle") return;
    phase.current = "idle";

    if (onField) {
      if (!confirmed) {
        phase.current = { pending: readPosition(node) };
        return;
      }
      const pulse = body.animate(
        [
          { scale: 1, boxShadow: "0 0 0 0 #bcffda00" },
          { scale: 0.94, boxShadow: "0 0 0 4px #bcffda", offset: 0.19 },
          { scale: 1.04, boxShadow: "0 0 0 8px #8dfbc6bc", offset: 0.46 },
          { scale: 1, boxShadow: "0 0 0 14px #8dfbc600" },
        ],
        { id: "play-confirmed", duration: 360, easing: "ease-out" }
      );
      return () => pulse.cancel();
    }

    // A legal move to solitaire has already consumed the preview. A local
    // miss leaves it available. A rollback starts from the live card instead.
    const origin =
      previous === "dragging"
        ? takeDragGhost(dragGhosts, key)
        : rollbackOrigin(node, previous.pending);
    if (!origin || !node.offsetParent) return;
    const parent = node.offsetParent.getBoundingClientRect();
    const dx = origin.rect.left + origin.rect.width / 2 - parent.left - centerX;
    const dy = origin.rect.top + origin.rect.height / 2 - parent.top - centerY;
    const distance = Math.hypot(dx, dy);
    if (distance < 8) return;

    // Move the face inside its home slot. The slot remains available for
    // another drag even before the card has finished returning.
    const radians = rotationDegrees * Math.PI / 180;
    const x = (dx * Math.cos(radians) + dy * Math.sin(radians)) / screenScale;
    const y = (dy * Math.cos(radians) - dx * Math.sin(radians)) / screenScale;
    const turn = nearestRotation(origin.angle, rotationDegrees) - rotationDegrees;
    const duration = Math.min(340, 190 + distance * 0.32);
    // A rollback can also start the deck's flip and slide transitions.
    for (const effect of node.getAnimations({ subtree: true })) {
      if ("transitionProperty" in effect) effect.cancel();
    }
    const layer = {
      zIndex: 10000,
      boxShadow: "none",
      outlineColor: "transparent",
    };
    const lift = node.animate(
      [{ ...layer, opacity: origin.opacity }, { ...layer, opacity: 1 }],
      { id: "return-layer", duration }
    );
    const flight = body.animate(
      [
        {
          translate: `${x}px ${y}px`,
          rotate: `${turn}deg`,
          scale: origin.scale / screenScale,
          boxShadow: "0 8px 18px #0005",
          pointerEvents: "none",
          easing: "cubic-bezier(.3, .08, .26, 1)",
        },
        {
          translate: `${-0.02 * x}px ${-0.02 * y}px`,
          rotate: "0deg",
          scale: 0.97,
          boxShadow: "0 1px 2px #0002",
          pointerEvents: "none",
          offset: 0.78,
          easing: "ease-out",
        },
        {
          translate: "0px 0px",
          rotate: "0deg",
          scale: 1,
          boxShadow: "none",
          pointerEvents: "none",
        },
      ],
      { id: "return-card", duration }
    );
    return () => {
      lift.cancel();
      flight.cancel();
    };
  }, [
    active,
    cardRef,
    centerX,
    centerY,
    confirmed,
    dragGhosts,
    isDragging,
    key,
    onField,
    rotationDegrees,
    screenScale,
  ]);

  return bodyRef;
}

function rollbackOrigin(node: HTMLElement, pending: ReturnType<typeof readPosition>) {
  // If rejection and placement share a frame, the browser can cancel the
  // original transition and already report the slot's position.
  const returning = node.getAnimations().some(
    (effect) =>
      "transitionProperty" in effect && effect.transitionProperty === "transform"
  );
  return returning ? readPosition(node) : pending;
}

function readPosition(node: HTMLElement) {
  const style = getComputedStyle(node);
  const transform = new DOMMatrixReadOnly(style.transform);
  return {
    rect: node.getBoundingClientRect(),
    opacity: Number(style.opacity),
    scale: Math.hypot(transform.a, transform.b),
    angle: Math.atan2(transform.b, transform.a) * 180 / Math.PI,
  };
}
