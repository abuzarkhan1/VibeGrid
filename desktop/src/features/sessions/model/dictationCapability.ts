import { DICTATION_UNSUPPORTED_REASON } from "./webDictation";

export type DictationCapability =
  | {
      supported: true;
      provider: "native" | "web";
      label: string;
      description: string;
    }
  | {
      supported: false;
      provider: null;
      label: string;
      reason: string;
    };

export type DictationCapabilityInput = {
  platform?: string;
  speechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
};

type SpeechRecognitionGlobal = typeof globalThis & {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
};

/** Native dictation is a macOS contract; other platforms need a real browser API. */
export function detectDictationCapability(
  input: DictationCapabilityInput = {},
): DictationCapability {
  const platform =
    input.platform ??
    (typeof navigator === "undefined" ? "" : navigator.platform);
  if (/Mac/i.test(platform)) {
    return {
      supported: true,
      provider: "native",
      label: "Dictate",
      description: "Dictate with native macOS speech recognition.",
    };
  }

  const speech = globalThis as SpeechRecognitionGlobal;
  const standard =
    "speechRecognition" in input
      ? input.speechRecognition
      : speech.SpeechRecognition;
  const webkit =
    "webkitSpeechRecognition" in input
      ? input.webkitSpeechRecognition
      : speech.webkitSpeechRecognition;
  if (typeof standard === "function" || typeof webkit === "function") {
    return {
      supported: true,
      provider: "web",
      label: "Dictate",
      description:
        "Browser speech recognition may send audio to a cloud service.",
    };
  }

  return {
    supported: false,
    provider: null,
    label: "Dictation unavailable",
    reason: DICTATION_UNSUPPORTED_REASON,
  };
}
