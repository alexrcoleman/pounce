import { observer } from "mobx-react-lite";
import AIScanRays from "./AIScanRays";
import CursorHand from "./CursorHand";
import { stableObject } from "./CardsLayer";
import {
  CardState,
  CursorLocation,
  isCardCursorLocation,
} from "../shared/GameUtils";
import { useClientContext } from "./ClientContext";
import { useBoardLayout } from "./BoardLayout";
import { fieldPoint, stackGeometry } from "./cardLayout";
import {
  type CardLocation,
  type CardScreenGeometry,
  getCardKey,
  getCardRotationDegrees,
  getCardScreenGeometry,
} from "./cardGeometry";

type CardWithLocation = { card: CardState; location: CardLocation };
type CursorGeometry = Pick<
  CardScreenGeometry,
  "centerX" | "centerY" | "layoutScale"
>;
type CardCursorTarget = {
  geometry: CardScreenGeometry;
  location: CardLocation;
};
export default observer(function HandsLayer() {
  const { state, settings } = useClientContext();
  const layout = useBoardLayout();
  const hands = state.hands;
  const activePlayerIndex = state.getActivePlayerIndex();
  const board = state.board!;
  const showScanRays = settings.showAIScanRays && state.canShowAIScanRays;
  const cardsWithLocation: CardWithLocation[] = [
    ...board.piles.flatMap<CardWithLocation>((pile, pileIndex) =>
      pile.map((card, index) => {
        return {
          card,
          location: {
            type: "field_stack",
            stackIndex: pileIndex,
            isTopCard: index === pile.length - 1,
            cardIndex: index,
          },
        };
      })
    ),
    ...board.players.flatMap<CardWithLocation>((player, playerIndex) => {
      return [
        ...player.deck.map<CardWithLocation>((card, index) => {
          return {
            card,
            location: stableObject({ type: "deck", cardIndex: index }),
          };
        }),
        ...player.flippedDeck.map<CardWithLocation>((card, index) => {
          return {
            card,
            location: stableObject({
              type: "flippedDeck",
              cardIndex: index,
            }),
          };
        }),
        ...player.pounceDeck.map<CardWithLocation>((card, index) => {
          return {
            card,
            location: stableObject({
              type: "pounce",
              playerIndex,
              cardIndex: index,
            }),
          };
        }),
        ...player.stacks.flatMap<CardWithLocation>((stack, stackIndex) =>
          stack.map((card, index) => {
            return {
              card,
              location: stableObject({
                type: "solitaire",
                pileIndex: stackIndex,
                cardIndex: index,
              }),
            };
          })
        ),
      ];
    }),
  ];

  const cardLocs = new Map<string, CardCursorTarget>();
  cardsWithLocation.forEach((cardWithLoc) => {
    const card = cardWithLoc.card;
    const location = cardWithLoc.location;
    const stackLength =
      location.type === "solitaire"
        ? board.players[card.player].stacks[location.pileIndex].length
        : 1;
    cardLocs.set(getCardKey(card), {
      geometry: getCardScreenGeometry({
        card,
        stackLength,
        layout,
        location,
        rotationDegrees: getCardRotationDegrees(board, card, location),
      }),
      location,
    });
  });
  const getCursorGeometry = (
    location: CursorLocation
  ): CursorGeometry | null => {
    if (isCardCursorLocation(location)) {
      const target = cardLocs.get(getCardKey(location));
      if (!target) {
        return null;
      }
      if (target.location.type !== "solitaire") {
        return target.geometry;
      }
      const hand = layout.hands[location.player];
      const length =
        board.players[location.player].stacks[target.location.pileIndex].length;
      const stack = stackGeometry(hand, length + 1);
      return {
        ...target.geometry,
        centerY:
          stack.top +
          (target.location.cardIndex + 1) * stack.gap +
          hand.cardHeight / 2,
      };
    }

    if (location.type === "field_slot") {
      const field = layout.field;
      const [x, y] = fieldPoint(field, location.position);
      return {
        centerX: x + field.cardWidth / 2,
        centerY: y + field.cardHeight / 2,
        layoutScale: field.scale,
      };
    }
    const hand = layout.hands[location.player];
    if (!hand) return null;
    return {
      centerX: hand.columns[location.pileIndex + 1] + hand.cardWidth / 2,
      centerY: hand.workTop + hand.cardHeight / 2,
      layoutScale: hand.scale,
    };
  };
  const getScanOrigin = (playerIndex: number): [number, number] | null => {
    const location = hands[playerIndex]?.location;
    const cursor = location && getCursorGeometry(location);
    if (cursor && cursor.layoutScale > 0)
      return [cursor.centerX, cursor.centerY];

    const hand = layout.hands[playerIndex];
    if (!hand?.scale) return null;
    return [hand.left + hand.width / 2, hand.workTop];
  };
  return (
    <>
      {showScanRays && state.aiCenterScans.length > 0 ? (
        <AIScanRays
          board={board}
          scans={state.aiCenterScans}
          getOrigin={getScanOrigin}
          animate={settings.useAnimations}
        />
      ) : null}
      {hands.map((hand, index) => {
        if (!hand.location || index === activePlayerIndex) {
          return null;
        }
        const cursorGeometry = getCursorGeometry(hand.location);
        if (!cursorGeometry) {
          return null;
        }
        const target = isCardCursorLocation(hand.location)
          ? cardLocs.get(getCardKey(hand.location))?.location
          : null;
        const cards = state.remoteCursorCards[index];
        const source =
          cards.length === 1 ? cardLocs.get(getCardKey(cards[0])) : null;
        return (
          <CursorHand
            previewPile={
              target?.type === "field_stack" ? target.stackIndex : null
            }
            playerName={board.players[index].name}
            cards={cards}
            source={source?.geometry}
            x={cursorGeometry.centerX}
            y={cursorGeometry.centerY}
            scale={cursorGeometry.layoutScale}
            color={state.board!.players[index].color}
            key={index}
          />
        );
      })}
    </>
  );
});
