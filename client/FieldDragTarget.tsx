import { observer } from "mobx-react-lite";
import {
  CardDnDItem,
  FieldStackDnDItem,
  isMultiCardSolitaireDrag,
} from "./CardDnDItem";
import { MutableRefObject, useRef } from "react";
import type { XYCoord } from "react-dnd";

import { useDrop } from "react-dnd";
import { useBoardLayout } from "./BoardLayout";
import { fieldPosition, type Field } from "./cardLayout";
import type { CursorLocation } from "../shared/GameUtils";
import styles from "./Board.module.css";

const FIELD_CURSOR_UPDATE_INTERVAL_MS = 500;
const FIELD_CURSOR_POSITION_STEP = 0.05;

type Props = {
  onDrop: (item: CardDnDItem, position: [number, number]) => void;
  onMoveFieldStack: (
    item: FieldStackDnDItem,
    position: [number, number]
  ) => void;
  onUpdateDragTarget: (location: CursorLocation) => void;
};
export default observer(function FieldDragTarget({
  onDrop,
  onMoveFieldStack,
  onUpdateDragTarget,
}: Props) {
  const { field } = useBoardLayout();
  const ref = useRef<HTMLDivElement>(null);
  const lastUpdateRef = useRef({ key: "", time: 0 });
  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: ["card", "field_stack"],
      drop: (item: CardDnDItem | FieldStackDnDItem, monitor) => {
        const loc = monitor.getClientOffset();
        let position: [number, number] = [0.5, 0.5];
        if (ref.current && loc) {
          position =
            "card" in item
              ? getCardDropPosition(
                  field,
                  ref.current,
                  item,
                  monitor.getDifferenceFromInitialOffset(),
                  monitor.getSourceClientOffset() ?? loc
                )
              : getStackDropPosition(
                  field,
                  item,
                  monitor.getDifferenceFromInitialOffset()
                );
        }
        if ("card" in item) {
          onDrop(item, position);
        } else {
          onMoveFieldStack(item, position);
        }
      },
      collect: (monitor) => ({
        isOver: !!monitor.isOver(),
        canDrop: !!monitor.canDrop(),
      }),
      canDrop: (item) =>
        !("card" in item) ||
        (!isMultiCardSolitaireDrag(item) && item.card.value === 1),
      hover: (item: CardDnDItem | FieldStackDnDItem, monitor) => {
        if (
          !("card" in item) ||
          isMultiCardSolitaireDrag(item) ||
          item.card.value !== 1
        ) {
          return;
        }

        const loc = monitor.getClientOffset();
        if (!ref.current || !loc) {
          return;
        }

        const position = quantizeFieldCursorPosition(
          getCardDropPosition(
            field,
            ref.current,
            item,
            monitor.getDifferenceFromInitialOffset(),
            monitor.getSourceClientOffset() ?? loc
          )
        );
        const key = position.join(":");
        const now = Date.now();
        if (
          key === lastUpdateRef.current.key ||
          now < lastUpdateRef.current.time + FIELD_CURSOR_UPDATE_INTERVAL_MS
        ) {
          return;
        }

        lastUpdateRef.current = { key, time: now };
        onUpdateDragTarget({
          type: "field_slot",
          position,
        });
      },
    }),
    [field, onDrop, onMoveFieldStack, onUpdateDragTarget]
  );
  if (!canDrop) {
    return null;
  }
  return (
    <div
      className={styles.centerDragTarget}
      data-can-drop={canDrop ? "true" : "false"}
      data-is-over={isOver && canDrop ? "true" : "false"}
      style={{
        position: "absolute",
        left: field.left,
        top: field.top,
        width: field.width,
        height: field.height,
      }}
      ref={(item) => {
        drop(item);
        (ref as MutableRefObject<HTMLDivElement | null>).current = item;
      }}
    />
  );
});

function getCardDropPosition(
  field: Field,
  element: HTMLDivElement,
  item: CardDnDItem,
  dragDelta: XYCoord | null,
  fallbackLoc: XYCoord
): [number, number] {
  // The card origin and field are both relative to the board. Keep the
  // original grab offset, including when the page has safe-area padding.
  if (dragDelta) {
    const [x, y] = item.initialClientPosition;
    return fieldPosition(
      field,
      x + dragDelta.x - field.left,
      y + dragDelta.y - field.top
    );
  }
  const rect = element.getBoundingClientRect();
  return fieldPosition(
    field,
    fallbackLoc.x - rect.left,
    fallbackLoc.y - rect.top
  );
}

function getStackDropPosition(
  field: Field,
  item: FieldStackDnDItem,
  dragDelta: XYCoord | null
): [number, number] {
  if (!dragDelta) return item.initialPosition;
  const [x, y] = item.initialPosition;
  return [
    field.rangeX ? x + dragDelta.x / field.rangeX : x,
    field.rangeY ? y + dragDelta.y / field.rangeY : y,
  ];
}

function quantizeFieldCursorPosition(
  position: [number, number]
): [number, number] {
  return [
    quantizeFieldCursorCoordinate(position[0]),
    quantizeFieldCursorCoordinate(position[1]),
  ];
}

function quantizeFieldCursorCoordinate(value: number): number {
  return Number(
    (
      Math.round(value / FIELD_CURSOR_POSITION_STEP) *
      FIELD_CURSOR_POSITION_STEP
    ).toFixed(2)
  );
}
