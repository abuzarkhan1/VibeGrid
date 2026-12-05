import { describe, expect, it } from "vitest";
import { detectDictationCapability } from "./dictationCapability";

class SpeechRecognition {}

const unsupportedReason =
  "Speech recognition is not supported by this browser or webview.";

describe("detectDictationCapability", () => {
  it.each([
    {
      name: "macOS without a browser API",
      platform: "MacIntel",
      speechRecognition: undefined,
      webkitSpeechRecognition: undefined,
      provider: "native",
    },
    {
      name: "macOS with a browser API",
      platform: "MacIntel",
      speechRecognition: SpeechRecognition,
      webkitSpeechRecognition: undefined,
      provider: "native",
    },
    {
      name: "Windows with standard SpeechRecognition",
      platform: "Win32",
      speechRecognition: SpeechRecognition,
      webkitSpeechRecognition: undefined,
      provider: "web",
    },
    {
      name: "Linux with only webkitSpeechRecognition",
      platform: "Linux x86_64",
      speechRecognition: undefined,
      webkitSpeechRecognition: SpeechRecognition,
      provider: "web",
    },
  ])("selects $provider for $name", (fixture) => {
    const capability = detectDictationCapability({
      platform: fixture.platform,
      speechRecognition: fixture.speechRecognition,
      webkitSpeechRecognition: fixture.webkitSpeechRecognition,
    });

    expect(capability.supported).toBe(true);
    expect(capability.provider).toBe(fixture.provider);
  });

  it.each(["Win32", "Linux x86_64", "Linux armv7l"])(
    "keeps %s without a speech API explicitly unsupported",
    (platform) => {
      const capability = detectDictationCapability({
        platform,
        speechRecognition: undefined,
        webkitSpeechRecognition: undefined,
      });

      expect(capability).toEqual({
        supported: false,
        provider: null,
        label: "Dictation unavailable",
        reason: unsupportedReason,
      });
    },
  );

  it("does not mistake a non-constructor browser property for speech support", () => {
    const capability = detectDictationCapability({
      platform: "Win32",
      speechRecognition: {},
      webkitSpeechRecognition: null,
    });

    expect(capability.supported).toBe(false);
    expect(capability.reason).toBe(unsupportedReason);
  });

  it("describes browser recognition as potentially cloud-based", () => {
    const capability = detectDictationCapability({
      platform: "Win32",
      speechRecognition: SpeechRecognition,
      webkitSpeechRecognition: undefined,
    });

    expect(capability.supported).toBe(true);
    expect(capability.label).toBe("Dictate");
    expect(capability.description).toContain("cloud service");
  });
});
