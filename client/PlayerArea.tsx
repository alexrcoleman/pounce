import { observer } from "mobx-react-lite";
import { PlayerState } from "../shared/GameUtils";
import styles from "./Player.module.css";
import { useClientContext } from "./ClientContext";
import { useBoardLayout } from "./BoardLayout";
import { HAND_FRAME_INSET } from "./cardLayout";
import { useRoundEndSequence } from "./RoundEndSequence";
import DesktopOnlyTooltip from "./DesktopOnlyTooltip";

type Props = {
  player: PlayerState;
  playerIndex: number;
};

export default observer(function PlayerArea({ player, playerIndex }: Props) {
  const { state } = useClientContext();
  const layout = useBoardLayout();
  const hand = layout.hands[playerIndex];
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
    labelWidth,
    full,
  } = hand;
  const nameLeft = hand.local ? labelWidth * 0.25 : columns[1] - left;
  const nameRight = hand.local ? columns[1] - cw * 0.1 : columns[6] + cw;
  const nameHeight = labelWidth * (full ? 0.66 : 0.8);
  const nameBottom = hand.nameTop + nameHeight;
  const countTop = pounceTop - cw * (full ? 0.6 : 0.78);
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
  // Center the local labels between the inner frame and the cards.
  const heading = workTop - top - HAND_FRAME_INSET;
  const labelRow = hand.local
    ? { top: HAND_FRAME_INSET, height: heading }
    : { top: workTop - top - cw * 0.39 };
  const pounceRow =
    layout.mode === "standard"
      ? { top: pounceTop - top - cw * 0.97 }
      : { top: nameBottom - top, height: countTop - nameBottom };
  const label = (start: number, end: number, text: string) => (
    <span
      className={styles.label}
      data-column={start}
      data-group={end > start}
      style={{
        left: columns[start] - left,
        ...(start === 0 && hand.local ? pounceRow : labelRow),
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
      data-local-hand={hand.local}
      style={{
        left,
        top,
        width,
        height,
        fontSize: Math.min(21, Math.max(9, labelWidth * (full ? 0.28 : 0.35))),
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
            height: nameHeight,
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
      {full && cw >= 32 && (!hand.local || heading > 0) && (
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
            top: countTop - top,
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
