import { describe, expect, it } from "vitest";
import type { LocalServerCandidate } from "../../../platform/tauri/localServers";
import {
  buildLocalServerRows,
  detectLocalServerName,
  isIgnoredLocalServerCandidate,
  localServerRowTitle,
} from "./localServers";

function candidate(overrides: Partial<LocalServerCandidate> = {}): LocalServerCandidate {
  return {
    pid: 501,
    ppid: 1,
    command: "node",
    args: "/opt/homebrew/bin/vite --port 5173",
    lineageCommand: "",
    cwd: "/Users/me/app",
    ports: [5173],
    addresses: ["http://localhost:5173"],
    ...overrides,
  };
}

describe("localServers model", () => {
  it("classifies common dev servers from their command line", () => {
    expect(detectLocalServerName(candidate())).toBe("Vite");
    expect(
      detectLocalServerName(candidate({ args: "next dev --port 3000" })),
    ).toBe("Next.js");
    expect(
      detectLocalServerName(candidate({ command: "python3", args: "python3 -m http.server 8000" })),
    ).toBe("Python");
    expect(
      detectLocalServerName(candidate({ command: "cargo", args: "cargo run" })),
    ).toBe("Cargo");
  });

  it("classifies through an ancestor lineage when a generic child owns the port", () => {
    const child = candidate({
      command: "node",
      args: "/usr/local/bin/node /app/server.js",
      lineageCommand: "sh -c npm run dev /usr/local/bin/node /app/server.js",
    });
    expect(detectLocalServerName(child)).toBe("Dev Server");
  });

  it("classifies Windows executable names without the suffix", () => {
    const cases = [
      {
        command: "python.exe",
        args: '"C:\\Python\\python.exe" -m http.server 8000',
        name: "Python",
      },
      { command: "cargo.exe", args: "cargo.exe run", name: "Cargo" },
      { command: "go.exe", args: "go.exe run ./cmd/server", name: "Go" },
      { command: "dotnet.exe", args: "dotnet.exe watch", name: "Dotnet" },
      { command: "php.exe", args: "php.exe -S localhost:8000", name: "PHP" },
    ];
    for (const entry of cases) {
      expect(detectLocalServerName(candidate(entry))).toBe(entry.name);
    }
  });

  it("does not treat next without dev as a dev server", () => {
    expect(
      detectLocalServerName(candidate({ args: "next build" })),
    ).toBeNull();
  });

  it("ignores databases, system ports, and app helper processes", () => {
    expect(
      isIgnoredLocalServerCandidate(
        candidate({ command: "postgres", args: "postgres", ports: [5432] }),
      ),
    ).toBe(true);
    expect(
      isIgnoredLocalServerCandidate(candidate({ ports: [80] })),
    ).toBe(true);
    expect(
      isIgnoredLocalServerCandidate(
        candidate({
          args: "--type=renderer --port 8080",
          lineageCommand: "",
        }),
      ),
    ).toBe(true);
  });

  it("keeps dev rows and sorts by primary port", () => {
    const rows = buildLocalServerRows([
      candidate({ pid: 20, args: "next dev --port 3000", ports: [3000] }),
      candidate({ pid: 10 }),
      candidate({ command: "postgres", args: "postgres", ports: [5432] }),
    ]);
    expect(rows.map((row) => row.name)).toEqual(["Next.js", "Vite"]);
    expect(rows[0].pid).toBe(20);
  });

  it("drops candidates without ports or a recognizable name", () => {
    expect(
      buildLocalServerRows([
        candidate({ ports: [], addresses: [] }),
        candidate({ args: "some-random-binary --serve", lineageCommand: "" }),
      ]),
    ).toEqual([]);
  });

  it("titles single and multi-port rows", () => {
    expect(
      localServerRowTitle({
        id: "1:5173",
        pid: 1,
        name: "Vite",
        command: "vite",
        port: 5173,
        ports: [5173],
        addresses: [],
      }),
    ).toBe("Vite :5173");
    expect(
      localServerRowTitle({
        id: "1:3000,3001",
        pid: 1,
        name: "Next.js",
        command: "next dev",
        port: 3000,
        ports: [3000, 3001],
        addresses: [],
      }),
    ).toBe("Next.js :3000 :3001");
  });
});
