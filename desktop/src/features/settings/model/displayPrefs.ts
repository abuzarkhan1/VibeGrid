import { useSyncExternalStore } from "react";
import { readFlag, writeFlag } from "./storageFlags";

const SHOW_REMAINING_USAGE_KEY = "vibegrid.showRemainingUsage";
const MASK_EMAILS_KEY = "vibegrid.maskEmails";
const COMPOSER_AUTOCORRECT_KEY = "vibegrid.composerAutocorrect";
const COMPOSER_PREDICTIONS_KEY = "vibegrid.composerPredictions";
const PROMPT_ENHANCE_KEY = "vibegrid.promptEnhance";
const RAIL_MONOS_PINNED_KEY = "vibegrid.railMonosPinned";
const USAGE_POPOVER_RESET_CREDITS_KEY = "vibegrid.usagePopoverResetCredits";
const SHOW_RATE_LIMIT_WARNINGS_KEY = "vibegrid.showRateLimitWarnings";
const NEST_AGENT_CREATED_THREADS_KEY = "vibegrid.nestAgentCreatedThreads";
const REMOTE_AUTO_RECONNECT_KEY = "vibegrid.remoteAutoReconnect";
export const PACED_REVEAL_KEY = "vibegrid.pacedReveal";

export const SHOW_REMAINING_USAGE_DEFAULT = false;
export const MASK_EMAILS_DEFAULT = true;
export const COMPOSER_AUTOCORRECT_DEFAULT = true;
export const COMPOSER_PREDICTIONS_DEFAULT = true;
export const PROMPT_ENHANCE_DEFAULT = true;
export const RAIL_MONOS_PINNED_DEFAULT = false;
export const USAGE_POPOVER_RESET_CREDITS_DEFAULT = true;
export const SHOW_RATE_LIMIT_WARNINGS_DEFAULT = true;
export const NEST_AGENT_CREATED_THREADS_DEFAULT = false;
export const REMOTE_AUTO_RECONNECT_DEFAULT = true;

/** Fired on `window` whenever the usage meter direction flips (detail: boolean). */
export const SHOW_REMAINING_USAGE_CHANGE_EVENT =
  "vibegrid:showremainingusagechange";
/** Fired on `window` whenever email masking flips (detail: boolean). */
export const MASK_EMAILS_CHANGE_EVENT = "vibegrid:maskemailschange";
/** Fired on `window` whenever composer autocorrect flips (detail: boolean). */
export const COMPOSER_AUTOCORRECT_CHANGE_EVENT =
  "vibegrid:composerautocorrectchange";
/** Fired on `window` whenever composer predictions flip (detail: boolean). */
export const COMPOSER_PREDICTIONS_CHANGE_EVENT =
  "vibegrid:composerpredictionschange";
/** Fired on `window` whenever the composer prompt-enhance button flips (detail: boolean). */
export const PROMPT_ENHANCE_CHANGE_EVENT = "vibegrid:promptenhancechange";
/** Fired on `window` whenever Monos are pinned to or unpinned from the icon rail (detail: boolean). */
export const RAIL_MONOS_PINNED_CHANGE_EVENT = "vibegrid:railmonospinnedchange";
/** Fired on `window` whenever Codex banked resets leave the usage popover (detail: boolean). */
export const USAGE_POPOVER_RESET_CREDITS_CHANGE_EVENT =
  "vibegrid:usagepopoverresetcreditschange";
/** Fired on `window` whenever approaching-limit warnings flip (detail: boolean). */
export const SHOW_RATE_LIMIT_WARNINGS_CHANGE_EVENT =
  "vibegrid:showratelimitwarningschange";
/** Fired on `window` whenever child-thread nesting flips (detail: boolean). */
export const NEST_AGENT_CREATED_THREADS_CHANGE_EVENT =
  "vibegrid:nestagentcreatedthreadschange";

function flagStore(key: string, fallback: boolean, event: string) {
  // Holds a saved value only while storage failed to keep it, so the switch
  // still flips for this window when localStorage is unavailable.
  let unsaved: boolean | null = null;
  const load = () => unsaved ?? readFlag(key) ?? fallback;
  const save = (value: boolean) => {
    writeFlag(key, value);
    unsaved = readFlag(key) === value ? null : value;
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent<boolean>(event, { detail: value }));
  };
  const subscribe = (onStoreChange: () => void) => {
    if (typeof window === "undefined") return () => {};
    // Other windows write the same localStorage; `storage` reports their saves.
    const onStorage = (storage: StorageEvent) => {
      if (storage.key !== key && storage.key !== null) return;
      unsaved = null;
      onStoreChange();
    };
    window.addEventListener(event, onStoreChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(event, onStoreChange);
      window.removeEventListener("storage", onStorage);
    };
  };
  const useFlag = () => useSyncExternalStore(subscribe, load, () => fallback);
  return { load, save, subscribe, useFlag };
}

