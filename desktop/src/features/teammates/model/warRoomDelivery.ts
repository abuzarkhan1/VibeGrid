import type { Attachment } from "../../sessions/model/session";
import type { CrewChannelRecord } from "./crewChannels";
import { getTeammateTurnBridge } from "./teammateTurnBridge";
import type { TeammateProfile } from "./types";
import {
  appendWarRoomMessage,
  buildWarRoomPromptForTeammate,
  type WarRoomMessage,
} from "./warRoom";

export interface Delivery {
  messageId: string;
  channelId: string;
  teammateId: string;
  name: string;
  phase: "sending" | "responding" | "failed" | "stopped" | "completed";
  startedAt: number;
  endedAt?: number;
  sessionId?: string;
  model?: string;
  inputTokens?: number;
  error?: string;
  files?: Attachment[];
  reply?: WarRoomMessage;
}

let deliveries: readonly Delivery[] = [];
const listeners = new Set<() => void>();
export function subscribeDeliveries(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const readDeliveries = () => deliveries;
export const inFlight = (d: Delivery) =>
  d.phase === "sending" || d.phase === "responding";

function publish(next: Delivery) {
  const rest = deliveries.filter(
    (d) => d.messageId !== next.messageId || d.teammateId !== next.teammateId,
  );
  deliveries = [
    ...rest.filter(inFlight),
    ...rest.filter((d) => !inFlight(d)).slice(-199),
    next,
  ];
  for (const fn of listeners) fn();
}

export function stopDelivery(d: Delivery) {
  if (!deliveries.includes(d) || !inFlight(d)) return;
  if (d.sessionId) {
    const bridge = getTeammateTurnBridge();
    if (!bridge)
      throw new Error("Crew disconnected. Reconnect to stop this turn.");
    bridge.stop(d.sessionId);
  }
  if (deliveries.includes(d))
    publish({ ...d, phase: "stopped", endedAt: Date.now() });
}

export async function deliverWarRoomMessage(input: {
  message: WarRoomMessage;
  target: TeammateProfile;
  peers: TeammateProfile[];
  history: WarRoomMessage[];
  channel?: CrewChannelRecord;
  files?: Attachment[];
  fallback: string;
}) {
  const { message, target, peers, history, channel, files } = input;
  let current: Delivery = {
    messageId: message.id,
    channelId: message.channelId || "crew",
    teammateId: target.id,
    name: target.name,
    phase: "sending",
    startedAt: Date.now(),
    files,
  };
  if (
    deliveries.some(
      (d) =>
        d.messageId === message.id && d.teammateId === target.id && inFlight(d),
    )
  )
    return;
  publish(current);
  function update(patch: Partial<Delivery>) {
    if (!deliveries.includes(current) || !inFlight(current)) return false;
    current = { ...current, ...patch };
    if (!inFlight(current)) current.endedAt = Date.now();
    publish(current);
    return true;
  }
  try {
    const bridge = getTeammateTurnBridge();
    if (!bridge) throw new Error("Crew is disconnected. Reconnect and retry.");
    if (target.status === "paused")
      throw new Error("Resume this teammate before retrying.");
    if (
      channel?.archivedAt ||
      (channel?.memberIds.length && !channel.memberIds.includes(target.id))
    ) {
      throw new Error("This teammate is outside the channel.");
    }
    if (
      deliveries.some(
        (d) => d !== current && d.teammateId === target.id && inFlight(d),
      )
    ) {
      throw new Error("Already responding. Retry when this teammate finishes.");
    }
    const session = await bridge.ensureSession(target);
    if (!deliveries.includes(current)) return;
    if (
      channel?.projectCwds.length &&
      !channel.projectCwds.includes(session.cwd)
    ) {
      throw new Error(
        "This teammate’s session is outside the channel projects. Check channel settings.",
      );
    }
    if (session.busy && session.blocks.length)
      throw new Error("Session in use. Retry when it is free.");
    const prompt = buildWarRoomPromptForTeammate({
      teammate: target,
      message: message.text,
      peers,
      history,
      channelName: channel?.name,
      channelMemoryMd: channel?.memoryMd,
    });
    if (
      !update({
        sessionId: session.id,
        model: session.model,
        inputTokens: Math.ceil(prompt.length / 4),
      })
    )
      return;
    const accepted = await bridge.submit(
      session.id,
      prompt,
      files?.length ? files : undefined,
      {
        coldCacheBypass: true,
        onSettled: (outcome) => {
          if (outcome.status === "cancelled") {
            update({ phase: "stopped" });
            return;
          }
          if (outcome.error || outcome.status === "failed") {
            update({
              phase: "failed",
              error: outcome.error || outcome.text || "The turn failed.",
            });
            return;
          }
          const reply: WarRoomMessage = {
            id: warRoomMessageId("m", message),
            channelId: current.channelId,
            senderKind: "teammate",
            teammateId: target.id,
            senderName: target.name,
            text: outcome.text?.trim() || input.fallback,
            mentionedIds: [],
            createdAt: Date.now(),
          };
          if (update({ phase: "completed", files: undefined, reply }))
            void appendWarRoomMessage(reply);
        },
      },
    );
    if (accepted === false)
      throw new Error("Turn declined. Check the engine and retry.");
    update({ phase: "responding" });
  } catch (error) {
    update({
      phase: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function warRoomMessageId(kind: "u" | "m", parent?: WarRoomMessage) {
  return `wr-${kind}-${crypto.randomUUID()}${parent ? "~" + parent.id.split("~")[0] : ""}`;
}

export function warRoomParent(
  msg: WarRoomMessage,
  messages: readonly WarRoomMessage[],
) {
  const parent = msg.id.split("~")[1];
  return parent
    ? messages.find((m) => m.id.split("~")[0] === parent)
    : undefined;
}

const dockMessages = new Map<string, string[]>();
export const DOCK_CHANNEL_SEND = "vibegrid:dock-channel-send";
export function enqueueDockMessage(channel: string, text: string) {
  dockMessages.set(channel, [...(dockMessages.get(channel) ?? []), text]);
  window.dispatchEvent(new Event(DOCK_CHANNEL_SEND));
}
export function takeDockMessages(channel: string) {
  const pending = dockMessages.get(channel) ?? [];
  dockMessages.delete(channel);
  return pending;
}
