import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { HostEngine } from "./engine";
import { HostStore } from "./store";
import { createHostServer } from "./server";
import { proofMessage, thumbprint, type DevicePublicJwk } from "./deviceProof";
import { HostChildBackend } from "./child-backend";
import { configureChildBackend } from "../src/integrations/harness/core/child";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { RemoteProvider } from "../src/features/connections/model/protocol";

const modelProbe = vi.hoisted(() => vi.fn());
vi.mock("../src/integrations/harness/providers/codex/codexCatalog", () => ({
  discoverCodexModels: modelProbe,
}));
// Catalog tests point the host at a stand-in provider CLI.
const binaries: { codex?: string } = {};
configureChildBackend(new HostChildBackend(binaries));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup(
  providers: RemoteProvider[] = ["codex"],
  stopTask?: (id: string, taskId: string) => Promise<void>,
  /** Providers the host can actually run, beyond the codex stub. */
  harnesses: RemoteProvider[] = [],
) {
  const directory = mkdtempSync(join(tmpdir(), "vibegrid-server-test-"));
  const store = new HostStore(join(directory, "host.db"));
  let turn: SendTurnInput | undefined;
  let finish = () => {};
  const send = vi.fn((input: SendTurnInput) => {
    turn = input;
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  const stub = () => ({
    send,
    stop: async () => finish(),
    cancel: async () => finish(),
    bind: () => {},
    approve: () => {},
    answer: () => {},
    ...(stopTask ? { stopTask } : {}),
  });
  const engine = new HostEngine(store, {
    codex: stub(),
    ...Object.fromEntries(harnesses.map((harness) => [harness, stub()])),
  });
  // Follow production's canonicalization, including Windows 8.3 paths such
  // as RUNNER~1 in the CI runner's temporary directory.
  const project = await engine.openProject(directory);
  const server = createHostServer(engine, providers);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
  } catch (error) {
    store.close();
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`;
  const first = store.issueDevice("Laptop");
  const second = store.issueDevice("Other computer");
  /** A device that paired with a key, the way a current desktop does. */
  const keyedDevice = (name = "Keyed laptop", jwkOverride?: DevicePublicJwk) => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    const publicJwk = (jwkOverride ??
      publicKey.export({ format: "jwk" })) as DevicePublicJwk;
    const device = store.issueDevice(name, { publicJwk, jkt: thumbprint(publicJwk) });
    /** Headers for one request, signed over the exact body that will be sent. */
    const proof = (
      method: string,
      params: unknown = {},
      iat = Math.floor(Date.now() / 1_000),
    ) => {
      const body = JSON.stringify({
        version: 1,
        environmentId: store.environmentId,
        method,
        params,
      });
      const jti = randomUUID();
      const sig = sign(
        "sha256",
        Buffer.from(proofMessage(method, body, store.environmentId, iat, jti)),
        { key: privateKey, dsaEncoding: "ieee-p1363" },
      ).toString("base64url");
      return {
        body,
        headers: {
          "X-VibeGrid-Proof": Buffer.from(
            JSON.stringify({ iat, jti, sig }),
          ).toString("base64url"),
        },
        signAgain: () => proof(method, params, iat),
      };
    };
    return { device, proof };
  };
  const raw = async (
    body: string,
    token: string,
    headers: Record<string, string> = {},
  ) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, ...headers },
      body,
    });
    return {
      status: response.status,
      value: (await response.json()) as { result?: any; error?: string },
    };
  };
  const call = async (
    method: string,
    params: unknown = {},
    token = first.token,
    overrides: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, ...headers },
      body: JSON.stringify({
        version: 1,
        environmentId: store.environmentId,
        method,
        params,
        ...overrides,
      }),
    });
    return {
      status: response.status,
      value: (await response.json()) as { result?: any; error?: string },
    };
  };
  cleanups.push(async () => {
    await engine.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    url,
    directory,
    engine,
    store,
    project,
    call,
    first,
    second,
    keyedDevice,
    raw,
    send,
    turn: () => turn!,
    finish: () => finish(),
  };
}

describe("device proofs", () => {
  it("refuses a device that bound a key and sent no proof", async () => {
    const s = await setup();
    const { device } = s.keyedDevice();
    const answered = await s.call("environment.describe", {}, device.token);
    expect(answered.status).toBe(401);
    // The sentence names what to do. It does not say "invalid credential",
    // because the credential is fine: the device is not proving itself.
    expect(answered.value.error).toMatch(/prove itself/);
    expect(answered.value.error).toMatch(/Update VibeGrid|pair it again/);
  });

  it("accepts a request the paired device signed", async () => {
    const s = await setup();
    const { device, proof } = s.keyedDevice();
    const { body, headers } = proof("environment.describe", {});
    const answered = await s.raw(body, device.token, headers);
    expect(answered.status).toBe(200);
    expect(answered.value.result.environmentId).toBe(s.store.environmentId);
    // The same body answers the same way when the proof is renewed.
    expect(
      (await s.raw(body, device.token, proof("environment.describe", {}).headers))
        .status,
    ).toBe(200);
  });

  it("refuses a proof that was already used", async () => {
    const s = await setup();
    const { device, proof } = s.keyedDevice();
    const signed = proof("environment.describe", {});
    expect((await s.raw(signed.body, device.token, signed.headers)).status).toBe(200);
    // Replaying a captured request is exactly what a proof has to stop.
    const replayed = await s.raw(signed.body, device.token, signed.headers);
    expect(replayed.status).toBe(401);
    expect(replayed.value.error).toMatch(/already used/);
  });

  it("refuses a proof for another body or another moment", async () => {
    const s = await setup();
    const { device, proof } = s.keyedDevice();
    const signed = proof("environment.describe", {});
    // A body swapped after signing is a body the host will not act on, even
    // when the new body is one it would otherwise accept.
    const edited = signed.body.replace('"params":{}', '"params":{"x":1}');
    expect(edited).not.toBe(signed.body);
    expect((await s.raw(edited, device.token, signed.headers)).status).toBe(401);
    const stale = proof("environment.describe", {}, Math.floor(Date.now() / 1_000) - 3_600);
    const late = await s.raw(stale.body, device.token, stale.headers);
    expect(late.status).toBe(401);
    expect(late.value.error).toMatch(/signed too long ago/);
  });

  it("binds a key to a credential that already exists", async () => {
    const s = await setup();
    const { device, proof } = s.keyedDevice("Enrolling laptop");
    // Simulate a device that paired before proofs: a credential with no key.
    s.store.revokeDevice(device.id);
    const legacy = s.store.issueDevice("Enrolling laptop");
    expect(s.store.deviceKey(legacy.id)?.jkt).toBeNull();
    expect((await s.call("environment.describe", {}, legacy.token)).status).toBe(200);

    // A key that is not a JWK is refused instead of stored.
    expect(
      (await s.call("devices.registerKey", { publicJwk: proof("x").body }, legacy.token))
        .status,
    ).toBe(400);

    const keyPair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicJwk = keyPair.publicKey.export({ format: "jwk" }) as DevicePublicJwk;
    const bound = await s.call("devices.registerKey", { publicJwk }, legacy.token);
    expect(bound.value.result).toEqual({ bound: true });
    expect(s.store.deviceKey(legacy.id)?.jkt).toBe(thumbprint(publicJwk));
    // From now on the credential alone is not enough for this device.
    expect((await s.call("environment.describe", {}, legacy.token)).status).toBe(401);
  });

  it("lists every device with when it was last seen, and revokes one", async () => {
    const s = await setup();
    const { device, proof } = s.keyedDevice("Keyed laptop");
    const signed = proof("devices.list", {});
    const listed = await s.raw(signed.body, device.token, signed.headers);
    expect(listed.status).toBe(200);
    const entries = listed.value.result.devices as {
      id: string;
      name: string;
      hasKey: boolean;
      lastUsed: number;
      current: boolean;
    }[];
    // The caller is flagged, and a device with a key says so; no token is
    // anywhere in the answer.
    expect(entries.find((entry) => entry.id === device.id)).toMatchObject({
      name: "Keyed laptop",
      hasKey: true,
      current: true,
    });
    expect(entries.find((entry) => entry.id === s.first.id)).toMatchObject({
      name: "Laptop",
      hasKey: false,
      current: false,
    });
    expect(JSON.stringify(listed.value)).not.toContain(device.token);
    expect(JSON.stringify(listed.value)).not.toContain(s.first.token);

    // Revoking another device takes effect on its next request. The caller is a
    // keyed device, so its own revoke call is signed like every other.
    const revoke = proof("devices.revoke", { deviceId: s.first.id });
    const revoked = await s.raw(revoke.body, device.token, revoke.headers);
    expect(revoked.value.result).toEqual({ revoked: true });
    expect((await s.call("environment.describe", {}, s.first.token)).status).toBe(401);
    // Revoking one that is already gone is answered, not an error.
    const again = proof("devices.revoke", { deviceId: s.first.id });
    expect(
      (await s.raw(again.body, device.token, again.headers)).value.result,
    ).toEqual({ revoked: false });
  });

  it("trades the long-lived credential for one that expires", async () => {
    const s = await setup();
    const opened = await s.call("session.open", {}, s.first.token);
    expect(opened.status).toBe(200);
    const sessionToken = opened.value.result.sessionToken as string;
    expect(sessionToken).toHaveLength(43);
    expect(opened.value.result.expiresAt).toBeGreaterThan(Date.now());

    // The session credential reaches everything the device could.
    expect(
      (await s.call("environment.describe", {}, sessionToken)).status,
    ).toBe(200);
    // The device credential now buys sessions and nothing else, so a copy of it
    // is worth at most the session's remaining lifetime.
    const rejected = await s.call("environment.describe", {}, s.first.token);
    expect(rejected.status).toBe(401);
    expect(rejected.value.error).toMatch(/session credential/);
    const renewed = await s.call("session.open", {}, s.first.token);
    expect(renewed.status).toBe(200);

    // A session credential cannot open another session.
    const again = await s.call("session.open", {}, sessionToken);
    expect(again.status).toBe(400);
  });

  it("revokes this desktop when its session credential asks", async () => {
    const s = await setup();
    const opened = await s.call("session.open", {}, s.first.token);
    const sessionToken = opened.value.result.sessionToken as string;
    // The desktop's "Revoke access and remove" asks with whatever credential it
    // is using, which after the first session is the short-lived one.
    const revoked = await s.call("devices.revokeSelf", {}, sessionToken);
    expect(revoked.value.result).toEqual({ revoked: true });
    // Revoking ends every credential of that device, the session included.
    expect((await s.call("environment.describe", {}, sessionToken)).status).toBe(401);
  });

  it("ends a device's sessions when the device is revoked or re-keyed", async () => {
    const s = await setup();
    const opened = await s.call("session.open", {}, s.first.token);
    const sessionToken = opened.value.result.sessionToken as string;
    const other = await s.call("session.open", {}, s.second.token);
    const otherSession = other.value.result.sessionToken as string;

    // Re-keying this device ends the sessions issued under the old key.
    s.store.bindDeviceKey(s.first.id, {
      kty: "EC",
      crv: "P-256",
      x: Buffer.alloc(32, 1).toString("base64url"),
      y: Buffer.alloc(32, 2).toString("base64url"),
    }, "jkt-1");
    expect((await s.call("environment.describe", {}, sessionToken)).status).toBe(401);

    // Revoking the device ends its live session at once.
    expect((await s.call("environment.describe", {}, otherSession)).status).toBe(200);
    s.store.revokeDevice(s.second.id);
    expect((await s.call("environment.describe", {}, otherSession)).status).toBe(401);
  });

  it("refuses a session credential whose lifetime has run out", async () => {
    const s = await setup();
    // Issued with a lifetime that is already over, as a host that waits too long
    // to answer would produce.
    const issued = s.store.openSession(s.first.id, Date.now() - 13 * 60 * 60_000, 12 * 60 * 60_000)!;
    expect(issued).toBeTruthy();
    const answered = await s.call("environment.describe", {}, issued.sessionToken);
    expect(answered.status).toBe(401);
    // The device credential still works for opening a fresh one.
    expect((await s.call("session.open", {}, s.first.token)).status).toBe(200);
  });

  it("will not let a credential that has been used bind its own key", async () => {
    const s = await setup();
    // A device that has worked with its credential and never bound a key: the
    // state a stolen credential would find itself in.
    s.store.noteDeviceUse(s.first.id);
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicJwk = publicKey.export({ format: "jwk" }) as DevicePublicJwk;
    const refused = await s.call("devices.registerKey", { publicJwk }, s.first.token);
    // Binding here would lock out the desktop that has been using that device.
    expect(refused.status).toBe(400);
    expect(refused.value.error).toMatch(/Pair it again/);
    expect(s.store.deviceKey(s.first.id)?.jkt).toBeNull();
    // It keeps working as it did; it simply stays unkeyed.
    expect((await s.call("environment.describe", {}, s.first.token)).status).toBe(200);
  });

  it("keeps a device that never bound a key on its credential", async () => {
    const s = await setup();
    // An older desktop sends no key and no proof. A host update must not lock
    // it out: the credential it has is still the whole of what it proves.
    expect(s.store.deviceKey(s.first.id)?.jkt).toBeNull();
    const answered = await s.call("environment.describe", {}, s.first.token);
    expect(answered.status).toBe(200);
    expect(answered.value.result.environmentId).toBe(s.store.environmentId);
  });

  it("stores the key a device offers while pairing", async () => {
    const s = await setup();
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicJwk = publicKey.export({ format: "jwk" }) as DevicePublicJwk;
    const paired = await s.raw(
      JSON.stringify({
        version: 1,
        method: "pair.exchange",
        params: {
          code: s.store.issuePairingCode(),
          deviceName: "Paired laptop",
          publicJwk,
        },
      }),
      "",
    );
    expect(paired.status).toBe(200);
    const id = paired.value.result.device.id as string;
    expect(s.store.deviceKey(id)?.jkt).toBe(thumbprint(publicJwk));
    expect(s.store.devices().find((entry) => entry.id === id)?.hasKey).toBe(true);

    // A key that is not a P-256 point is refused before a device row exists.
    const rejected = await s.raw(
      JSON.stringify({
        version: 1,
        method: "pair.exchange",
        params: {
          code: s.store.issuePairingCode(),
          deviceName: "Bad key",
          publicJwk: { ...publicJwk, y: Buffer.alloc(32).toString("base64url") },
        },
      }),
      "",
    );
    expect(rejected.status).toBe(400);
  });
});

describe("remote host API", () => {
  it("rejects a credential revoked while its request body is arriving", async () => {
    const s = await setup();
    const authenticated = vi.spyOn(s.store, "authenticated");
    const body = JSON.stringify({ version: 1, environmentId: s.store.environmentId,
      method: "commands.dispatch", params: { type: "create", commandId: "revoked-create",
        projectId: s.project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" } });
    let req: ReturnType<typeof request>;
    const response = new Promise<number | undefined>((resolve, reject) => {
      req = request(s.url, { method: "POST", headers: {
        Authorization: `Bearer ${s.first.token}`, "Content-Length": Buffer.byteLength(body),
      } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
      req.on("error", reject);
      req.write(body.slice(0, 1));
    });
    await vi.waitFor(() => expect(authenticated).toHaveBeenCalledTimes(1));
    s.store.revokeToken(s.first.token);
    req!.end(body.slice(1));
    expect(await response).toBe(401);
    expect(s.store.summaries(s.project.id)).toEqual([]);
  });

  it("uploads an authenticated attachment and sends its host path to the provider", async () => {
    const s = await setup();
    const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const upload = { id, offset: 0, size: 5, data: Buffer.from("hello").toString("base64") };
    expect((await s.call("attachments.upload", upload, "invalid")).status).toBe(401);
    expect((await s.call("attachments.upload", upload)).value.result).toEqual({ offset: 5 });
    const created = await s.call("commands.dispatch", { type: "create", commandId: "upload-create",
      projectId: s.project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" });
    const sessionId = created.value.result.sessionId;
    const sent = await s.call("commands.dispatch", { type: "send", commandId: "upload-send",
      sessionId, text: "Read this", attachments: [{ id, name: "notes.txt",
        mimeType: "text/plain", kind: "file", size: 5 }] });
    expect(sent.status).toBe(200);
    await vi.waitFor(() => expect(s.send).toHaveBeenCalledTimes(1));
    expect(s.turn().attachments?.[0].path).toContain(id);
    s.finish();
  });
  it("applies card actions to the owning project and lists their saved state", async () => {
    const s = await setup();
    const create = await s.call("commands.dispatch", {
      type: "create",
      commandId: "card-session",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const sessionId = create.value.result.sessionId;
    const changed = await s.call("sessions.update", {
      projectId: s.project.id,
      sessionId,
      title: "Codex · Card title",
      pinned: true,
    });
    expect(changed.status).toBe(200);
    expect((await s.call("sessions.list", { projectId: s.project.id })).value.result[0])
      .toMatchObject({ id: sessionId, title: "Codex · Card title", pinned: true, model: "codex:test" });
    expect((await s.call("sessions.update", {
      projectId: "wrong-project", sessionId, archived: true,
    })).status).not.toBe(200);
    expect((await s.call("sessions.delete", {
      projectId: "wrong-project", sessionId,
    })).status).not.toBe(200);
    expect((await s.call("sessions.delete", {
      projectId: s.project.id, sessionId,
    })).status).toBe(200);
    expect((await s.call("sessions.list", { projectId: s.project.id })).value.result).toEqual([]);
  });

  it("lists, creates, and selects registered remote worktrees through RPC", async () => {
    const s = await setup();
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: s.project.cwd });
    git("init", "-q");
    git("config", "core.autocrlf", "false");
    git("checkout", "-q", "-b", "main");
    writeFileSync(join(s.project.cwd, ".gitignore"), "host.db*\n");
    writeFileSync(join(s.project.cwd, "file.txt"), "initial\n");
    git("add", ".gitignore", "file.txt");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "-m",
      "initial",
    );

    const branch = await s.call("git.createBranch", {
      projectId: s.project.id,
      branch: "feature",
    });
    expect(branch.value.result.current).toBe("feature");
    expect(
      (await s.call("git.switch", { projectId: s.project.id, branch: "main" }))
        .value.result.current,
    ).toBe("main");
    // Prime the allowed-root cache before creating a checkout.
    expect((await s.call("workspace.run", { command: "list_dir", args: { path: s.project.cwd } })).status).toBe(200);
    const created = await s.call("git.worktreeCreate", {
      projectId: s.project.id,
      branch: "feature",
      base: "HEAD",
      existing: true,
    });
    expect(created.status).toBe(200);
    const tree = created.value.result;
    cleanups.push(async () =>
      rmSync(join(s.project.cwd, "..", `${s.project.name}-worktrees`), {
        recursive: true,
        force: true,
      }),
    );
    expect(tree.branch).toBe("feature");
    expect((await s.call("workspace.run", { command: "read_text_file", args: {
      path: join(tree.path, "file.txt"),
    } })).value.result).toBe("initial\n");
    expect(
      (await s.call("git.worktrees", { projectId: s.project.id })).value.result
        .worktrees,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: tree.path, branch: "feature" }),
      ]),
    );

    const opened = await s.call("commands.dispatch", {
      type: "create",
      commandId: "in-worktree",
      projectId: s.project.id,
      worktreeCwd: tree.path,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    expect(opened.status).toBe(200);
    expect(s.store.session(opened.value.result.sessionId).session.cwd).toBe(
      tree.path,
    );
    expect((await s.call("sessions.list", { projectId: s.project.id })).value.result[0])
      .toMatchObject({
        id: opened.value.result.sessionId,
        branch: "feature",
        worktreeCwd: tree.path,
        repo: s.project.name,
      });
    expect(
      (
        await s.call("commands.dispatch", {
          type: "create",
          commandId: "outside-worktree",
          projectId: s.project.id,
          worktreeCwd: tmpdir(),
          harness: "codex",
          model: "codex:test",
          runtimeMode: "supervised",
        })
      ).value.error,
    ).toContain("available worktree");

    writeFileSync(join(tree.path, "file.txt"), "changed\n");
    expect(
      (await s.call("git.diff", { projectId: s.project.id, cwd: tree.path }))
        .value.result,
    ).toContain("changed");
  });
  it("retries model discovery after a provider becomes available", async () => {
    const s = await setup();
    modelProbe.mockRejectedValueOnce(new Error("Login required"));
    modelProbe.mockResolvedValueOnce([{ id: "codex:test", name: "Test" }]);
    const first = await s.call("models.list", { projectId: s.project.id });
    expect(first.value.result.errors.codex).toBe("Login required");
    const second = await s.call("models.list", { projectId: s.project.id });
    expect(second.value.result.models.codex).toEqual([
      { id: "codex:test", name: "Test" },
    ]);
    expect(modelProbe).toHaveBeenCalledTimes(2);
  });
  it("advertises newer providers only to desktops that request them", async () => {
    const s = await setup(["codex", "cursor"], undefined, ["cursor"]);
    expect((await s.call("environment.describe")).value.result.providers)
      .toEqual(["codex"]);
    expect((await s.call("environment.describe", {
      supportedProviders: ["codex", "cursor"],
    })).value.result.providers).toEqual(["codex", "cursor"]);
  });
  it("re-probes models after the provider CLI is updated", async () => {
    const s = await setup();
    cleanups.push(async () => {
      delete binaries.codex;
    });
    writeFileSync(join(s.directory, "codex-1"), "");
    writeFileSync(join(s.directory, "codex-2"), "");
    binaries.codex = join(s.directory, "codex-1");
    modelProbe.mockClear();
    modelProbe.mockResolvedValueOnce([{ id: "codex:old", name: "Old" }]);
    modelProbe.mockResolvedValueOnce([{ id: "codex:new", name: "New" }]);
    const list = async () =>
      (await s.call("models.list", { projectId: s.project.id })).value.result
        .models.codex;
    expect(await list()).toEqual([{ id: "codex:old", name: "Old" }]);
    expect(await list()).toEqual([{ id: "codex:old", name: "Old" }]);
    binaries.codex = join(s.directory, "codex-2");
    expect(await list()).toEqual([{ id: "codex:new", name: "New" }]);
    expect(modelProbe).toHaveBeenCalledTimes(2);
  });
  it("re-probes models once the catalog is five minutes old", async () => {
    const s = await setup();
    modelProbe.mockClear();
    modelProbe.mockResolvedValueOnce([{ id: "codex:old", name: "Old" }]);
    modelProbe.mockResolvedValueOnce([{ id: "codex:new", name: "New" }]);
    const list = async () =>
      (await s.call("models.list", { projectId: s.project.id })).value.result
        .models.codex;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect(await list()).toEqual([{ id: "codex:old", name: "Old" }]);
      vi.setSystemTime(Date.now() + 4 * 60_000);
      expect(await list()).toEqual([{ id: "codex:old", name: "Old" }]);
      vi.setSystemTime(Date.now() + 60_000);
      expect(await list()).toEqual([{ id: "codex:new", name: "New" }]);
    } finally {
      vi.useRealTimers();
    }
    expect(modelProbe).toHaveBeenCalledTimes(2);
  });
  it("lets an authenticated desktop browse host folders without reading files", async () => {
    const s = await setup();
    mkdirSync(join(s.directory, "checkout"));
    writeFileSync(join(s.directory, "private.txt"), "secret");
    const listed = await s.call("projects.browse", { path: s.directory });
    expect(listed.status).toBe(200);
    expect(listed.value.result.entries).toEqual([
      { name: "checkout", path: join(s.directory, "checkout") },
    ]);
    expect(
      (await s.call("projects.browse", { path: s.directory }, "invalid"))
        .status,
    ).toBe(401);
  });
  it("allows a different client to recover work completed while the laptop was disconnected", async () => {
    const s = await setup();
    const create = await s.call("commands.dispatch", {
      type: "create",
      commandId: "create",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const id = create.value.result.sessionId;
    const command = {
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work without this client",
    };
    await s.call("commands.dispatch", command);
    await vi.waitFor(() => expect(s.send).toHaveBeenCalledTimes(1));
    s.turn().onEvent({ type: "message.delta", text: "Finished on the host" });
    s.finish();
    await vi.waitFor(() => expect(s.store.session(id).status).toBe("idle"));
    const recovered = await s.call(
      "sessions.get",
      { sessionId: id },
      s.second.token,
    );
    expect(recovered.value.result.session.blocks.at(-1).text).toBe(
      "Finished on the host",
    );
    await s.call("commands.dispatch", command, s.second.token);
    expect(s.send).toHaveBeenCalledTimes(1);
  });

  it("rejects revoked devices, browser origins, and changed host identities", async () => {
    const s = await setup();
    expect((await s.call("environment.describe", {}, "invalid")).status).toBe(
      401,
    );
    expect(
      (
        await s.call(
          "environment.describe",
          {},
          s.first.token,
          {},
          { Origin: "https://untrusted.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call("projects.list", {}, s.first.token, {
          environmentId: "different-host",
        })
      ).value.error,
    ).toContain("identity changed");
    s.store.db.prepare("DELETE FROM devices WHERE id=?").run(s.first.id);
    expect((await s.call("environment.describe")).status).toBe(401);
    expect(
      (await s.call("environment.describe", {}, s.second.token)).status,
    ).toBe(200);
  });

  it("reads and writes the settings this machine owns", async () => {
    const s = await setup();
    expect((await s.call("settings.get", {})).value.result).toEqual({ settings: {} });
    const written = await s.call("settings.set", {
      values: { defaultProvider: "codex", defaultModel: "codex:test", notify: true },
    });
    expect(written.status).toBe(200);
    expect(written.value.result).toEqual({
      settings: {
        defaultProvider: "codex",
        defaultModel: "codex:test",
        notify: "true",
      },
    });
    expect((await s.call("settings.get", {})).value.result).toEqual(
      written.value.result
    );
    // An empty value returns the key to the host's own default.
    await s.call("settings.set", { values: { defaultProvider: "" } });
    expect(
      ((await s.call("settings.get", {})).value.result as { settings: object })
        .settings
    ).toEqual({ defaultModel: "codex:test", notify: "true" });
    // A key that is not a plain settings name is refused, not stored.
    expect(
      (await s.call("settings.set", { values: { "../escape": "x" } })).status
    ).toBe(400);
  });

  it("applies this computer's own defaults to a session that wants them", async () => {
    const s = await setup();
    // With no defaults set, a caller that expresses no preference is told why
    // rather than handed a session no provider can serve.
    const bare = await s.call("commands.dispatch", {
      type: "create",
      commandId: "defaults-missing",
      projectId: s.project.id,
      runtimeMode: "supervised",
    });
    expect(bare.status).toBe(400);
    expect(String(bare.value.error)).toContain("no default provider");

    await s.call("settings.set", {
      values: { defaultProvider: "codex" },
    });
    const noModel = await s.call("commands.dispatch", {
      type: "create",
      commandId: "defaults-no-model",
      projectId: s.project.id,
      runtimeMode: "supervised",
    });
    expect(noModel.status).toBe(400);
    expect(String(noModel.value.error)).toContain("no default model");

    await s.call("settings.set", {
      values: { defaultModel: "codex:test" },
    });
    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "defaults-ok",
      projectId: s.project.id,
      runtimeMode: "supervised",
    });
    expect(created.status).toBe(200);
    const sessionId = String(
      (created.value.result as { sessionId: string }).sessionId
    );
    const stored = s.store.summaries(String(s.project.id)).find(
      (row) => row.id === sessionId
    );
    expect(stored?.harness).toBe("codex");
    expect(stored?.model).toBe("codex:test");

    // The caller's own choice still wins over the host default.
    const explicit = await s.call("commands.dispatch", {
      type: "create",
      commandId: "defaults-explicit",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:chosen",
      runtimeMode: "supervised",
    });
    expect(explicit.status, JSON.stringify(explicit.value)).toBe(200);
    const explicitId = String(
      (explicit.value.result as { sessionId: string }).sessionId
    );
    const explicitRow = s.store
      .summaries(String(s.project.id))
      .find((row) => row.id === explicitId);
    expect(explicitRow?.model).toBe("codex:chosen");
  });

  it("refuses a default provider this machine cannot run", async () => {
    const s = await setup();
    await s.call("settings.set", {
      values: { defaultProvider: "not-a-provider", defaultModel: "x:y" },
    });
    const refused = await s.call("commands.dispatch", {
      type: "create",
      commandId: "defaults-invalid",
      projectId: s.project.id,
      runtimeMode: "supervised",
    });
    expect(refused.status).toBe(400);
    expect(String(refused.value.error)).toContain("no default provider");
  });

  it("stops one background task through the provider that owns it", async () => {
    const stopped: [string, string][] = [];
    const s = await setup(["codex"], async (id, taskId) => {
      stopped.push([id, taskId]);
    });
    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "task-stop-ok",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const sessionId = created.value.result.sessionId;
    const answer = await s.call("tasks.stop", { sessionId, taskId: "task-9" });
    expect(answer.status).toBe(200);
    expect(answer.value.result).toEqual({ stopped: true });
    expect(stopped).toEqual([[sessionId, "task-9"]]);
  });

  it("reports a stop the provider could not find instead of success", async () => {
    // The adapter answers `false` when the task is not in its live set; the
    // caller must hear that, or a running task would look stopped.
    const s = await setup(["codex"], async () => false);
    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "task-stop-miss",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const sessionId = created.value.result.sessionId;
    const answer = await s.call("tasks.stop", {
      sessionId,
      taskId: "task-gone",
    });
    expect(answer.status).toBe(400);
    expect(String(answer.value.error)).toContain("not running");
  });

  it("refuses a task stop the session's provider cannot do one at a time", async () => {
    const s = await setup();
    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "task-stop-create",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    expect(created.status).toBe(200);
    const sessionId = created.value.result.sessionId;
    // Codex settles background work with its Stop; it has no per-task stop.
    const refused = await s.call("tasks.stop", { sessionId, taskId: "task-1" });
    expect(refused.status).toBe(400);
    expect(String(refused.value.error)).toContain("one at a time");
    // A session this machine does not have is refused, not silently accepted.
    expect(
      (await s.call("tasks.stop", { sessionId: "missing", taskId: "task-1" }))
        .status
    ).toBe(400);
    // Nor does an empty task id stop anything.
    expect((await s.call("tasks.stop", { sessionId, taskId: " " })).status).toBe(
      400
    );
  });

  it("removes a project from this machine only once it holds no conversations", async () => {
    const s = await setup();
    const cwd = s.project.cwd;
    // A project with a conversation refuses, and says how much is in the way.
    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "remove-create",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    expect(created.status).toBe(200);
    const refused = await s.call("projects.remove", { cwd });
    expect(refused.status).toBe(400);
    expect(String(refused.value.error)).toContain("conversation");

    // Once its conversations are gone the host forgets the project itself.
    const projectId = String(s.project.id);
    for (const row of s.store.summaries(projectId)) {
      const deleted = await s.call("sessions.delete", {
        sessionId: row.id,
        projectId,
      });
      expect(deleted.status).toBe(200);
    }
    const removed = await s.call("projects.remove", { cwd });
    expect(removed.status).toBe(200);
    expect(removed.value.result).toEqual({ cwd });
    expect(s.store.projects().some((project) => project.cwd === cwd)).toBe(
      false
    );
    // Removing it twice is refused rather than silently succeeding.
    expect((await s.call("projects.remove", { cwd })).status).toBe(400);
  });

  it("stores a project's extra folders and grants them to the next turn", async () => {
    const s = await setup();
    const extra = mkdtempSync(join(tmpdir(), "vibegrid-extra-"));
    try {
      const saved = await s.call("projects.setFolders", {
        cwd: s.project.cwd,
        folders: [extra],
      });
      expect(saved.status, JSON.stringify(saved.value)).toBe(200);
      expect(saved.value.result.project.folders).toEqual([extra]);
      // The host owns the list, so any desktop that lists projects sees it.
      const listed = s.store.projects().find((row) => row.id === s.project.id);
      expect(listed?.folders).toEqual([extra]);

      const created = await s.call("commands.dispatch", {
        type: "create",
        commandId: "folders-create",
        projectId: s.project.id,
        harness: "codex",
        model: "codex:test",
        runtimeMode: "supervised",
      });
      expect(created.status).toBe(200);
      const sessionId = String(
        (created.value.result as { sessionId: string }).sessionId
      );
      const sent = await s.call("commands.dispatch", {
        type: "send",
        commandId: "folders-send",
        sessionId,
        text: "look around",
      });
      expect(sent.status, JSON.stringify(sent.value)).toBe(200);

      // The provider is granted the folder, and told about it in the turn.
      const input = s.turn();
      expect(input.additionalFolders).toEqual([extra]);
      expect(input.text).toContain("<project_folders>");
      expect(input.text).toContain(extra);
      expect(input.text).toContain("look around");
      s.finish();
    } finally {
      rmSync(extra, { recursive: true, force: true });
    }
  });

  it("refuses a turn in a multi-folder project when the provider cannot take them", async () => {
    const s = await setup(["codex", "cursor"], undefined, ["cursor"]);
    const extra = mkdtempSync(join(tmpdir(), "vibegrid-extra-cursor-"));
    try {
      await s.call("projects.setFolders", {
        cwd: s.project.cwd,
        folders: [extra],
      });
      const created = await s.call("commands.dispatch", {
        type: "create",
        commandId: "cursor-create",
        projectId: s.project.id,
        harness: "cursor",
        model: "cursor:test",
        runtimeMode: "supervised",
      });
      const sessionId = String(
        (created.value.result as { sessionId: string }).sessionId
      );
      const refused = await s.call("commands.dispatch", {
        type: "send",
        commandId: "cursor-send",
        sessionId,
        text: "hello",
      });
      expect(refused.status).toBe(400);
      expect(String(refused.value.error)).toContain(
        "cannot access a project's additional folders"
      );
    } finally {
      rmSync(extra, { recursive: true, force: true });
    }
  });

  it("refuses a folder that is not an absolute directory on this machine", async () => {
    const s = await setup();
    const relative = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: ["relative/path"],
    });
    expect(relative.status).toBe(400);
    expect(String(relative.value.error)).toContain("absolute");

    const missing = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [join(s.directory, "not-here")],
    });
    expect(missing.status).toBe(400);
    expect(String(missing.value.error)).toContain("There is no folder at");

    // The project's own folder is not an "extra" folder.
    const itself = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [s.project.cwd],
    });
    expect(itself.status).toBe(200);
    expect(itself.value.result.project.folders).toEqual([]);
  });

  it("drops an extra folder that was deleted instead of failing the turn", async () => {
    const s = await setup();
    const extra = mkdtempSync(join(tmpdir(), "vibegrid-gone-"));
    const saved = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [extra],
    });
    expect(saved.status).toBe(200);
    rmSync(extra, { recursive: true, force: true });

    const created = await s.call("commands.dispatch", {
      type: "create",
      commandId: "gone-create",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const sessionId = String(
      (created.value.result as { sessionId: string }).sessionId
    );
    const sent = await s.call("commands.dispatch", {
      type: "send",
      commandId: "gone-send",
      sessionId,
      text: "still works",
    });
    expect(sent.status, JSON.stringify(sent.value)).toBe(200);
    const input = s.turn();
    expect(input.additionalFolders).toBeUndefined();
    expect(input.text).toBe("still works");
    s.finish();
  });

  it("lets a desktop revoke only its own credential, keeping sessions", async () => {
    const s = await setup();
    const create = await s.call("commands.dispatch", {
      type: "create",
      commandId: "create",
      projectId: s.project.id,
      harness: "codex",
      model: "codex:test",
      runtimeMode: "supervised",
    });
    const id = create.value.result.sessionId;
    expect((await s.call("devices.revokeSelf")).value.result).toEqual({
      revoked: true,
    });
    expect((await s.call("environment.describe")).status).toBe(401);
    const other = await s.call(
      "sessions.sync",
      { sessionId: id },
      s.second.token,
    );
    expect(other.value.result.value.session.id).toBe(id);
  });

  it("reads host files while rejecting traversal and symlink escapes", async () => {
    const s = await setup();
    writeFileSync(join(s.directory, "hello.txt"), "from host");
    expect(
      await s.call("files.read", {
        projectId: s.project.id,
        cwd: s.project.cwd,
        path: "hello.txt",
      }),
    ).toEqual({ status: 200, value: { result: "from host" } });
    expect(
      await s.call("files.write", {
        projectId: s.project.id,
        path: "hello.txt",
        expected: "from host",
        content: "edited",
      }),
    ).toEqual({ status: 200, value: { result: null } });
    expect(
      (
        await s.call("files.read", {
          projectId: s.project.id,
          path: "hello.txt",
        })
      ).value.result,
    ).toBe("edited");
    symlinkSync(
      tmpdir(),
      join(s.directory, "outside"),
      process.platform === "win32" ? "junction" : "dir",
    );
    expect(
      (await s.call("files.read", { projectId: s.project.id, path: "outside" }))
        .value.error,
    ).toContain("outside");
    const sibling = `${s.directory}-outside.txt`;
    writeFileSync(sibling, "must not be exposed");
    try {
      expect(
        (await s.call("files.read", { projectId: s.project.id, path: sibling }))
          .value.error,
      ).toContain("outside");
    } finally {
      rmSync(sibling);
    }
    expect(
      (await s.call("files.read", { projectId: s.project.id, path: ".." }))
        .value.error,
    ).toContain("outside");
  });

  it("answers this app's file commands inside host projects only", async () => {
    const s = await setup();
    const outside = mkdtempSync(join(tmpdir(), "vibegrid-outside-"));
    cleanups.push(async () => rmSync(outside, { recursive: true, force: true }));
    const checkout = join(s.directory, "checkout");
    mkdirSync(join(checkout, "src"), { recursive: true });
    writeFileSync(join(checkout, "src", "app.ts"), "before\n");
    const project = await s.engine.openProject(checkout);
    const root = project.cwd.replace(/\\/g, "/");
    const run = async (command: string, args: Record<string, unknown>) =>
      (await s.call("workspace.run", { command, args })).value;

    expect((await run("list_dir", { path: root })).result).toEqual([
      { name: "src", path: `${root}/src`, isDir: true, ignored: false },
    ]);
    expect(
      (await run("read_text_file", { path: `${root}/src/app.ts` })).result,
    ).toBe("before\n");
    expect(
      (await run("read_binary_file", { path: `${root}/src/app.ts` })).result,
    ).toBe(Buffer.from("before\n").toString("base64"));
    await run("write_text_file", { path: `${root}/src/app.ts`, content: "after\n" });
    expect(
      (await run("read_text_file", { path: `${root}/src/app.ts` })).result,
    ).toBe("after\n");
    writeFileSync(join(checkout, "src", "app.ts"), "external\n");
    expect(
      (
        await run("write_text_file", {
          path: `${root}/src/app.ts`,
          content: "stale draft\n",
          expectedContent: "after\n",
        })
      ).error,
    ).toContain("File changed on disk");
    expect(readFileSync(join(checkout, "src", "app.ts"), "utf8")).toBe(
      "external\n",
    );
    await run("write_text_file", {
      path: `${root}/src/app.ts`,
      content: "saved after conflict\n",
      expectedContent: "external\n",
    });
    expect(readFileSync(join(checkout, "src", "app.ts"), "utf8")).toBe(
      "saved after conflict\n",
    );
    const [stat] = (
      await run("stat_files", { paths: [`${root}/src/app.ts`, `${root}/nope`] })
    ).result;
    expect(stat).toMatchObject({ path: `${root}/src/app.ts` });
    expect(typeof stat.mtimeMs).toBe("number");

    expect(
      (await run("create_path", { parent: root, name: "docs/a.md", isDir: false }))
        .result,
    ).toBe(`${root}/docs/a.md`);
    expect(
      (await run("create_path", { parent: root, name: "docs/a.md", isDir: false }))
        .error,
    ).toContain("already exists");
    expect(
      (await run("rename_path", { path: `${root}/docs/a.md`, name: "b.md" }))
        .result,
    ).toBe(`${root}/docs/b.md`);
    expect(
      (await run("copy_path", { from: `${root}/docs/b.md`, destParent: `${root}/docs` }))
        .result,
    ).toBe(`${root}/docs/b copy.md`);
    expect(
      (await run("move_path", { from: `${root}/docs/b.md`, destParent: `${root}/src` }))
        .result,
    ).toBe(`${root}/src/b.md`);
    await run("delete_path", { path: `${root}/docs` });
    expect(
      (await run("list_project_files", { cwd: root })).result
        .map((file: { relative: string }) => file.relative)
        .sort(),
    ).toEqual(["src/app.ts", "src/b.md"]);
    expect(
      (await s.call("files.index", { projectId: project.id, cwd: root }))
        .value.result,
    ).toEqual(["src/app.ts", "src/b.md"]);

    const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
    git("init", "-q");
    git("config", "user.name", "Host Test");
    git("config", "user.email", "host@example.test");
    git("add", "src");
    git("commit", "-qm", "initial");
    writeFileSync(join(root, "src", "app.ts"), "changed\n");
    expect((await run("search_project", { options: { cwd: root, query: "changed" } })).result.matches)
      .toContainEqual(expect.objectContaining({
        path: `${root}/src/app.ts`, relative: "src/app.ts", line: 1,
      }));
    const gitIndex = (await run("git_diff_index", { cwd: root })).result;
    expect(gitIndex.files).toContainEqual(expect.objectContaining({
      path: "src/app.ts", relative: "src/app.ts", unstaged: true,
    }));
    expect((await run("git_file_diff", { cwd: root, relative: "src/app.ts", staged: false })).result)
      .toMatchObject({ original: "saved after conflict\n", current: "changed\n" });
    await run("git_stage_file", { cwd: root, relative: "src/app.ts" });
    expect((await run("git_diff_index", { cwd: root })).result.files)
      .toContainEqual(expect.objectContaining({ relative: "src/app.ts", staged: true }));
    const history = (await run("git_history", { cwd: root, limit: 10 })).result;
    expect(history.commits[0])
      .toMatchObject({ subject: "initial", head: true });
    expect(history.commits[0].timestamp).toBeLessThan(10_000_000_000);
    expect((await run("git_commit_files", { cwd: root, sha: history.head })).result)
      .toContainEqual(expect.objectContaining({ relative: "src/app.ts", additions: 1 }));
    expect((await run("git_commit_file_diff", {
      cwd: root, sha: history.head, relative: "src/app.ts",
    })).result).toMatchObject({ original: "", current: "saved after conflict\n", status: "added" });
    expect((await run("git_worktrees", { cwd: root })).result.worktrees)
      .toContainEqual(expect.objectContaining({ path: project.cwd, isMain: true }));

    for (const path of [outside, `${root}/../outside`, `${root}/.git/config`])
      expect((await run("read_text_file", { path })).error).toBeTruthy();
    expect(
      (await run("write_text_file", { path: join(outside, "x"), content: "x" }))
        .error,
    ).toContain("outside");
    expect((await run("delete_path", { path: root })).error).toBeTruthy();
    expect((await run("rm_rf", { path: root })).error).toContain("Unsupported");
  });

  it("browses and commits changes in the host checkout", async () => {
    const s = await setup();
    const checkout = join(s.directory, "checkout");
    mkdirSync(checkout);
    const project = await s.engine.openProject(checkout);
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: checkout });
    git("init", "-q");
    git("config", "user.name", "Host Test");
    git("config", "user.email", "host@example.test");
    mkdirSync(join(checkout, "src"));
    writeFileSync(join(checkout, "src", "app.ts"), "before\n");
    git("add", "--", ".");
    git("commit", "-qm", "initial");
    writeFileSync(join(checkout, "src", "app.ts"), "after\n");
    writeFileSync(join(checkout, "new.ts"), "new\n");

    const root = await s.call("files.list", {
      projectId: project.id,
      path: "",
    });
    expect(root.status).toBe(200);
    expect(root.value.result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "src", isDir: true }),
        expect.objectContaining({ name: "new.ts", isDir: false }),
      ]),
    );
    expect(
      (
        await s.call("files.search", {
          projectId: project.id,
          query: "app",
        })
      ).value.result,
    ).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
    expect(
      (
        await s.call("files.searchContent", {
          projectId: project.id,
          query: "after",
        })
      ).value.result,
    ).toMatchObject({
      matches: [expect.objectContaining({ relative: "src/app.ts", line: 1 })],
      truncated: false,
    });
    expect(
      (await s.call("files.list", { projectId: project.id, path: "src" })).value
        .result[0].name,
    ).toBe("app.ts");
    expect(
      (await s.call("files.list", { projectId: project.id, path: ".." })).value
        .error,
    ).toContain("outside");
    expect(
      (
        await s.call("files.list", {
          projectId: project.id,
          cwd: s.directory,
          path: "",
        })
      ).value.error,
    ).toContain("worktree");

    const index = await s.call("git.index", { projectId: project.id });
    expect(index.value.result.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          relative: "src/app.ts",
          status: "modified",
          unstaged: true,
        }),
        expect.objectContaining({
          relative: "new.ts",
          status: "untracked",
          unstaged: true,
        }),
      ]),
    );
    const diff = await s.call("git.fileDiff", {
      projectId: project.id,
      path: "src/app.ts",
      staged: false,
    });
    expect(diff.value.result).toMatchObject({
      original: "before\n",
      current: "after\n",
    });
    expect(
      (
        await s.call("git.action", {
          projectId: project.id,
          action: "stage",
          path: "../escape",
        })
      ).value.error,
    ).toContain("outside");
    expect(
      (
        await s.call("git.action", {
          projectId: project.id,
          action: "stageContents",
          path: "src/app.ts",
          content: "selected\n",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await s.call("git.fileDiff", {
          projectId: project.id,
          path: "src/app.ts",
          staged: true,
        })
      ).value.result.current,
    ).toBe("selected\n");
    expect(
      (
        await s.call("git.action", {
          projectId: project.id,
          action: "stageAll",
        })
      ).status,
    ).toBe(200);
    const staged = await s.call("git.index", { projectId: project.id });
    expect(
      staged.value.result.files.every(
        (file: { staged: boolean }) => file.staged,
      ),
    ).toBe(true);
    expect(
      (
        await s.call("git.action", {
          projectId: project.id,
          action: "commit",
          message: "remote commit",
        })
      ).status,
    ).toBe(200);
    expect(
      (await s.call("git.index", { projectId: project.id })).value.result.files,
    ).toEqual([]);
  });

  it("pairs a fresh desktop with a single-use code over an unauthenticated request", async () => {
    const s = await setup();
    const code = s.store.issuePairingCode();
    const pair = (value: string, name = "New laptop") =>
      fetch(s.url, {
        method: "POST",
        body: JSON.stringify({
          version: 1,
          method: "pair.exchange",
          params: { code: value, deviceName: name },
        }),
      });
    // Normalization: case and separators do not matter.
    const spaced = `${code.slice(0, 4)}-${code.slice(4).toLowerCase()}`;
    const response = await pair(spaced);
    expect(response.status).toBe(200);
    const value = (await response.json()) as {
      result: {
        protocolVersion: number;
        environmentId: string;
        capabilities: string[];
        device: { id: string; name: string; token: string };
      };
    };
    expect(value.result.protocolVersion).toBe(1);
    expect(value.result.environmentId).toBe(s.store.environmentId);
    expect(value.result.capabilities).toContain("tunnel.v2");
    expect(value.result.device.name).toBe("New laptop");
    expect(value.result.device.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await pair(code)).status).toBe(401);
    const describe = await s.call(
      "environment.describe",
      {},
      value.result.device.token,
    );
    expect(describe.status).toBe(200);
    expect(describe.value.result.capabilities).toContain("tunnel.v2");
    expect(s.store.authenticatedDevice(value.result.device.token)?.id).toBe(
      value.result.device.id,
    );
  });

  it("keeps every unauthenticated rejection generic and rate-limits the handshake", async () => {
    const s = await setup();
    const attempt = (code: string) =>
      fetch(s.url, {
        method: "POST",
        body: JSON.stringify({
          version: 1,
          method: "pair.exchange",
          params: { code },
        }),
      });
    for (let index = 0; index < 10; index++) {
      const response = await attempt("AAAAAAAA");
      expect(response.status).toBe(401);
      expect(((await response.json()) as { error: string }).error).toBe(
        "Pairing code is invalid or expired",
      );
    }
    expect((await attempt("AAAAAAAA")).status).toBe(429);
    const code = s.store.issuePairingCode();
    expect((await attempt(code)).status).toBe(429);
    expect(
      (
        await fetch(s.url, {
          method: "POST",
          body: JSON.stringify({
            version: 1,
            method: "environment.describe",
            params: {},
          }),
        })
      ).status,
    ).toBe(401);
  });
});

describe("host folder grants", () => {
  it("refuses the filesystem root and this host's own data directory", async () => {
    const s = await setup();
    const root = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [parse(s.project.cwd).root],
    });
    expect(root.status).toBe(400);
    expect(String(root.value.error)).toContain("whole filesystem");

    // The database, the attachments and the credentials live in the host's own
    // directory; a grant of it, or of anything inside it, would hand a turn
    // everything the host keeps.
    mkdirSync(join(s.directory, "attachments"), { recursive: true });
    const data = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [join(s.directory, "attachments")],
    });
    expect(data.status).toBe(400);
    expect(String(data.value.error)).toContain("its own data");
  });

  it("removes a setting when the desktop sends null, not a stored word", async () => {
    const s = await setup();
    await s.call("settings.set", { values: { defaultProvider: "codex" } });
    const cleared = await s.call("settings.set", {
      values: { defaultProvider: null },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.value.result.settings).toEqual({});
  });
});

describe("host folder grants resolve symlinks first", () => {
  it("refuses a symlink that points at this host's own data directory", async () => {
    const s = await setup();
    mkdirSync(join(s.directory, "attachments"), { recursive: true });
    const link = join(s.project.cwd, "innocent-looking");
    symlinkSync(join(s.directory, "attachments"), link, "dir");
    const reply = await s.call("projects.setFolders", {
      cwd: s.project.cwd,
      folders: [link],
    });
    expect(reply.status).toBe(400);
    expect(String(reply.value.error)).toContain("its own data");
  });
});

describe("a repeated request is replayed, not run again", () => {
  it("answers the first result for the same request id", async () => {
    const s = await setup();
    const params = {
      command: "git_commit",
      args: { cwd: s.project.cwd, message: "The only commit" },
    };
    const call = async (payload: object) => {
      const response = await fetch(s.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${s.first.token}` },
        body: JSON.stringify({
          version: 1,
          environmentId: s.store.environmentId,
          ...payload,
        }),
      });
      return { status: response.status, body: await response.json() };
    };
    const body = {
      method: "workspace.run",
      params,
      requestId: "5d0e6f4a-0000-4000-8000-000000000001",
    };
    execFileSync("git", ["init", "-q"], { cwd: s.project.cwd });
    execFileSync("git", ["config", "user.email", "host@example.com"], { cwd: s.project.cwd });
    execFileSync("git", ["config", "user.name", "Host"], { cwd: s.project.cwd });
    writeFileSync(join(s.project.cwd, "note.txt"), "one");
    execFileSync("git", ["add", "note.txt"], { cwd: s.project.cwd });
    const first = await call(body);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    // The second send is the same request; it must not commit again (which
    // would fail, because nothing is left to commit) and must answer the same.
    const second = await call(body);
    expect(second.status).toBe(200);
    expect(second.body.result ?? null).toEqual(first.body.result ?? null);
    expect(
      execFileSync("git", ["log", "--oneline"], { cwd: s.project.cwd })
        .toString()
        .trim()
        .split("\n").length,
    ).toBe(1);

    // The same id with a different payload is a desktop bug, not a replay.
    const mismatched = await call({
      ...body,
      params: { ...params, args: { ...request, message: "Something else" } },
    });
    expect(mismatched.status).toBe(400);
    expect(String(mismatched.body.error)).toContain("different payload");
  });
});
