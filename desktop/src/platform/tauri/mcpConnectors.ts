import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  ConnectorPreset,
  ConnectorView,
} from "../../features/settings/model/connectors";

export function connectorPresets(): Promise<ConnectorPreset[]> {
  return invoke<ConnectorPreset[]>("connector_presets");
}

export function connectorList(): Promise<ConnectorView[]> {
  return invoke<ConnectorView[]>("connector_list");
}

export function connectConnector(input: {
  preset?: string;
  url?: string;
  clientId?: string;
}): Promise<ConnectorView> {
  return invoke<ConnectorView>("connector_connect", {
    preset: input.preset ?? null,
    url: input.url ?? null,
    clientId: input.clientId ?? null,
  });
}

export function disconnectConnector(id: string): Promise<void> {
  return invoke<void>("connector_disconnect", { id });
}

export type ConnectorEvent =
  | { kind: "updated"; connector: ConnectorView }
  | { kind: "removed"; id: string };

const CONNECTOR_EVENT = "vibegrid://mcp-connector";

export function onConnectorEvent(
  handler: (event: ConnectorEvent) => void,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<ConnectorEvent>(CONNECTOR_EVENT, (event) => {
    handler(event.payload);
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}
