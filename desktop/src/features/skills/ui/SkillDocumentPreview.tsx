import { MarkdownDocumentPreview } from "../../sessions/ui/MarkdownDocumentPreview";

export function SkillDocumentPreview({ text }: { text: string }) {
  return <MarkdownDocumentPreview text={text} metadataLabel="Skill metadata" />;
}
