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
import { fieldPosition } from "./cardLayout";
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
  const ref = useRef<HTMLDivElement>(null);
  const { field } = useBoardLayout();
  const positionAt = (loc: XYCoord) => {
    const rect = ref.current!.getBoundingClientRect();
    return fieldPosition(
      field,
      loc.x - rect.left - field.cardWidth / 2,
      loc.y - rect.top - field.cardHeight / 2
    );
  };
  const lastUpdateRef = useRef({ key: "", time: 0 });
  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: ["card", "field_stack"],
      drop: (item: CardDnDItem | FieldStackDnDItem, monitor) => {
        const loc = monitor.getClientOffset();
        if (!ref.current || !loc) return;
        const position = positionAt(loc);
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

        const position = quantizeFieldCursorPosition(positionAt(loc));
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
