#!/usr/bin/env node
import { createPermissionReport, loadAuditEntries, renderPermissionReport } from "./report.js"

type CliOptions = {
  command?: string
  logDir?: string
  file?: string
  since?: Date
  minApprovals?: number
}

async function main(args: string[]): Promise<void> {
  const options = parseArgs(args)

  if (!options.command || options.command === "help" || options.command === "--help") {
    process.stdout.write(helpText())
    return
  }

  if (options.command !== "report") {
    throw new Error(`Unknown command: ${options.command}`)
  }

  const entries = await loadAuditEntries({
    ...(options.logDir ? { logDir: options.logDir } : {}),
    ...(options.file ? { file: options.file } : {}),
    ...(options.since ? { since: options.since } : {}),
  })
  const reportOptions = options.minApprovals ? { minApprovals: options.minApprovals } : {}
  const report = createPermissionReport(entries, reportOptions)
  process.stdout.write(renderPermissionReport(report))
}

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = args[0] ? { command: args[0] } : {}

  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index]
    const next = args[index + 1]

    if (arg === "--log-dir" && next) {
      options.logDir = next
      index += 1
      continue
    }

    if (arg === "--file" && next) {
      options.file = next
      index += 1
      continue
    }

    if (arg === "--since" && next) {
      options.since = sinceDate(next)
      index += 1
      continue
    }

    if (arg === "--min-approvals" && next) {
      options.minApprovals = Number.parseInt(next, 10)
      if (!Number.isFinite(options.minApprovals) || options.minApprovals < 1) {
        throw new Error("--min-approvals must be a positive integer")
      }
      index += 1
      continue
    }

    throw new Error(`Unknown option: ${arg}`)
  }

  return options
}

function sinceDate(value: string): Date {
  const match = value.match(/^(\d+)([dhm])$/)
  if (!match) {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed
    throw new Error("--since must be an ISO date or duration like 7d, 12h, or 30m")
  }

  const amount = Number.parseInt(match[1]!, 10)
  const unit = match[2]
  const multiplier = unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : 60_000
  return new Date(Date.now() - amount * multiplier)
}

function helpText(): string {
  return `opencode-permission-audit

Usage:
  opencode-permission-audit report [--since 7d] [--min-approvals 2] [--log-dir PATH]

Options:
  --log-dir PATH       Directory containing latest.jsonl
  --file PATH          Read a specific JSONL file
  --since VALUE        ISO date or duration such as 7d, 12h, or 30m
  --min-approvals N   Minimum grants required before suggesting allow
`
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`opencode-permission-audit: ${message}\n`)
  process.exitCode = 1
})
