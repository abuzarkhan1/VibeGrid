import { installSystem } from "./system";

const root = process.env.VIBEGRID_LIVE_ROOT ?? "";
const base = `http://127.0.0.1:${process.env.VIBEGRID_LIVE_DESK_PORT}`;
installSystem(root);

const command = async (name: string, body: object = {}) => {
  const response = await fetch(`${base}/command`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command: name, ...body }),
  });
  const answer = await response.json();
  if (!answer.ok) throw new Error(`${name}: ${answer.error}`);
  return answer.value;
};

const { registerBuiltinHarnesses } = await import(
  "../../src/integrations/harness"
);
registerBuiltinHarnesses();
const { answerMobileRequest } = await import(
  "../../src/features/mobile/useMobileBridge"
);
const { createDispatcher } = await import("../../src/features/mobile/dispatch");
const { createOwnerPort } = await import(
  "../../src/features/mobile/sessionActions"
);
const { buildSnapshot, MobileFailure } = await import(
  "../../src/features/mobile/snapshot"
);
const { setHarnessAvailability } = await import(
  "../../src/integrations/harness/core/availabilityState"
);
const { HARNESSES } = await import(
  "../../src/features/sessions/model/session"
);
const { createEngine } = await import("./engine");

setHarnessAvailability(
  Object.fromEntries(
    HARNESSES.map((id) => [id, id === "claude" || id === "codex"]),
  ) as never,
);

const projects = ["cart", "docs"].map((name) => `${root}/${name}`);
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const schedule = () => {
  timer ??= setTimeout(() => {
    timer = undefined;
    void publish();
  }, 200);
};
const engine = createEngine(schedule);
const publish = () =>
  command("publish", {
    generation,
    snapshot: buildSnapshot({
      sessions: engine.open(),
      stored: engine.stored(),
      projects,
      pinned: [projects[0]],
      hidden: () => false,
    }),
  });

engine.seed(projects[0], "Cart totals", ["Look at the cart", "Now fix it"]);
engine.seed(
  projects[0],
  "Long history",
  Array.from({ length: 70 }, (_, index) => `Step ${index + 1}`),
);
engine.seed(projects[1], "Write the guide", ["Draft the intro"]);

const port = createOwnerPort({ current: engine.host });
const dispatch = createDispatcher(port);
generation = await command("register");
await publish();
console.log("desk ready");

const answer = async (request: {
  id: string;
  generation: number;
  method: string;
  params: Record<string, unknown>;
}) => {
  const reply = await answerMobileRequest(request as never, {
    port,
    dispatch,
    sessions: engine.open,
    stored: engine.stored,
    read: engine.read,
  }).then(
    (result) => ({ ok: true, result: result ?? null }),
    (error: unknown) => {
      if (error instanceof MobileFailure) return { ok: false, code: error.code };
      console.log("desk failure", request.method, request.params, error);
      return request.method === "action"
        ? { ok: true, result: { state: "unknown", code: "failed" } }
        : { ok: false, code: "failed" };
    },
  );
  if (request.method === "action") await publish();
  await command("reply", { id: request.id, generation: request.generation, reply });
};

for (;;) {
  const request = await fetch(`${base}/next`).then((response) => response.json());
  if (request) void answer(request).catch((error) => console.log(error));
}
