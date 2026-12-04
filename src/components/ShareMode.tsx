"use client";

import { createContext, useContext, type ReactNode } from "react";

const ShareModeContext = createContext(false);

export function ShareModeProvider({
  shareMode,
  children,
}: {
  shareMode: boolean;
  children: ReactNode;
}) {
  return <ShareModeContext.Provider value={shareMode}>{children}</ShareModeContext.Provider>;
}

export function useShareMode(): boolean {
  return useContext(ShareModeContext);
}
