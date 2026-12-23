import { observer } from "mobx-react-lite";
import { PlayerState } from "../shared/GameUtils";
import styles from "./Player.module.css";
import { useClientContext } from "./ClientContext";
import { stackGeometry } from "./cardLayout";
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
  // A tall column can pass through the headings. Use the widest pair
  // (or more) of unobstructed columns, falling back to the Pounce side.
  const clear = player.stacks.map(
    (pile) => stackGeometry(hand, pile.length).top === workTop
  );
  const raised = clear.includes(false);
  const group = [
    [1, 4],
    [1, 3],
    [2, 4],
    [2, 3],
    [1, 2],
    [3, 4],
  ].find(([start, end]) => clear.slice(start - 1, end).every(Boolean));
  const nameLeft =
    raised && group
      ? (columns[group[0]] + columns[group[1]] + cw) / 2 - left
      : width / 2;
  const nameWidth = !raised
    ? width
    : group
      ? columns[group[1]] - columns[group[0]] + cw
      : columns[1] - left - cw * 0.25;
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
  const label = (start: number, end: number, text: string) => (
    <span
      className={styles.label}
      data-column={start}
      data-group={end > start}
      style={{
        left: columns[start] - left,
        top: workTop - top - cw * 0.39,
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
      data-centered={full && !!group}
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
            left: !full ? columns[1] - left : group ? nameLeft : cw * 0.15,
            maxWidth: full ? nameWidth : columns[6] + cw - columns[1],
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
          {group && label(group[0], group[1], "Work piles")}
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
