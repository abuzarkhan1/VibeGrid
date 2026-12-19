import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Session } from "../../features/sessions/model/session";

export function updateSessionState(
  sessionsRef: RefObject<Session[]>,
  setSessions: Dispatch<SetStateAction<Session[]>>,
  update: (sessions: Session[]) => Session[],
): Session[] {
  const current = sessionsRef.current;
  const next = update(current);
  sessionsRef.current = next;
  setSessions((pending) => (pending === current ? next : update(pending)));
  return next;
}
