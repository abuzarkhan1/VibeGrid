import {
  AiIdea,
  CircleDashed,
  CursorMagicSelection,
  MessageSquare,
  Palette,
  Share,
} from "../../../shared/ui/icons";
import { BTW_COMMAND } from "../model/btw";
import { DRAFT_COMMAND } from "../model/draftCommand";
import { DESIGN_COMMAND } from "../../canvas/model/designCommand";
import { OPERATOR_COMMAND } from "../model/operatorCommand";
import { ORCHESTRATOR_COMMAND } from "../model/orchestratorCommand";
import { PLAN_COMMAND } from "../model/plan";

type ModeCommandStyle = {
  Icon: typeof AiIdea;
  /** Text color of the command inside the prompt. */
  className: string;
  /** Rows that list the mode, such as a + menu or command list. */
  menu?: { label: string; description: string; iconClassName: string };
};

export const MODE_COMMAND_STYLES: Record<string, ModeCommandStyle> = {
  [PLAN_COMMAND.name]: {
    Icon: AiIdea,
    className: "text-content",
    menu: {
      label: "Plan mode",
      description: "Review a plan before building",
      iconClassName: "text-content/60",
    },
  },
  [OPERATOR_COMMAND.name]: {
    Icon: CursorMagicSelection,
    className: "text-content",
    menu: {
      label: "Operator",
      description: "Give this thread access to VibeGrid",
      iconClassName: "text-content/60",
    },
  },
  [ORCHESTRATOR_COMMAND.name]: {
    Icon: Share,
    className: "text-content",
    menu: {
      label: "Orchestrator",
      description: "Plan and coordinate agent work",
      iconClassName: "text-content/60",
    },
  },
  [DESIGN_COMMAND.name]: {
    Icon: Palette,
    className: "text-accent",
    menu: {
      label: "Design",
      description: "Build a design in the Canvas",
      iconClassName: "text-accent",
    },
  },
  [DRAFT_COMMAND.name]: {
    Icon: CircleDashed,
    className: "text-content/70",
    menu: {
      label: "Draft",
      description: "Save this message without starting the agent",
      iconClassName: "text-content/60",
    },
  },
  [BTW_COMMAND.name]: {
    Icon: MessageSquare,
    className: "text-state-done",
  },
};

export const COMPOSER_MODES = {
  standard: {
    label: "Standard",
    Icon: MessageSquare,
    description: "Run the agent with your current settings.",
  },
  plan: {
    label: "Plan",
    Icon: AiIdea,
    description: "Review a plan before the agent builds.",
  },
  operator: {
    label: "Operator",
    Icon: CursorMagicSelection,
    description:
      "Give this thread access to VibeGrid sessions, folders, and notes.",
  },
  orchestrator: {
    label: "Orchestrator",
    Icon: Share,
    description: "Propose and coordinate work across agents.",
  },
};

export type ComposerMode = keyof typeof COMPOSER_MODES;

/** First-line indent that, with the `/`, makes room for a mode icon. */
export const MODE_COMMAND_INDENT = "13px";

export type ModeCommandToken = {
  name: string;
  end: number;
  style: ModeCommandStyle;
};

/** Mode commands only take effect at the start of a prompt. */
export function leadingModeCommand(
  text: string,
  names: ReadonlySet<string>,
): ModeCommandToken | null {
  const match = text.match(/^\/([a-z]+)(?=\s|$)/);
  const name = match?.[1];
  if (!match || !name || !names.has(name)) return null;
  const style = MODE_COMMAND_STYLES[name];
  if (!style) return null;
  return { name, end: match[0].length, style };
}

/**
 * The leading command inside a prompt's highlight layer. The `/` keeps its
 * width so the textarea underneath stays in lockstep; the shared first-line
 * indent widens its slot to fit the icon, like the `@` of a file mention.
 */
export function ModeCommandText({
  text,
  mode,
  indent = MODE_COMMAND_INDENT,
  iconClassName = "size-3.5",
}: {
  text: string;
  mode: ModeCommandToken;
  indent?: string;
  iconClassName?: string;
}) {
  return (
    <span className={mode.style.className}>
      <span className="relative">
        <span className="text-transparent">{"/"}</span>
        <mode.style.Icon
          className={`absolute top-1/2 -translate-y-1/2 ${iconClassName}`}
          style={{ left: `-${indent}` }}
        />
      </span>
      <span key={mode.name} className="composer-mode-shimmer">
        {text.slice(1, mode.end)}
      </span>
    </span>
  );
}
