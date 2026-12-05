import type { ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import { reminderTime } from "../model/sessionReminders";

export function sessionReminderPresets(now = new Date()) {
  const timeInHours = (hours: 1 | 2) => {
    const date = new Date(reminderTime(`reminder:${hours}h`, now)!);
    return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  };

  return [
    { kind: "item", id: "reminder:30m", label: "In 30 minutes" },
    { kind: "item", id: "reminder:1h", label: `In 1 hour (${timeInHours(1)})` },
    { kind: "item", id: "reminder:2h", label: `In 2 hours (${timeInHours(2)})` },
    { kind: "item", id: "reminder:tomorrow", label: "Tomorrow (9:00)" },
    { kind: "item", id: "reminder:custom", label: "Pick a date and time…" },
  ] satisfies ExplorerMenuItem[];
}
