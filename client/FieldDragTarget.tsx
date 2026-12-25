import { observer } from "mobx-react-lite";
import {
  CardDnDItem,
  FieldStackDnDItem,
  isMultiCardSolitaireDrag,
} from "./CardDnDItem";
import { useRef } from "react";
import { useDrop } from "react-dnd";
import { useBoardLayout } from "./BoardLayout";
import { fieldDropPosition } from "./cardLayout";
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
  const lastUpdateRef = useRef({ key: "", time: 0 });
  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: ["card", "field_stack"],
      drop: (item: CardDnDItem | FieldStackDnDItem, monitor) => {
        const position = fieldDropPosition(
          field,
          item.initialBoardPosition,
          monitor.getDifferenceFromInitialOffset()
        );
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

        const position = quantizeFieldCursorPosition(
          fieldDropPosition(
            field,
            item.initialBoardPosition,
            monitor.getDifferenceFromInitialOffset()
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
      ref={drop}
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
