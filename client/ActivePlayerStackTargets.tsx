import { observer } from "mobx-react-lite";
import { CursorLocation } from "../shared/GameUtils";
import { Move } from "../shared/MoveHandler";
import { CardDnDItem } from "./CardDnDItem";
import StackDragTarget, {
  DropClientOffset,
  canDropOnSolitaireStack,
} from "./StackDragTarget";
import { useClientContext } from "./ClientContext";
import { useBoardLayout } from "./BoardLayout";
import { stackGeometry } from "./cardLayout";

export default observer(function ActivePlayerStackTargets({
  onUpdateDragHover,
  executeMove,
}: {
  onUpdateDragHover: (location: CursorLocation) => void;
  executeMove: (move: Move) => void;
}) {
  const { state } = useClientContext();
  const layout = useBoardLayout();
  const activePlayerIndex = state.getActivePlayerIndex();
  if (activePlayerIndex === -1) {
    return null;
  }
  const stacks = state.board!.players[activePlayerIndex].stacks;
  const hand = layout.hands[activePlayerIndex];
  const hasEmptyStack = stacks.some((stack) => stack.length === 0);
  const stackTargets = stacks.map((stack, index) => {
    const left = hand.columns[index + 1];
    const { top, height: visualHeight } = stackGeometry(hand, stack.length);
    const visualWidth = hand.cardWidth;
    return {
      index,
      left,
      stack,
      visualHeight,
      centerX: left + visualWidth / 2,
      top,
    };
  });
  const resolveDropStackIndex = (
    item: CardDnDItem,
    fallbackIndex: number,
    clientOffset?: DropClientOffset | null
  ): number => {
    if (!clientOffset) {
      return fallbackIndex;
    }

    const candidates = stackTargets.filter((target) =>
      canDropOnSolitaireStack(item, target.stack, hasEmptyStack)
    );
    if (candidates.length === 0) {
      return fallbackIndex;
    }

    return candidates.reduce((best, candidate) => {
      const bestDistance = getStackDropDistance(clientOffset, best);
      const candidateDistance = getStackDropDistance(clientOffset, candidate);
      return candidateDistance < bestDistance ? candidate : best;
    }, candidates[0]).index;
  };
  return (
    <>
      {stackTargets.map(({ stack, index, left, top, visualHeight }) => {
        return (
          <StackDragTarget
            onUpdateDragTarget={onUpdateDragHover}
            key={index}
            left={left}
            top={top}
            width={hand.cardWidth}
            height={visualHeight}
            stack={stack}
            cursorLocation={{
              type: "solitaire_slot",
              player: activePlayerIndex,
              pileIndex: index,
            }}
            onDrop={(item: CardDnDItem, clientOffset) => {
              const dest = resolveDropStackIndex(item, index, clientOffset);
              if (item.source.type === "solitaire") {
                executeMove({
                  type: "s2s",
                  source: item.source.pileIndex,
                  dest,
                  count:
                    stacks[item.source.pileIndex].length -
                    item.source.slotIndex,
                });
              } else {
                executeMove({
                  type: "c2s",
                  source: item.source.type === "pounce" ? "pounce" : "deck",
                  dest,
                });
              }
            }}
          />
        );
      })}
    </>
  );
});

function getStackDropDistance(
  clientOffset: DropClientOffset,
  target: { centerX: number; top: number; visualHeight: number }
): number {
  const dx = clientOffset.x - target.centerX;
  // Measure to the whole run. Near its ends a short neighboring pile
  // may have a closer center even when the pointer is over this column.
  const dy = Math.max(
    0,
    target.top - clientOffset.y,
    clientOffset.y - target.top - target.visualHeight
  );
  return dx * dx + dy * dy;
}
