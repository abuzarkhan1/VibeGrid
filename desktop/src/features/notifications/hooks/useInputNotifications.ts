import { useEffect, useMemo, useRef } from "react";
import { announceSessionInput, pendingInputNotifications } from "../model/notifications";
import type { Session } from "../../sessions/model/session";

export function useInputNotifications(
  sessions: Session[],
  activeSessionId: string | undefined,
) {
  const inputNotifications = useMemo(
    () => pendingInputNotifications(sessions),
    [sessions],
  );
  const notifiedInputIdsRef = useRef(new Set<string>());
  useEffect(() => {
    const notified = notifiedInputIdsRef.current;
    for (const key of notified) {
      if (!inputNotifications.has(key)) notified.delete(key);
    }
    const notifiedSessions = new Set<string>();
    for (const [key, { session, event }] of inputNotifications) {
      if (notified.has(key) || notifiedSessions.has(session.id)) continue;
      notifiedSessions.add(session.id);
      notified.add(key);
      void announceSessionInput(
        session,
        event,
        session.id === activeSessionId,
      );
    }
  }, [activeSessionId, inputNotifications]);
}
