import { CardDnDItem, isMultiCardSolitaireDrag } from "./CardDnDItem";
import { CardState, CursorLocation } from "../shared/GameUtils";
import { useDrop } from "react-dnd";
import { useRef } from "react";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";
import { observer } from "mobx-react-lite";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  FIELD_STACK_CARD_GAP,
} from "../shared/CardLocations";
import { CARD_BASE_SCALE } from "./cardLayout";
import styles from "./Board.module.css";

type Props = {
  card: CardState | null;
  stackHeight: number;
  stackIndex: number;
  onPreviewPileChange: (index: number | null) => void;
  onDrop: (source: CardDnDItem) => void;
  left: number;
  top: number;
  scale?: number;
  rotate: number;
  onUpdateDragTarget: (location: CursorLocation) => void;
};

const buffer = 20;

function canPlayHere(item: CardDnDItem, top: CardState | null) {
  return (
    top != null &&
    !isMultiCardSolitaireDrag(item) &&
    item.card.value === top.value + 1 &&
    item.card.suit === top.suit
  );
}

export default observer(function FieldStackDragTarget({
  card,
  onDrop,
  stackHeight,
  stackIndex,
  onPreviewPileChange,
  left,
  top,
  scale = 1,
  rotate,
  onUpdateDragTarget,
}: Props) {
  const lastUpdateRef = useRef(0);
  const [{ isOver, dragged }, drop] = useDrop(
    () => ({
      accept: "card",
      drop: (item: CardDnDItem) => onDrop(item),
      collect: (monitor) => ({
        isOver: !!monitor.isOver(),
        dragged: monitor.getItemType() === "card" ? monitor.getItem() : null,
      }),
      canDrop: (item) => canPlayHere(item, card),
      hover: () => {
        if (Date.now() >= lastUpdateRef.current + 1000) {
          lastUpdateRef.current = Date.now();
          card && onUpdateDragTarget(card);
        }
      },
    }),
    [onDrop, card]
  );
  // The top card can change under a stationary pointer before the next
  // drag monitor update. Clear the highlight as soon as a rival wins.
  const canDrop = dragged != null && canPlayHere(dragged, card);
  useIsomorphicLayoutEffect(() => {
    if (!isOver || !canDrop) return;
    onPreviewPileChange(stackIndex);
    return () => onPreviewPileChange(null);
  }, [canDrop, isOver, onPreviewPileChange, stackIndex]);

  if (stackHeight === 0 || !dragged) {
    return null;
  }
  const cardWidth = CARD_WIDTH * CARD_BASE_SCALE * scale;
  const cardHeight = CARD_HEIGHT * CARD_BASE_SCALE * scale;
  const stackGap = Math.max(stackHeight - 1, 0) * FIELD_STACK_CARD_GAP * scale;
  const targetWidth = cardWidth + 2 * buffer;
  const targetHeight = cardHeight + stackGap + 2 * buffer;
  return (
    <div
      className={styles.centerDragTarget}
      data-can-drop={canDrop ? "true" : "false"}
      data-is-over={isOver && canDrop ? "true" : "false"}
      style={{
        height: targetHeight,
        width: targetWidth,
        position: "absolute",
        transformOrigin: `${buffer + cardWidth / 2}px ${
          buffer + stackGap + cardHeight / 2
        }px`,
        transform: `translate(${left - buffer}px, ${
          top - buffer
        }px) rotate(${rotate}deg)`,
      }}
      ref={drop}
    />
  );
});
