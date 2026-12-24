import { DragGhost } from "./DragGhost";
import {
  getCardKey,
  getOpponentDropResult,
  type CardScreenGeometry,
} from "./cardGeometry";
import { useClientContext } from "./ClientContext";
import { CARD_HEIGHT } from "../shared/CardLocations";
import { CardState } from "../shared/GameUtils";
import styles from "./CursorHand.module.css";
import { observer } from "mobx-react-lite";
import { useRef, type CSSProperties } from "react";
import useIsomorphicLayoutEffect from "./useIsomorphicLayoutEffect";

type Props = {
  x: number;
  y: number;
  color: string;
  cards: CardState[];
  source?: CardScreenGeometry;
  previewPile: number | null;
  scale?: number;
};

const STACK_CARD_GAP = 18;

function cursorTransform(x: number, y: number, scale: number) {
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

export default observer(function CursorHand({
  x,
  y,
  color,
  cards,
  source,
  previewPile,
  scale = 1,
}: Props) {
  const { state, settings } = useClientContext();
  const blocked =
    settings.useAnimations &&
    cards.length === 1 &&
    getOpponentDropResult(state, cards[0], previewPile) === "lost";
  const cursor = useRef<HTMLDivElement>(null);
  const heldKey = useRef<string | null>(null);
  const key = cards.length === 1 ? getCardKey(cards[0]) : null;

  useIsomorphicLayoutEffect(() => {
    const previous = heldKey.current;
    heldKey.current = key;
    const node = cursor.current;
    if (!node || !source || key === previous) return;

    // The cursor can still be returning from the previous play, or the
    // pickup and target can arrive together. Start at the card itself.
    const destination = node.style.transform;
    node.style.transition = "none";
    node.style.transform = cursorTransform(
      source.centerX,
      source.centerY,
      source.layoutScale
    );
    // Commit the start transform before restoring the cursor's CSS transition.
    void getComputedStyle(node).transform;
    node.style.transition = "";
    node.style.transform = destination;
  }, [key, source]);

  return (
    <div
      ref={cursor}
      className={styles.root}
      style={{
        transform: cursorTransform(x, y, scale),
        color,
      }}
    >
      <div className={styles.cursor}>➤</div>
      {cards.length > 0 && (
        <div
          className={styles.cardStack}
          data-blocked={blocked}
          style={
            {
              "--cursor-stack-height": `${
                CARD_HEIGHT + (cards.length - 1) * STACK_CARD_GAP
              }px`,
            } as CSSProperties
          }
        >
          {cards.map((card, index) => (
            <DragGhost
              card={card}
              previewPile={cards.length === 1 ? previewPile : null}
              className={styles.card}
              key={getCardKey(card)}
              style={
                {
                  "--cursor-card-top": `${index * STACK_CARD_GAP}px`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
    </div>
  );
});
