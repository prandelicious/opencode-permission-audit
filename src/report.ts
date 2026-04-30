import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { getLogDir, type PermissionAuditEntry } from "./index.js"

export type { PermissionAuditEntry } from "./index.js"

export type LoadAuditEntriesOptions = {
  logDir?: string
  file?: string
  since?: Date
}

export type PermissionReportOptions = {
  minApprovals?: number
}

export type PermissionReportGroup = {
  permission: string
  pattern: string
  grants: number
  denials: number
  prompts: number
  alwaysGrants: number
  onceGrants: number
  sessions: string[]
  directories: string[]
  worktrees: string[]
}

export type PermissionRecommendation = PermissionReportGroup & {
  suggestedAction: "allow"
}

export type PermissionReport = {
  entryCount: number
  minApprovals: number
  groups: PermissionReportGroup[]
  recommendations: PermissionRecommendation[]
}

export async function loadAuditEntries(
  options: LoadAuditEntriesOptions = {}
): Promise<PermissionAuditEntry[]> {
  const file = options.file ?? join(options.logDir ?? getLogDir(), "latest.jsonl")
  const contents = await readFile(file, "utf8")
  const entries = contents
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as PermissionAuditEntry)

  if (!options.since) return entries

  return entries.filter((entry) => {
    const timestamp = Date.parse(entry.timestamp)
    return Number.isFinite(timestamp) && timestamp >= options.since!.getTime()
  })
}

export function createPermissionReport(
  entries: readonly PermissionAuditEntry[],
  options: PermissionReportOptions = {}
): PermissionReport {
  const minApprovals = options.minApprovals ?? 2
  const groups = new Map<string, PermissionReportGroup>()

  for (const entry of entries) {
    const permission = entry.permission ?? entry.type
    if (!permission) continue

    for (const pattern of patternsForEntry(entry)) {
      const key = `${permission}\u0000${pattern}`
      const group = groups.get(key) ?? {
        permission,
        pattern,
        grants: 0,
        denials: 0,
        prompts: 0,
        alwaysGrants: 0,
        onceGrants: 0,
        sessions: [],
        directories: [],
        worktrees: [],
      }

      if (entry.outcome === "granted") {
        group.grants += 1
        if (entry.grantScope === "always") group.alwaysGrants += 1
        if (entry.grantScope === "once") group.onceGrants += 1
      } else if (entry.outcome === "denied") {
        group.denials += 1
      } else {
        group.prompts += 1
      }

      addUnique(group.sessions, entry.sessionID)
      addUnique(group.directories, entry.directory)
      addUnique(group.worktrees, entry.worktree)
      groups.set(key, group)
    }
  }

  const sortedGroups = [...groups.values()].sort(compareGroups)
  const recommendations = sortedGroups
    .filter((group) => group.grants >= minApprovals && group.denials === 0)
    .map((group) => ({ ...group, suggestedAction: "allow" as const }))

  return {
    entryCount: entries.length,
    minApprovals,
    groups: sortedGroups,
    recommendations,
  }
}

export function renderPermissionReport(report: PermissionReport): string {
  const lines: string[] = [
    "# OpenCode Permission Audit Report",
    "",
    `Entries scanned: ${report.entryCount}`,
    `Minimum approvals for recommendation: ${report.minApprovals}`,
    "",
  ]

  if (report.recommendations.length === 0) {
    lines.push("No permission changes recommended from the current evidence.")
    return `${lines.join("\n")}\n`
  }

  lines.push("## Suggested opencode.json Rules", "")
  lines.push("Review before applying. These are evidence-backed suggestions, not automatic changes.", "")
  lines.push("```json")
  lines.push(JSON.stringify(renderConfigFragment(report.recommendations), null, 2))
  lines.push("```", "")
  lines.push("## Evidence", "")

  for (const recommendation of report.recommendations) {
    lines.push(`- ${recommendation.permission} ${JSON.stringify(recommendation.pattern)} -> allow`)
    lines.push(
      `  Evidence: granted ${recommendation.grants}, denied ${recommendation.denials}, prompted ${recommendation.prompts}`
    )
    lines.push(`  Sessions: ${recommendation.sessions.length}`)
    lines.push(`  Worktrees: ${recommendation.worktrees.join(", ")}`)
  }

  return `${lines.join("\n")}\n`
}

function patternsForEntry(entry: PermissionAuditEntry): string[] {
  if (entry.always?.length) return entry.always
  if (entry.patterns?.length) return entry.patterns
  if (Array.isArray(entry.pattern)) return entry.pattern
  if (entry.pattern) return [entry.pattern]
  return []
}

function addUnique(values: string[], value: string): void {
  if (!values.includes(value)) values.push(value)
}

function compareGroups(left: PermissionReportGroup, right: PermissionReportGroup): number {
  return (
    right.grants - left.grants ||
    right.prompts - left.prompts ||
    left.permission.localeCompare(right.permission) ||
    left.pattern.localeCompare(right.pattern)
  )
}

function renderConfigFragment(recommendations: readonly PermissionRecommendation[]) {
  const permission: Record<string, Record<string, "allow">> = {}

  for (const recommendation of recommendations) {
    const rules = (permission[recommendation.permission] ??= {})
    rules[recommendation.pattern] = recommendation.suggestedAction
  }

  return { permission }
}
