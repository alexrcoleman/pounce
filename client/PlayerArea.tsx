import { observer } from "mobx-react-lite";
import { PlayerState } from "../shared/GameUtils";
import styles from "./Player.module.css";
import { useClientContext } from "./ClientContext";
import { useBoardLayout } from "./BoardLayout";
import { useRoundEndSequence } from "./RoundEndSequence";
import DesktopOnlyTooltip from "./DesktopOnlyTooltip";

type Props = {
  player: PlayerState;
  playerIndex: number;
};

export default observer(function PlayerArea({ player, playerIndex }: Props) {
  const { state } = useClientContext();
  const hand = useBoardLayout().hands[playerIndex];
  const { isAnimating } = useRoundEndSequence();
  if (!hand.scale || isAnimating) return null;
  const {
    left,
    top,
    width,
    height,
    columns,
    workTop,
    pounceTop,
    cardWidth: cw,
    full,
  } = hand;
  const nameLeft = hand.local ? cw * 0.25 : columns[1] - left;
  const nameRight = hand.local ? columns[1] - cw * 0.1 : columns[6] + cw;
  const count = player.pounceDeck.length;
  const status = player.disconnected
    ? "Disconnected"
    : player.isWaitingForDeal
      ? "Waiting for deal"
      : player.isSpectating
        ? "Spectating"
        : null;
  const details = [
    player.name,
    status,
    state.board?.isActive && `${player.currentPoints} round points`,
  ]
    .filter(Boolean)
    .join(" · ");
  // Center the local labels between the frame (6px inset + 1px line) and the cards.
  const frameEdge = 7;
  const labelRow = hand.local
    ? { top: frameEdge, height: workTop - top - frameEdge }
    : { top: workTop - top - cw * 0.39 };
  const label = (start: number, end: number, text: string) => (
    <span
      className={styles.label}
      data-column={start}
      data-group={end > start}
      style={{
        left: columns[start] - left,
        ...(start === 0 && hand.local
          ? { top: pounceTop - top - cw * 0.97 }
          : labelRow),
        width: columns[end] - columns[start] + cw,
      }}
    >
      {text}
    </span>
  );
  return (
    <div
      className={styles.player}
      data-full={full}
      style={{
        left,
        top,
        width,
        height,
        fontSize: Math.min(21, Math.max(9, cw * (full ? 0.28 : 0.35))),
      }}
    >
      <DesktopOnlyTooltip title={details}>
        <span
          className={styles.name}
          tabIndex={0}
          aria-label={details}
          style={{
            top: hand.nameTop - top,
            left: nameLeft,
            maxWidth: nameRight - left - nameLeft,
            height: cw * (full ? 0.66 : 0.8),
          }}
        >
          <span
            className={styles.marker}
            style={{ backgroundColor: player.color }}
          />
          <span className={styles.text}>{player.name}</span>
          {status && <span className={styles.status}>{status}</span>}
        </span>
      </DesktopOnlyTooltip>
      {full && cw >= 32 && (
        <>
          {label(0, 0, "Pounce")}
          {label(1, 4, "Work piles")}
          {label(5, 5, "Waste")}
          {label(6, 6, "Stock")}
        </>
      )}
      {(state.board?.isDealt || count > 0) && !status && (
        <span
          className={styles.pounceCount}
          aria-label={`${count} cards left in Pounce`}
          style={{
            left: columns[0] - left,
            fontSize:
              cw < 19
                ? Math.min(cw * 0.7, 11)
                : full
                  ? undefined
                  : Math.min(cw * 0.365, 21),
            top: pounceTop - top - cw * (full ? 0.6 : 0.78),
            width: cw,
            height: cw * (full ? 0.55 : 0.73),
          }}
        >
          {cw >= 19 && (
            <svg
              viewBox="0 0 24 24"
              width="1.2em"
              height="1.2em"
              fill="none"
              aria-hidden="true"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            >
              <rect x="9" y="3" width="12" height="18" rx="1.5" />
              <path d="M6 5 2 6.4 5.5 20" />
            </svg>
          )}
          {count}
        </span>
      )}
    </div>
  );
});
