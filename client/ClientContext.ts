import React, { type ReactNode } from "react";
import { reaction } from "mobx";

import type { DragGhosts } from "./DragGhost";
import type ClientSettingsStore from "./ClientSettingsStore";
import type { GameSocket } from "./GameConnection";
import type SocketState from "./SocketState";

type ClientOptions = {
  settings: ClientSettingsStore;
  socket: GameSocket | null;
  state: SocketState;
};

type ClientContextValue = ClientOptions & { dragGhosts: DragGhosts };

export const ClientContext =
  React.createContext<ClientContextValue | undefined>(undefined);

export function ClientProvider({
  children,
  settings,
  socket,
  state,
}: ClientOptions & { children: ReactNode }) {
  const value = React.useMemo(
    () => ({ settings, socket, state, dragGhosts: new Map() }),
    [settings, socket, state]
  );

  React.useEffect(() => {
    if (!socket) return;
    let subscribed = false;
    const dispose = reaction(
      () => settings.showAIScanRays && state.canSubscribeToAIScanRays,
      (enabled) => {
        if (state.isConnected && (enabled || subscribed)) socket.emit("set_ai_scan_rays", { enabled });
        subscribed = enabled;
        if (!enabled) state.updateAICenterScans([]);
      },
      { fireImmediately: true }
    );
    return () => {
      dispose();
      if (subscribed && state.isConnected) socket.emit("set_ai_scan_rays", { enabled: false });
      state.updateAICenterScans([]);
    };
  }, [settings, socket, state]);

  return React.createElement(ClientContext.Provider, { value }, children);
}

export function useClientContext() {
  const context = React.useContext(ClientContext);
  if (!context) {
    throw new Error("Used useClientContext outside of a ClientContextProvider");
  }
  return context;
}
