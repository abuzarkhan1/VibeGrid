import { MessageSquarePlus, X } from "../../../shared/ui/icons";
import {
  formatReviewFindingComment,
  reviewFindingLocation,
  type DiffReview,
  type DiffReviewFinding,
} from "../model/diffReview";

const SEVERITY_LABEL: Record<DiffReviewFinding["severity"], string> = {
  bug: "Bug",
  test: "Missing test",
  nit: "Nit",
};

const SEVERITY_CLASS: Record<DiffReviewFinding["severity"], string> = {
  bug: "bg-state-danger/15 text-state-danger",
  test: "bg-state-modified/15 text-state-modified",
  nit: "bg-content/10 text-content-muted",
};

export function DiffReviewPanel({
  review,
  onOpenFinding,
  onAddToChat,
  onDismiss,
}: {
  review: DiffReview;
  onOpenFinding: (finding: DiffReviewFinding) => void;
  onAddToChat: () => void;
  onDismiss: () => void;
}) {
  const count = review.findings.length;
  return (
    <section
      aria-label="Diff review"
      className="mx-2 mb-1.5 rounded-md border border-stroke bg-content/[0.03] p-2"
    >
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-content-muted">
          Review
        </span>
        <span className="text-[11px] text-content-muted">
          {count === 0
            ? "No issues"
            : `${count} finding${count === 1 ? "" : "s"}`}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            aria-label="Add review to chat"
            title="Add review to chat"
            onClick={onAddToChat}
            className="grid size-5 place-items-center rounded text-content/50 hover:bg-content/10 hover:text-content"
          >
            <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            aria-label="Dismiss diff review"
            title="Dismiss review"
            onClick={onDismiss}
            className="grid size-5 place-items-center rounded text-content/50 hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {review.summary ? (
        <p className="mt-1 text-[12px] leading-4 text-content/80">
          {review.summary}
        </p>
      ) : null}
      {count > 0 ? (
        <ul className="mt-1.5 space-y-0.5">
          {review.findings.map((finding, index) => (
            <li key={`${finding.path}:${finding.line ?? 0}:${index}`}>
              <button
                type="button"
                title={formatReviewFindingComment(finding)}
                onClick={() => onOpenFinding(finding)}
                className="w-full rounded-md px-1.5 py-1 text-left hover:bg-content/5"
              >
                <span className="flex items-center gap-1.5">
                  <span
                    className={`shrink-0 rounded px-1 py-px text-[10px] font-medium ${SEVERITY_CLASS[finding.severity]}`}
                  >
                    {SEVERITY_LABEL[finding.severity]}
                  </span>
                  <span className="min-w-0 truncate font-mono text-[11px] text-content-muted">
                    {reviewFindingLocation(finding)}
                  </span>
                </span>
                <span className="mt-0.5 block text-[12px] leading-4 text-content">
                  {finding.title}
                </span>
                {finding.body ? (
                  <span className="mt-0.5 block whitespace-pre-wrap text-[11px] leading-4 text-content-muted">
                    {finding.body}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
