import { afterEach, describe, expect, it, vi } from "vitest";
import type { ControlOutcome } from "../../orchestration/model/orchestration";
import type { Session } from "../../sessions/model/session";
import {
  registerTeammateTurnBridge,
  type TeammateTurnBridge,
} from "./teammateTurnBridge";
import type { TeammateProfile } from "./types";
import type { WarRoomMessage } from "./warRoom";
import { DEFAULT_CREW_CHANNEL } from "./crewChannels";
import {
  deliverWarRoomMessage,
  readDeliveries,
  stopDelivery,
  warRoomMessageId,
  warRoomParent,
} from "./warRoomDelivery";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const target = { id: "dev", name: "Dev", status: "idle" } as TeammateProfile;
const message: WarRoomMessage = {
  id: "message",
  text: "test",
  senderName: "You",
  senderKind: "user",
  mentionedIds: ["dev"],
  createdAt: 1,
};
const input = {
  message,
  target,
  peers: [target],
  fallback: "Done",
  history: [],
};
let cleanup: (() => void) | undefined;
function setup(submit: TeammateTurnBridge["submit"]) {
  const stop = vi.fn();
  cleanup = registerTeammateTurnBridge({
    submit,
    stop,
    ensureSession: async () =>
      ({ id: "sess", cwd: "/repo", blocks: [] }) as unknown as Session,
    ensureWorkerSession: vi.fn(),
    approve: vi.fn(),
    answerQuestion: vi.fn(),
  });
  return stop;
}
const delivery = () =>
  readDeliveries().find((d) => d.messageId === message.id)!;
afterEach(() => cleanup?.());
describe("War Room delivery", () => {
  it("surfaces a disconnected bridge and rejected turns, retries without duplicating the request", async () => {
    await deliverWarRoomMessage(input);
    expect(delivery().error).toContain("disconnected");
    setup(
      vi
        .fn()
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error("offline"))
        .mockImplementationOnce((_id, _text, _files, opts) => {
          opts.onSettled({ status: "completed", text: "Done" });
          return true;
        }),
    );
    await deliverWarRoomMessage(input);
    expect(delivery().error).toContain("declined");
    await deliverWarRoomMessage(input);
    expect(delivery().error).toBe("offline");
    await deliverWarRoomMessage(input);
    expect(delivery().phase).toBe("completed");
    expect(warRoomParent(delivery().reply!, [message])).toBe(message);
  });
  it("only stops a matching live turn and ignores late callbacks", async () => {
    let finish: ((outcome: ControlOutcome) => void) | undefined;
    const stop = setup((_id, _text, _files, opts) => {
      finish = opts?.onSettled;
      return true;
    });
    await deliverWarRoomMessage(input);
    expect(delivery().phase).toBe("responding");
    await deliverWarRoomMessage({
      ...input,
      message: { ...message, id: "second" },
    });
    expect(
      readDeliveries().find((d) => d.messageId === "second")?.error,
    ).toContain("Already responding");
    stopDelivery(delivery());
    expect(stop).toHaveBeenCalledWith("sess");
    finish?.({ status: "completed", text: "late" });
    expect(delivery().phase).toBe("stopped");
  });
  it("blocks sessions outside the allowed projects and removed members", async () => {
    const submit = vi.fn();
    setup(submit);
    await deliverWarRoomMessage({
      ...input,
      channel: { ...DEFAULT_CREW_CHANNEL, projectCwds: ["/other"] },
    });
    expect(delivery().error).toContain("outside");
    await deliverWarRoomMessage({
      ...input,
      channel: { ...DEFAULT_CREW_CHANNEL, memberIds: ["qa"] },
    });
    expect(delivery().error).toContain("outside");
    expect(submit).not.toHaveBeenCalled();
  });
  it("keeps nested replies linked and IDs bounded", () => {
    const reply = { ...message, id: warRoomMessageId("m", message) };
    const next = { ...message, id: warRoomMessageId("u", reply) };
    expect(warRoomParent(next, [message, reply])).toBe(reply);
    expect(next.id.length).toBeLessThan(100);
  });
});
