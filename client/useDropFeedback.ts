import { when } from "mobx";
import { useRef, type RefObject } from "react";
import type { CardState } from "../shared/GameUtils";
import { useClientContext } from "./ClientContext";
import { takeDragGhost } from "./DragGhost";
import {
  getCardKey,
  getCardReturnMotion,
  getOpponentDropResult,
  isFieldCardConfirmed,
  type CardLocation,
  type CardScreenGeometry,
} from "./cardGeometry";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

type DragOwner = "local" | "opponent" | null;

export default function useDropFeedback(
  cardRef: RefObject<HTMLDivElement>,
  card: CardState,
  location: CardLocation,
  geometry: CardScreenGeometry,
  dragging: DragOwner,
  enabled: boolean
) {
  const { state, settings, dragGhosts } = useClientContext();
  const bodyRef = useRef<HTMLDivElement>(null);
  const phase = useRef<
    DragOwner | { pending: ReturnType<typeof readPosition> }
  >(null);
  const key = getCardKey(card);
  const active = enabled && settings.useAnimations;
  const onField = location.type === "field_stack";
  const confirmed =
    active && onField && isFieldCardConfirmed(state.serverBoard, location, key);
  const { centerX, centerY, screenScale, rotationDegrees } = geometry;

  useIsomorphicLayoutEffect(() => {
    const node = cardRef.current;
    const body = bodyRef.current;
    if (!active || !node?.animate || !body || screenScale <= 0) {
      phase.current = null;
      return;
    }
    if (dragging && !onField) {
      phase.current = dragging;
      return;
    }
    const previous = phase.current;
    if (!previous) return;
    phase.current = null;

    if (onField) {
      // Successful opponent plays are handled entirely by useDragHandoff.
      if (previous === "opponent") return;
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

    // Leave an opponent's snapshot available for the normal handoff if
    // their move arrives just after the cursor release.
    const opponent = previous === "opponent" ? dragGhosts.get(key)?.() : null;
    const result = () =>
      getOpponentDropResult(state, card, opponent?.previewPile ?? null);
    const outcome = previous === "opponent" ? result() : null;
    if (outcome === "none") return;

    // A legal solitaire move has already consumed the ghost. A rollback
    // uses the live card, while a local miss uses the last visible preview.
    const origin =
      typeof previous === "object"
        ? rollbackOrigin(node, previous.pending)
        : opponent ?? takeDragGhost(dragGhosts, key);
    if (!origin || !node.offsetParent) return;
    const parent = node.offsetParent.getBoundingClientRect();
    const dx = origin.rect.left + origin.rect.width / 2 - parent.left - centerX;
    const dy = origin.rect.top + origin.rect.height / 2 - parent.top - centerY;
    const motion = getCardReturnMotion(dx, dy, origin.angle, {
      rotationDegrees,
      screenScale,
    });
    if (!motion) return;
    const { x, y, turn, duration } = motion;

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
    const animations = [lift, flight];
    if (opponent) {
      // Carry the player's outline away from the contested pile.
      const edge = "color-mix(in srgb, var(--c) 65%, white)";
      animations.push(
        body.animate(
          [
            { outline: `2px solid ${edge}` },
            { outline: `2px solid ${edge}`, offset: 0.5 },
            { outline: "2px solid transparent" },
          ],
          { duration }
        )
      );
    }

    const cancel = () => animations.forEach((effect) => effect.cancel());
    if (!opponent || outcome !== "pending") return cancel;

    // Our optimistic play could still be rejected. Freeze at release and
    // preserve the handoff position in case this opponent actually won.
    animations.forEach((effect) => effect.pause());
    const retained = () => opponent;
    dragGhosts.set(key, retained);
    const expire = () => {
      if (dragGhosts.get(key) === retained) dragGhosts.delete(key);
    };
    const dispose = when(
      () => result() !== "pending",
      () => {
        if (result() === "lost") {
          animations.forEach((effect) => effect.play());
        } else {
          cancel();
        }
        requestAnimationFrame(expire);
      }
    );
    return () => {
      dispose();
      cancel();
      requestAnimationFrame(expire);
    };
  }, [
    active,
    cardRef,
    centerX,
    centerY,
    confirmed,
    dragGhosts,
    dragging,
    key,
    onField,
    rotationDegrees,
    screenScale,
    state,
  ]);

  return bodyRef;
}

function rollbackOrigin(
  node: HTMLElement,
  pending: ReturnType<typeof readPosition>
) {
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
