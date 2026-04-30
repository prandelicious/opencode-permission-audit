import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  createPermissionReport,
  loadAuditEntries,
  renderPermissionReport,
  type PermissionAuditEntry,
} from "../src/report.js"

let logDir: string

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "opencode-permission-report-"))
})

afterEach(async () => {
  await rm(logDir, { recursive: true, force: true })
})

describe("loadAuditEntries", () => {
  it("loads valid jsonl entries and ignores blank lines", async () => {
    await writeFile(
      join(logDir, "latest.jsonl"),
      [
        JSON.stringify({
          version: 1,
          timestamp: "2026-04-30T00:00:00.000Z",
          source: "event.permission.replied",
          outcome: "granted",
          sessionID: "session-1",
          permission: "bash",
          patterns: ["npm test*"],
          directory: "/repo",
          worktree: "/repo",
        }),
        "",
      ].join("\n")
    )

    const entries = await loadAuditEntries({ logDir })

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ permission: "bash", outcome: "granted" })
  })
})

describe("createPermissionReport", () => {
  it("recommends frequently granted patterns that were never denied", () => {
    const report = createPermissionReport(
      [
        granted("bash", "npm test*", "once"),
        granted("bash", "npm test*", "always"),
        prompted("bash", "npm test*"),
        denied("bash", "rm *"),
      ],
      { minApprovals: 2 }
    )

    expect(report.recommendations).toEqual([
      expect.objectContaining({
        permission: "bash",
        pattern: "npm test*",
        suggestedAction: "allow",
        grants: 2,
        denials: 0,
        prompts: 1,
      }),
    ])
    expect(report.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ permission: "bash", pattern: "rm *", denials: 1 }),
      ])
    )
  })

  it("does not recommend patterns with any denial", () => {
    const report = createPermissionReport(
      [granted("bash", "git status*"), granted("bash", "git status*"), denied("bash", "git status*")],
      { minApprovals: 2 }
    )

    expect(report.recommendations).toHaveLength(0)
  })
})

describe("renderPermissionReport", () => {
  it("renders evidence and opencode.json suggestion", () => {
    const report = createPermissionReport([granted("bash", "npm test*"), granted("bash", "npm test*")], {
      minApprovals: 2,
    })

    expect(renderPermissionReport(report)).toContain('"bash": {')
    expect(renderPermissionReport(report)).toContain('"npm test*": "allow"')
    expect(renderPermissionReport(report)).toContain("Evidence: granted 2, denied 0, prompted 0")
  })
})

function granted(
  permission: string,
  pattern: string,
  grantScope: "once" | "always" = "once"
): PermissionAuditEntry {
  return {
    version: 1,
    timestamp: "2026-04-30T00:00:00.000Z",
    source: "event.permission.replied",
    outcome: "granted",
    grantScope,
    sessionID: "session-1",
    permission,
    patterns: [pattern],
    directory: "/repo",
    worktree: "/repo",
  }
}

function denied(permission: string, pattern: string): PermissionAuditEntry {
  return {
    version: 1,
    timestamp: "2026-04-30T00:00:00.000Z",
    source: "event.permission.replied",
    outcome: "denied",
    sessionID: "session-1",
    permission,
    patterns: [pattern],
    directory: "/repo",
    worktree: "/repo",
  }
}

function prompted(permission: string, pattern: string): PermissionAuditEntry {
  return {
    version: 1,
    timestamp: "2026-04-30T00:00:00.000Z",
    source: "event.permission.asked",
    outcome: "prompted",
    sessionID: "session-1",
    permission,
    patterns: [pattern],
    directory: "/repo",
    worktree: "/repo",
  }
}
