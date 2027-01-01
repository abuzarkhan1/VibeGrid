import {
  Check,
  ChevronDown,
  Lock,
  Pencil,
  Shield,
  Sparkles,
} from "../../../shared/ui/icons";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  RUNTIME_MODE_LABEL,
  RUNTIME_MODES,
  runtimeModeHint,
  unenforcedAccessNotice,
  type HarnessId,
  type RuntimeMode,
} from "../model/session";
import { Popover } from "../../../shared/ui/Popover";
import {
  keybindingShortcutTokens,
  subscribeKeybindings,
} from "../../settings/model/settings";

type Props = {
  harness?: HarnessId;
  value: RuntimeMode;
  onChange: (mode: RuntimeMode) => void;
  onClose?: () => void;
  busy?: boolean;
  side?: "top" | "bottom";
  variant?: "pill" | "plain" | "ghost";
};

const MENU_WIDTH = 288;

const ICONS: Record<RuntimeMode, typeof Lock> = {
  supervised: Lock,
  "auto-accept-edits": Pencil,
  auto: Sparkles,
  "full-access": Shield,
};

export function AccessPicker(props: Props) {
  const notice = props.harness && unenforcedAccessNotice(props.harness);
  return notice ? (
    <UnenforcedAccess notice={notice} />
  ) : (
    <AccessModePicker {...props} />
  );
}

export function UnenforcedAccess({ notice }: { notice: string }) {
  return (
    <span
      data-access-unenforced
      title={notice}
      aria-label={`Always full access. ${notice}`}
      className="flex h-7 shrink-0 items-center gap-1.5 px-2 text-[12px] text-content/65"
    >
      <Shield
        className="size-3.5 shrink-0 text-state-waiting-fg/90"
        strokeWidth={1.75}
      />
      <span className="truncate">Always full access</span>
    </span>
  );
}

function AccessModePicker({
  harness,
  value,
  onChange,
  onClose,
  busy = false,
  side = "top",
  variant = "pill",
}: Props) {
  const [open, setOpen] = useState(false);
  const accessCycleTokens = useSyncExternalStore(
    subscribeKeybindings,
    () =>
      keybindingShortcutTokens("Composer: Cycle Access Mode", "Shift+Tab") ??
      "",
    () => "Shift+Tab",
  );
  const [active, setActive] = useState(() =>
    Math.max(0, RUNTIME_MODES.indexOf(value)),
  );
  const root = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const Icon = ICONS[value];

  const dismiss = (restore: boolean) => {
    setOpen(false);
    if (restore) onCloseRef.current?.();
  };

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, RUNTIME_MODES.indexOf(value)));
  }, [open, value]);

  const pick = (mode: RuntimeMode) => {
    onChange(mode);
    dismiss(true);
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(RUNTIME_MODES.length - 1, i + 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const mode = RUNTIME_MODES[active];
      if (mode) pick(mode);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        data-access-picker-trigger
        title={`${runtimeModeHint(value, harness)}${busy ? " Changes apply to the next turn." : ""}`}
        aria-label={RUNTIME_MODE_LABEL[value]}
        aria-keyshortcuts={accessCycleTokens || undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) {
            dismiss(true);
            return;
          }
          setOpen(true);
        }}
        className={
          variant === "ghost"
            ? `flex h-7 max-w-52 items-center gap-1.5 rounded-full px-2 text-[12px] transition-colors ${
                open
                  ? "bg-content/[.08] text-content"
                  : "text-content/65 hover:bg-content/[.06] hover:text-content"
              }`
            : variant === "plain"
              ? `-mx-1.5 flex h-7 max-w-52 items-center gap-2 rounded-md px-1.5 text-[12px] text-content/85 ${
                  open ? "bg-content/8" : "hover:bg-content/6"
                }`
              : `flex h-6 max-w-52 items-center gap-1 rounded-md border border-content/15 bg-content/[.045] px-1.5 hover:bg-content/[.075] ${
                  open ? "bg-content/[.075] text-content" : "text-content"
                }`
        }
      >
        <Icon
          className={`size-3.5 shrink-0 ${value === "full-access" ? "text-state-waiting-fg/90" : ""}`}
          strokeWidth={1.75}
        />
        <span
          className={`min-w-0 truncate ${variant === "plain" || variant === "ghost" ? "" : "text-[11px]"}`}
        >
          {RUNTIME_MODE_LABEL[value]}
        </span>
        <ChevronDown
          className={`size-3 shrink-0 text-content/50 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          strokeWidth={1.75}
        />
      </button>
      {open ? (
        <Popover
          anchor={root}
          side={side}
          width={MENU_WIDTH}
          autoFocus
          onDismiss={(reason) => dismiss(reason === "escape")}
          role="listbox"
          aria-label="Access"
          data-access-picker
          tabIndex={-1}
          onKeyDown={onMenuKey}
          className="p-1"
        >
          {RUNTIME_MODES.map((mode, index) => {
            const ModeIcon = ICONS[mode];
            const selected = mode === value;
            const highlighted = index === active;
            return (
              <button
                key={mode}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(mode)}
                className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left ${
                  highlighted
                    ? "bg-selection text-content"
                    : "text-content hover:bg-content/5"
                }`}
              >
                <ModeIcon
                  className={`mt-0.5 size-3.5 shrink-0 ${mode === "full-access" ? "text-state-waiting-fg/90" : "text-content/70"}`}
                  strokeWidth={1.75}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[13px] font-medium leading-5">
                    <span className="min-w-0 flex-1">
                      {RUNTIME_MODE_LABEL[mode]}
                    </span>
                    {selected ? (
                      <Check className="size-3.5 shrink-0" strokeWidth={2} />
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-content-muted">
                    {runtimeModeHint(mode, harness)}
                  </span>
                </span>
              </button>
            );
          })}
          {busy ? (
            <p className="px-2 py-1.5 text-[11px] leading-4 text-content-muted">
              Access changes apply to the next turn. Stop and resend to apply
              them now.
            </p>
          ) : null}
        </Popover>
      ) : null}
    </div>
  );
}
