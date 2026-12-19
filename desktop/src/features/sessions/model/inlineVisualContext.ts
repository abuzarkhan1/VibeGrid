import { createContext, useContext } from "react";

export const InlineVisualSendContext = createContext<
  ((text: string) => void) | null
>(null);

export function useInlineVisualSend(): ((text: string) => void) | null {
  return useContext(InlineVisualSendContext);
}
