import { useState, type FormEvent } from "react";
import { Modal } from "../../../shared/ui/Modal";
import {
  DateTimePicker,
  parseLocalDateTime,
  toLocalDateTime,
} from "../../../shared/ui/DateTimePicker";

/** An exact local time for a reminder, beside the duration presets. */
export function ReminderUntilDialog({
  onConfirm,
  onClose,
}: {
  onConfirm: (dueAt: number) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(() =>
    toLocalDateTime(
      new Date(Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000),
    ),
  );
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const date = parseLocalDateTime(value);
    if (!date) {
      setError("Choose a valid date and time.");
      return;
    }
    if (date.getTime() <= Date.now()) {
      setError("Choose a date and time in the future.");
      return;
    }
    onConfirm(date.getTime());
  };

  return (
    <Modal title="Remind me" size="sm" onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3 p-4">
        <DateTimePicker
          value={value}
          onChange={(next) => {
            setValue(next);
            setError(null);
          }}
          minDate={toLocalDateTime(new Date(Date.now())).slice(0, 10)}
          autoFocus
        />
        {error ? (
          <p role="alert" className="px-1 text-xs text-state-danger">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2 border-t border-stroke pt-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-[12px] text-content/60 hover:bg-content/8 hover:text-content active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="primary-action rounded-md border border-transparent px-3 py-1.5 text-[12px] active:scale-[0.97]"
          >
            Set reminder
          </button>
        </div>
      </form>
    </Modal>
  );
}