const showRemainingUsage = flagStore(
  SHOW_REMAINING_USAGE_KEY,
  SHOW_REMAINING_USAGE_DEFAULT,
  SHOW_REMAINING_USAGE_CHANGE_EVENT,
);
const maskEmails = flagStore(
  MASK_EMAILS_KEY,
  MASK_EMAILS_DEFAULT,
  MASK_EMAILS_CHANGE_EVENT,
);
const composerAutocorrect = flagStore(
  COMPOSER_AUTOCORRECT_KEY,
  COMPOSER_AUTOCORRECT_DEFAULT,
  COMPOSER_AUTOCORRECT_CHANGE_EVENT,
);
const composerPredictions = flagStore(
  COMPOSER_PREDICTIONS_KEY,
  COMPOSER_PREDICTIONS_DEFAULT,
  COMPOSER_PREDICTIONS_CHANGE_EVENT,
);
const promptEnhance = flagStore(
  PROMPT_ENHANCE_KEY,
  PROMPT_ENHANCE_DEFAULT,
  PROMPT_ENHANCE_CHANGE_EVENT,
);
const railMonosPinned = flagStore(
  RAIL_MONOS_PINNED_KEY,
  RAIL_MONOS_PINNED_DEFAULT,
  RAIL_MONOS_PINNED_CHANGE_EVENT,
);
const usagePopoverResetCredits = flagStore(
  USAGE_POPOVER_RESET_CREDITS_KEY,
  USAGE_POPOVER_RESET_CREDITS_DEFAULT,
  USAGE_POPOVER_RESET_CREDITS_CHANGE_EVENT,
);
const showRateLimitWarnings = flagStore(
  SHOW_RATE_LIMIT_WARNINGS_KEY,
  SHOW_RATE_LIMIT_WARNINGS_DEFAULT,
  SHOW_RATE_LIMIT_WARNINGS_CHANGE_EVENT,
);
const remoteAutoReconnect = flagStore(
  REMOTE_AUTO_RECONNECT_KEY,
  REMOTE_AUTO_RECONNECT_DEFAULT,
  "vibegrid:remoteautoreconnectchange",
);
const nestAgentCreatedThreads = flagStore(
  NEST_AGENT_CREATED_THREADS_KEY,
  NEST_AGENT_CREATED_THREADS_DEFAULT,
  NEST_AGENT_CREATED_THREADS_CHANGE_EVENT,
);
const pacedReveal = flagStore(
  PACED_REVEAL_KEY,
  true,
  "vibegrid:pacedrevealchange",
);
export const loadPacedReveal = pacedReveal.load;
export const savePacedReveal = pacedReveal.save;
export const usePacedReveal = pacedReveal.useFlag;

/** Usage meters fill with what is left instead of what is used. */
export const loadShowRemainingUsage = showRemainingUsage.load;
export const saveShowRemainingUsage = showRemainingUsage.save;
export const subscribeShowRemainingUsage = showRemainingUsage.subscribe;
export const useShowRemainingUsage = showRemainingUsage.useFlag;

/** Account emails stay blurred until clicked. */
export const loadMaskEmails = maskEmails.load;
export const saveMaskEmails = maskEmails.save;
export const subscribeMaskEmails = maskEmails.subscribe;
export const useMaskEmails = maskEmails.useFlag;

/** Session and mono composers spell check and autocorrect what you type. */
export const loadComposerAutocorrect = composerAutocorrect.load;
export const saveComposerAutocorrect = composerAutocorrect.save;
export const subscribeComposerAutocorrect = composerAutocorrect.subscribe;
export const useComposerAutocorrect = composerAutocorrect.useFlag;

/** The empty composer suggests the user's likely next message after a settled turn. */
export const loadComposerPredictions = composerPredictions.load;
export const saveComposerPredictions = composerPredictions.save;
export const subscribeComposerPredictions = composerPredictions.subscribe;
export const useComposerPredictions = composerPredictions.useFlag;

/** The composer offers a sparkle button that rewrites a draft into a clear prompt. */
export const loadPromptEnhanceEnabled = promptEnhance.load;
export const savePromptEnhanceEnabled = promptEnhance.save;
export const subscribePromptEnhanceEnabled = promptEnhance.subscribe;
export const usePromptEnhanceEnabled = promptEnhance.useFlag;

/** Monos sit at the top of the icon rail instead of inside the project picker. */
export const loadRailMonosPinned = railMonosPinned.load;
export const saveRailMonosPinned = railMonosPinned.save;
export const subscribeRailMonosPinned = railMonosPinned.subscribe;
export const useRailMonosPinned = railMonosPinned.useFlag;

/** Codex banked resets stay out of the usage popover details. */
export const loadUsagePopoverResetCredits = usagePopoverResetCredits.load;
export const saveUsagePopoverResetCredits = usagePopoverResetCredits.save;
export const subscribeUsagePopoverResetCredits =
  usagePopoverResetCredits.subscribe;
export const useUsagePopoverResetCredits = usagePopoverResetCredits.useFlag;

/** A tip bar warns above the composer when the account nears a usage limit. */
export const loadShowRateLimitWarnings = showRateLimitWarnings.load;
export const saveShowRateLimitWarnings = showRateLimitWarnings.save;
export const subscribeShowRateLimitWarnings = showRateLimitWarnings.subscribe;
export const useShowRateLimitWarnings = showRateLimitWarnings.useFlag;

/** A dropped tunnel is revived in the background before the machine is
 * reported offline. */
export const loadRemoteAutoReconnect = remoteAutoReconnect.load;
export const saveRemoteAutoReconnect = remoteAutoReconnect.save;
export const useRemoteAutoReconnect = remoteAutoReconnect.useFlag;

/** Sessions an agent started from another session nest under their creator
 * in the project sidebar, with a count chip to fold them away. Opt-in. */
export const loadNestAgentCreatedThreads = nestAgentCreatedThreads.load;
export const saveNestAgentCreatedThreads = nestAgentCreatedThreads.save;
export const subscribeNestAgentCreatedThreads =
  nestAgentCreatedThreads.subscribe;
export const useNestAgentCreatedThreads = nestAgentCreatedThreads.useFlag;
