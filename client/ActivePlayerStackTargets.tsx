import { observer } from "mobx-react-lite";
import { CursorLocation } from "../shared/GameUtils";
import { Move } from "../shared/MoveHandler";
import StackDragTarget from "./StackDragTarget";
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
  // Split the space between neighboring columns at the midpoint so each
  // release hits just one target, even when the card edges overlap.
  const width = hand.columns[2] - hand.columns[1];
  return (
    <>
      {stacks.map((stack, dest) => {
        const { top, height } = stackGeometry(hand, stack.length);
        return (
          <StackDragTarget
            onUpdateDragTarget={onUpdateDragHover}
            key={dest}
            left={hand.columns[dest + 1] + (hand.cardWidth - width) / 2}
            top={top}
            width={width}
            height={height}
            stack={stack}
            cursorLocation={{
              type: "solitaire_slot",
              player: activePlayerIndex,
              pileIndex: dest,
            }}
            onDrop={(item) => {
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
