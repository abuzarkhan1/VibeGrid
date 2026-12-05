import { Component, type ReactNode } from "react";
import { trackRendererFailure } from "../../features/telemetry/telemetry";

type Props = {
  children: ReactNode;
  reload?: () => void;
};

type State = {
  failed: boolean;
};

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: unknown): void {
    trackRendererFailure();
    if (import.meta.env.DEV)
      console.error("VibeGrid render failed", error, info);
    else console.error("VibeGrid renderer stopped unexpectedly");
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-full items-center justify-center bg-background-base p-6 text-content"
      >
        <div className="max-w-md">
          <h1 className="text-lg font-semibold">
            VibeGrid stopped unexpectedly
          </h1>
          <p className="mt-2 text-content-muted">
            Reload VibeGrid to continue.
          </p>
          <button
            type="button"
            className="mt-4 min-h-8 rounded-lg border border-stroke px-3 text-[13px] hover:bg-content/8"
            onClick={() =>
              this.props.reload ? this.props.reload() : location.reload()
            }
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
