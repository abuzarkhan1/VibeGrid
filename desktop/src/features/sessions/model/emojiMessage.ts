const MAX_EMOJI = 3;
const PICTURE = String.raw`\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?`;
const EMOJI = String.raw`\p{Regional_Indicator}{2}|[#*0-9]️?⃣|${PICTURE}(?:‍${PICTURE})*`;
const EMOJI_ONLY = new RegExp(
  String.raw`^\s*(?:(?:${EMOJI})\s*){1,${MAX_EMOJI}}$`,
  "u",
);
const ONE_EMOJI = new RegExp(String.raw`^\s*(?:${EMOJI})\s*$`, "u");

export function isEmojiOnlyMessage(text: string): boolean {
  return EMOJI_ONLY.test(text);
}

export function isSingleEmoji(text: string): boolean {
  return ONE_EMOJI.test(text);
}
