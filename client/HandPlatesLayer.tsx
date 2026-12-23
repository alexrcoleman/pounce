import { observer } from "mobx-react-lite";
import { useBoardLayout } from "./BoardLayout";
import { useClientContext } from "./ClientContext";
import { useRoundEndSequence } from "./RoundEndSequence";
import styles from "./HandPlatesLayer.module.css";

export default observer(function HandPlatesLayer({
  visiblePlayerIndices,
}: {
  visiblePlayerIndices?: readonly number[];
}) {
  const { state } = useClientContext();
  const { rail, hands, focusedPlayerIndex } = useBoardLayout();
  const { isAnimating } = useRoundEndSequence();
  return (
    <>
      {rail && <div className={styles.rail} style={rail} />}
      {state.board!.players.map((player, i) => {
        const hand = hands[i];
        if (
          !hand.scale ||
          player.isSpectating ||
          (visiblePlayerIndices && !visiblePlayerIndices.includes(i))
        )
          return null;
        const { left, top, width, height, cardWidth, cardHeight, full } = hand;
        const piles = [
          player.pounceDeck,
          ...player.stacks,
          player.flippedDeck,
          player.deck,
        ];
        return (
          <div
            key={player.socketId ?? i}
            className={
              full && i !== focusedPlayerIndex
                ? styles.active
                : rail
                  ? styles.row
                  : styles.opponent
            }
            style={{ left, top, width, height }}
            aria-hidden="true"
          >
            {!isAnimating &&
              piles.map(
                (pile, column) =>
                  pile.length === 0 && (
                    <div
                      key={column}
                      className={styles.outline}
                      style={{
                        left: hand.columns[column] - left,
                        top:
                          (column === 0 ? hand.pounceTop : hand.workTop) - top,
                        width: cardWidth,
                        height: cardHeight,
                      }}
                    />
                  )
              )}
          </div>
        );
      })}
    </>
  );
});
