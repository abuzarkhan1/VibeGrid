import type { VibeLook, VibeState } from "../model/vibe";
import { VibeStatus } from "./VibeStatus";

type Props = {
  agent: VibeLook;
  state?: VibeState;
  /** Before the first message the header fills the pane. */
  greeting?: boolean;
};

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
      <h2 className={greeting ? "chat-landing-title" : "text-sm font-semibold text-content"}>
        {agent.name}
      </h2>
      {greeting ? null : (
        <VibeStatus
          state={state}
          color={agent.color}
          className="mt-2.5 max-w-sm justify-center text-[12px] text-content/45"
        />
      )}
    </header>
  );
}
