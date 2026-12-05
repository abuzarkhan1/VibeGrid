// FILE: inlineVisualContext.ts
// Purpose: How an inline visual's choices block sends the reader's next
//          message. The transcript provides the session's submit; visual
//          blocks consume it. Null outside a transcript (choices render inert).
// Layer: Chat transcript (React context)

import { createContext, useContext } from "react";

export const InlineVisualSendContext = createContext<
  ((text: string) => void) | null
>(null);

export function useInlineVisualSend(): ((text: string) => void) | null {
  return useContext(InlineVisualSendContext);
}
