import { ensureKimiRegistered } from "../providers/kimi/kimiAdapter";
import { ensureCommandcodeRegistered } from "../providers/commandcode/commandcodeAdapter";
import { ensureMinimaxRegistered } from "../providers/minimax/minimaxAdapter";
import { ensureAlysisRegistered } from "../providers/alysis/alysisAdapter";
import { ensureStepcodeRegistered } from "../providers/stepcode/stepcodeAdapter";
import { ensureCodebuddyRegistered } from "../providers/codebuddy/codebuddyAdapter";
import { ensureClaudeRegistered } from "../providers/claude/claudeAdapter";
import { ensureCodexRegistered } from "../providers/codex/codexAdapter";
import { ensureCursorRegistered } from "../providers/cursor/cursorAdapter";
import { ensureFxRegistered } from "../providers/fx/fxAdapter";
import { ensureGrokRegistered } from "../providers/grok/grokAdapter";
import { ensureHermesRegistered } from "../providers/hermes/hermesAdapter";
import { ensureOpenCodeRegistered } from "../providers/opencode/opencodeAdapter";
import { ensureOmpRegistered } from "../providers/omp/ompAdapter";
import { ensurePiRegistered } from "../providers/pi/piAdapter";
import { ensureAntigravityRegistered } from "../providers/antigravity/antigravityAdapter";
import { ensureDevinRegistered } from "../providers/devin/devinAdapter";

export function registerBuiltinHarnesses(): void {
  ensureKimiRegistered();
  ensureCommandcodeRegistered();
  ensureMinimaxRegistered();
  ensureAlysisRegistered();
  ensureStepcodeRegistered();
  ensureCodebuddyRegistered();
  ensureClaudeRegistered();
  ensureCursorRegistered();
  ensureCodexRegistered();
  ensureGrokRegistered();
  ensureOpenCodeRegistered();
  ensurePiRegistered();
  ensureOmpRegistered();
  ensureFxRegistered();
  ensureHermesRegistered();
  ensureAntigravityRegistered();
  ensureDevinRegistered();
}
