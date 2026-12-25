import { CardDnDItem } from "./CardDnDItem";
import { CardState, CursorLocation } from "../shared/GameUtils";
import { useDrop } from "react-dnd";
import { computed, toJS } from "mobx";
import { observer } from "mobx-react-lite";
import { couldMatch, peek } from "../shared/CardUtils";
import { useClientContext } from "./ClientContext";

type Props = {
  stack: CardState[];
  onDrop: (source: CardDnDItem) => void;
  left: number;
  top: number;
  width: number;
  height: number;
  cursorLocation: CursorLocation;
  onUpdateDragTarget: (location: CursorLocation) => void;
};

const verticalBuffer = 4;

function canDropOnSolitaireStack(
  item: CardDnDItem,
  stack: CardState[],
  hasEmptyStack: boolean
): boolean {
  const card = peek(stack);
  const highestCard = stack[0];
  if (card == null) {
    return true;
  }
  if (!couldMatch(item.card, card)) {
    return false;
  }
  if (item.card.value === card.value - 1) {
    return true;
  }
  if (item.card.value === highestCard.value + 1) {
    return hasEmptyStack;
  }
  return false;
}

export default observer(function StackDragTarget({
  onDrop,
  stack,
  left,
  top,
  width,
  height,
  cursorLocation,
  onUpdateDragTarget,
}: Props) {
  const card = toJS(peek(stack));
  const highestCard = toJS(stack[0]);
  const { state } = useClientContext();
  const hasEmptyStack = computed(() =>
    state.board!.players[state.getActivePlayerIndex()].stacks.some(
      (s) => s.length === 0
    )
  ).get();
  const [{ isOver, canDrop }, drop] = useDrop(
    () => ({
      accept: "card",
      drop: onDrop,
      collect: (monitor) => ({
        isOver: !!monitor.isOver(),
        canDrop: !!monitor.canDrop(),
      }),
      canDrop: (item) => canDropOnSolitaireStack(item, stack, hasEmptyStack),
      hover: () => onUpdateDragTarget(card ?? cursorLocation),
    }),
    [
      onDrop,
      onUpdateDragTarget,
      JSON.stringify(cursorLocation),
      stack,
      JSON.stringify(card),
      JSON.stringify(highestCard),
      hasEmptyStack,
    ]
  );
  return (
    <div
      style={
        {
          height: height + 2 * verticalBuffer,
          width,
          backgroundColor: isOver && canDrop ? "rgba(255,255,0,.5)" : "",
          outline: canDrop ? "1px solid yellow" : "",
          borderRadius: 4,
          position: "absolute",
          transform: `translate(${left}px, ${top - verticalBuffer}px)`,
          zIndex: canDrop ? 100 : undefined,
        } as any
      }
      ref={drop}
    />
  );
});
