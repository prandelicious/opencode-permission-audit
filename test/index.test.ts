import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  appendEntry,
  asJsonValue,
  entryFromAskedEvent,
  entryFromRepliedEvent,
  type PermissionAuditEntry,
} from "../src/index.js"

let logDir: string

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "opencode-permission-audit-"))
  process.env.OPENCODE_PERMISSION_AUDIT_DIR = logDir
})

afterEach(async () => {
  delete process.env.OPENCODE_PERMISSION_AUDIT_DIR
  await rm(logDir, { recursive: true, force: true })
})

describe("asJsonValue", () => {
  it("truncates long strings and limits arrays", () => {
    const value = asJsonValue({
      text: "a".repeat(4_100),
      items: Array.from({ length: 55 }, (_, index) => index),
    })

    expect(value).toMatchObject({
      text: `${"a".repeat(4_000)}...`,
    })
    expect((value as { items: unknown[] }).items).toHaveLength(50)
  })
})

describe("permission event entries", () => {
  it("captures asked event details", () => {
    const entry = entryFromAskedEvent(
      {
        id: "request-1",
        sessionID: "session-1",
        permission: "bash",
        patterns: ["npm test"],
        always: ["npm test"],
        tool: { messageID: "message-1", callID: "call-1" },
      },
      { directory: "/repo", worktree: "/repo" }
    )

    expect(entry).toMatchObject({
      source: "event.permission.asked",
      outcome: "prompted",
      sessionID: "session-1",
      requestID: "request-1",
      permission: "bash",
      patterns: ["npm test"],
      always: ["npm test"],
      messageID: "message-1",
      callID: "call-1",
      directory: "/repo",
      worktree: "/repo",
    })
  })

  it("merges replied events with pending prompt details", () => {
    const pendingEntry: PermissionAuditEntry = {
      version: 1,
      timestamp: "2026-04-30T00:00:00.000Z",
      source: "event.permission.asked",
      outcome: "prompted",
      sessionID: "session-1",
      requestID: "request-1",
      permission: "bash",
      directory: "/repo",
      worktree: "/repo",
    }
    const pending = new Map([["request-1", pendingEntry]])

    const entry = entryFromRepliedEvent(
      { sessionID: "session-1", requestID: "request-1", reply: "always" },
      pending,
      { directory: "/fallback", worktree: "/fallback" }
    )

    expect(entry).toMatchObject({
      source: "event.permission.replied",
      outcome: "granted",
      grantScope: "always",
      permission: "bash",
      directory: "/repo",
      worktree: "/repo",
    })
    expect(pending.has("request-1")).toBe(false)
  })
})

describe("appendEntry", () => {
  it("writes session and latest jsonl files with private permissions", async () => {
    await appendEntry({
      version: 1,
      timestamp: "2026-04-30T00:00:00.000Z",
      source: "event.permission.asked",
      outcome: "prompted",
      sessionID: "session-1",
      directory: "/repo",
      worktree: "/repo",
    })

    const sessionLog = await readFile(join(logDir, "session-1.jsonl"), "utf8")
    const latestLog = await readFile(join(logDir, "latest.jsonl"), "utf8")
    const dirMode = (await stat(logDir)).mode & 0o777
    const fileMode = (await stat(join(logDir, "session-1.jsonl"))).mode & 0o777

    expect(JSON.parse(sessionLog)).toMatchObject({ sessionID: "session-1" })
    expect(latestLog).toBe(sessionLog)
    expect(dirMode).toBe(0o700)
    expect(fileMode).toBe(0o600)
  })
})
