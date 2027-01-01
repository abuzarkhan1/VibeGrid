import { useCallback, useEffect, useState } from "react";
import {
  mobileStatus,
  onMobileStatus,
  type MobileStatus,
} from "../../platform/tauri/mobile";

export function useMobileStatus() {
  const [status, setStatus] = useState<MobileStatus | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      setStatus(await mobileStatus());
      setError("");
    } catch (cause) {
      setError(String(cause));
    }
  }, []);
  useEffect(() => {
    void refresh();
    return onMobileStatus(() => void refresh());
  }, [refresh]);
  return { status, error, refresh };
}

export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
