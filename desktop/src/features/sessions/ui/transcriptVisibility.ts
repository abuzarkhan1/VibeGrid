import { createContext } from "react";

/** Reveal clocks stop even when a pooled transcript stays mounted. */
export const TranscriptVisibility = createContext(true);

/** Bottom-aligned Mono chats already interpolate growth with their scroll spring. */
export const TranscriptPacing = createContext(true);

/**
 * How soon a turn's code should be tokenized: 0 is the first screen, higher
 * numbers are further from it. Highlighting runs one fence at a time, so
 * without this the top of a restored chat is styled before the part the
 * reader is actually looking at.
 */
export const TranscriptHighlightPriority = createContext(0);
