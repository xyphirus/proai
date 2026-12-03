import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fsPromises from "fs/promises";

// Mock next/server
vi.mock("next/server", () => ({
  NextResponse: {
    json: vi.fn((body, init) => ({
      status: init?.status || 200,
      body,
      json: async () => body,
    })),
  },
}));

// Mock os
vi.mock("os", () => ({
  default: { homedir: vi.fn(() => "/mock/home") },
  homedir: vi.fn(() => "/mock/home"),
}));

// Mock fs/promises
vi.mock("fs/promises", () => ({
  access: vi.fn(),
  constants: { R_OK: 4 },
}));

// The route extracts tokens through the sqlite3 CLI (better-sqlite3 is loaded with a
// bare require() that is unavailable here, so that strategy falls through).
// execFile is promisified at module load, so provide util.promisify.custom.
const { cliRunner, execFileMock } = vi.hoisted(() => {
  const cliRunner = { handler: async () => ({ stdout: "" }) };
  const execFileMock = (...args) => {
    const cb = args[args.length - 1];
    cliRunner.handler(...args.slice(0, -1)).then(
      (res) => cb(null, res.stdout, ""),
      (err) => cb(err),
    );
  };
  return { cliRunner, execFileMock };
});

vi.mock("child_process", async () => {
  const { promisify } = await import("util");
  execFileMock[promisify.custom] = (cmd, args, opts) => cliRunner.handler(cmd, args, opts);
  return { default: { execFile: execFileMock }, execFile: execFileMock };
});

// Serve sqlite3 CLI queries from a key -> value table; `which cursor` succeeds.
function useDb(table) {
  cliRunner.handler = async (cmd, args) => {
    if (cmd === "which") return { stdout: "/usr/bin/cursor\n" };
    const sql = args[1];
    const match = /key='([^']+)'/.exec(sql);
    return { stdout: match && table[match[1]] !== undefined ? `${table[match[1]]}\n` : "\n" };
  };
}

let GET;

describe("GET /api/oauth/cursor/auto-import", () => {
  const originalPlatform = process.platform;

  beforeEach(async () => {
    vi.clearAllMocks();
    cliRunner.handler = async () => ({ stdout: "" });
    Object.defineProperty(process, "platform", { value: "darwin", writable: true });
    const mod = await import("../../src/app/api/oauth/cursor/auto-import/route.js");
    GET = mod.GET;
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: originalPlatform, writable: true });
  });

  // ── Path probing ──────────────────────────────────────────────────────

  it("returns not-found listing the checked macOS locations when no db is accessible", async () => {
    vi.mocked(fsPromises.access).mockRejectedValue(new Error("ENOENT"));

    const response = await GET();

    expect(response.body.found).toBe(false);
    expect(response.body.error).toContain("Cursor database not found. Checked locations:");
    expect(response.body.error).toContain(
      "/mock/home/Library/Application Support/Cursor/User/globalStorage/state.vscdb"
    );
    expect(response.body.error).toContain("Cursor - Insiders");
  });

  // ── Token extraction ──────────────────────────────────────────────────

  it("extracts tokens using exact keys", async () => {
    vi.mocked(fsPromises.access).mockResolvedValue();
    useDb({
      "cursorAuth/accessToken": "test-token",
      "storage.serviceMachineId": "test-machine-id",
    });

    const response = await GET();

    expect(response.body.found).toBe(true);
    expect(response.body.accessToken).toBe("test-token");
    expect(response.body.machineId).toBe("test-machine-id");
  });

  it("falls back to the secondary token and machine-id keys", async () => {
    vi.mocked(fsPromises.access).mockResolvedValue();
    useDb({
      "cursorAuth/token": "fallback-token",
      "telemetry.machineId": "fallback-machine",
    });

    const response = await GET();

    expect(response.body.found).toBe(true);
    expect(response.body.accessToken).toBe("fallback-token");
    expect(response.body.machineId).toBe("fallback-machine");
  });

  it("unwraps JSON-encoded string values", async () => {
    vi.mocked(fsPromises.access).mockResolvedValue();
    useDb({
      "cursorAuth/accessToken": '"json-token"',
      "storage.serviceMachineId": '"json-machine-id"',
    });

    const response = await GET();

    expect(response.body.found).toBe(true);
    expect(response.body.accessToken).toBe("json-token");
    expect(response.body.machineId).toBe("json-machine-id");
  });

  it("asks for manual import when the db is found but tokens are missing", async () => {
    vi.mocked(fsPromises.access).mockResolvedValue();
    useDb({});

    const response = await GET();

    expect(response.body.found).toBe(false);
    expect(response.body.windowsManual).toBe(true);
    expect(response.body.dbPath).toContain("state.vscdb");
  });

  it("asks for manual import when the sqlite3 CLI is unavailable", async () => {
    vi.mocked(fsPromises.access).mockResolvedValue();
    cliRunner.handler = async () => {
      throw new Error("spawn sqlite3 ENOENT");
    };

    const response = await GET();

    expect(response.body.found).toBe(false);
    expect(response.body.windowsManual).toBe(true);
  });

  // ── Linux ─────────────────────────────────────────────────────────────

  it("linux probes the ~/.config paths", async () => {
    Object.defineProperty(process, "platform", { value: "linux", writable: true });
    vi.mocked(fsPromises.access).mockRejectedValue(new Error("ENOENT"));

    const response = await GET();

    expect(response.body.found).toBe(false);
    expect(response.body.error).toContain("/mock/home/.config/Cursor/User/globalStorage/state.vscdb");
    expect(response.body.error).toContain("/mock/home/.config/cursor/User/globalStorage/state.vscdb");
  });

  it("linux skips leftover config when Cursor is not installed", async () => {
    Object.defineProperty(process, "platform", { value: "linux", writable: true });
    // The db exists but neither `which cursor` nor cursor.desktop is present.
    vi.mocked(fsPromises.access).mockImplementation(async (p) => {
      if (String(p).endsWith("cursor.desktop")) throw new Error("ENOENT");
    });
    cliRunner.handler = async () => {
      throw new Error("not found");
    };

    const response = await GET();

    expect(response.body.found).toBe(false);
    expect(response.body.error).toContain("does not appear to be installed");
  });

  it("linux extracts tokens when Cursor is installed", async () => {
    Object.defineProperty(process, "platform", { value: "linux", writable: true });
    vi.mocked(fsPromises.access).mockResolvedValue();
    useDb({
      "cursorAuth/accessToken": "linux-token",
      "storage.serviceMachineId": "linux-machine",
    });

    const response = await GET();

    expect(response.body.found).toBe(true);
    expect(response.body.accessToken).toBe("linux-token");
    expect(response.body.machineId).toBe("linux-machine");
  });
});
