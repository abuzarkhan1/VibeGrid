import { Check, Loader, Minus } from "../../../shared/ui/icons";
import type { TaskListItemStatus } from "../model/session";

export function TaskStateMark({ status }: { status: TaskListItemStatus }) {
  if (status === "completed") {
    return (
      <span
        role="img"
        aria-label="Completed"
        className="mt-px grid size-4 shrink-0 place-items-center rounded-full bg-content/10 text-content/65"
      >
        <Check aria-hidden="true" className="size-2.5" strokeWidth={2.5} />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span
        role="img"
        aria-label="In progress"
        className="mt-px grid size-4 shrink-0 place-items-center text-content/55"
      >
        <Loader
          aria-hidden="true"
          className="size-4 motion-safe:animate-spin"
          strokeWidth={2}
        />
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span
        role="img"
        aria-label="Cancelled"
        className="mt-px grid size-4 shrink-0 place-items-center rounded-full bg-content/8 text-content/35"
      >
        <Minus aria-hidden="true" className="size-2.5" strokeWidth={2} />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label="Pending"
      className="mt-px size-4 shrink-0 rounded-full border border-content/25 bg-content/[0.02]"
    />
  );
}
