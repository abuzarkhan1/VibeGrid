import { invoke } from "@tauri-apps/api/core";

export type BrowserAnnotation = {
  id: string;
  urlPath: string;
  selector: string;
  tag: string;
  role: string;
  name: string | null;
  text: string | null;
  fingerprint: string;
  comment: string;
  committedAt: number;
};

export type AnnotationCollect = {
  annotations: BrowserAnnotation[];
  pageUrl?: string | null;
};

export function startBrowserAnnotations(sessionId: string): Promise<void> {
  return invoke("browser_annotate_start", { sessionId });
}

export function collectBrowserAnnotations(
  sessionId: string,
  markers: { selector: string; comment: string; index: number }[],
): Promise<AnnotationCollect> {
  return invoke("browser_annotate_collect", { sessionId, input: { markers } });
}

export function stopBrowserAnnotations(sessionId: string): Promise<void> {
  return invoke("browser_annotate_stop", { sessionId });
}
