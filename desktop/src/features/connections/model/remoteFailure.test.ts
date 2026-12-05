import { expect, it } from "vitest";
import {
  connectionFailureHint,
  isConnectionFailure,
  remoteErrorText,
} from "./remoteFailure";

it("treats a dead link as a link problem", () => {
  for (const message of [
    "that computer is offline",
    "Host is not answering",
    "connection refused",
    "ECONNRESET",
    "timed out waiting for a reply",
    "the tunnel closed",
    "socket hang up",
    "read ECONNRESET",
    // A project key can name a machine this desktop no longer has a record for.
    "That computer is no longer connected. Reconnect it and try again.",
  ]) {
    expect(isConnectionFailure(message)).toBe(true);
  }
});

it("does not mistake a bad request for a dead link", () => {
  for (const message of [
    "There is no folder at /work/app on this computer",
    "This project still holds 2 conversations.",
    "Path is not a directory",
    "Unsupported remote operation",
    "",
    undefined,
  ]) {
    expect(isConnectionFailure(message)).toBe(false);
  }
});

it("names the computer in the retry hint", () => {
  expect(connectionFailureHint("connection refused", "studio-mac")).toBe(
    "“studio-mac” is not answering right now. It keeps working without you; try again when it is back online.",
  );
  expect(connectionFailureHint("connection refused", undefined)).toMatch(
    /^That computer is not answering/,
  );
  // A request that failed on its own terms gets no retry sentence at all.
  expect(
    connectionFailureHint("Path is not a directory", "studio-mac"),
  ).toBeNull();
});

it("unwraps the text a bridge puts around an error", () => {
  expect(remoteErrorText(new Error("Path is not a directory"))).toBe(
    "Path is not a directory",
  );
  expect(remoteErrorText("Error: connection refused")).toBe(
    "connection refused",
  );
  expect(remoteErrorText(undefined)).toBe("");
});
