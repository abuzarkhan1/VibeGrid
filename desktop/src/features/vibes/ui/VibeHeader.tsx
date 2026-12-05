import {
  vibeProjectsPhrase,
  type VibeLook,
  type VibeState,
} from "../model/vibe";
import { VibeStatus } from "./VibeStatus";

type Props = {
  agent: VibeLook;
  state?: VibeState;
  /** Before the first message the header fills the pane and says hello. */
  greeting?: boolean;
};

/**
 * Heads the Vibe's conversation: its name on a pill, like a messaging app's
 * group header, so the thread reads as a chat with someone rather than another
 * session.
 */
export function VibeHeader({
  agent,
  state = { status: "idle" },
  greeting = false,
}: Props) {
  return (
    <header
      className={`flex flex-col items-center px-6 text-center font-sans ${
        greeting ? "min-h-full justify-center py-12" : "pb-6 pt-8"
      }`}
    >
      <div className="mono-pill flex h-8 items-center rounded-full border px-3.5">
        <h2 className="text-[13px] font-semibold leading-none text-content">
          {agent.name}
        </h2>
      </div>
      {greeting ? (
        <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-content/50">
          {agent.projects.length
            ? `I can see every session, note and folder in ${vibeProjectsPhrase(agent.projects)}. Ask what’s going on, or hand me work.`
            : "Add the projects I should work on in my settings, or just ask me something."}
        </p>
      ) : (
        <VibeStatus
          state={state}
          color={agent.color}
          className="mt-2.5 max-w-sm justify-center text-[12px] text-content/45"
        />
      )}
    </header>
  );
}
