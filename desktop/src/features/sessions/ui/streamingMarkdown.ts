import remend from "remend";
import { parseMarkdownIntoBlocks } from "streamdown";

export function isFenceBlock(content: string): boolean {
  return /^ {0,3}(?:`{3,}|~{3,})/.test(content);
}

// EXTERNAL(Remend): The external remend library scans backward through the source for emphasis
// and link markers, causing quadratic runtime on large Markdown code fences, so fenced blocks
// must bypass remend.
export function parseStreamingMarkdown(text: string): string[] {
  return parseMarkdownIntoBlocks(text).map((block) =>
    isFenceBlock(block) ? block : remend(block),
  );
}
