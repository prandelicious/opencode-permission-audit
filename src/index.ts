import type { Plugin } from "@opencode-ai/plugin"
import type { Permission } from "@opencode-ai/sdk"
import { appendFile, chmod, mkdir } from "node:fs/promises"

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

export type PermissionAuditEntry = {
  version: 1
  timestamp: string
  source: "permission.ask" | "event.permission.replied" | "event.permission.asked"
  outcome: "granted" | "denied" | "prompted"
  grantScope?: "once" | "always"
  sessionID: string
  requestID?: string
  permissionID?: string
  messageID?: string
  callID?: string
  permission?: string
  type?: string
  title?: string
  patterns?: string[]
  pattern?: string | string[]
  always?: string[]
  metadata?: JsonValue
  directory: string
  worktree: string
}

type PluginContext = {
  directory: string
  worktree: string
}

export function getLogDir(): string {
  return (
    process.env.OPENCODE_PERMISSION_AUDIT_DIR ??
    `${process.env.HOME}/.local/share/opencode/permission-audit`
  )
}

export function asJsonValue(value: unknown, depth = 0): JsonValue {
  if (value === null) return null

  if (typeof value === "string") return truncate(value, 4000)
  if (typeof value === "number" || typeof value === "boolean") return value
  if (typeof value !== "object") return String(value)

  if (depth >= 6) return "[MaxDepth]"

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => asJsonValue(item, depth + 1))
  }

  const result: Record<string, JsonValue> = {}
  for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    result[key] = asJsonValue(nestedValue, depth + 1)
  }
  return result
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}...` : value
}

function toPatterns(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item))
}

export async function appendEntry(entry: PermissionAuditEntry): Promise<void> {
  const logDir = getLogDir()
  await mkdir(logDir, { recursive: true, mode: 0o700 })

  const line = `${JSON.stringify(entry)}\n`
  const sessionPath = `${logDir}/${entry.sessionID}.jsonl`
  const latestPath = `${logDir}/latest.jsonl`

  await appendFile(sessionPath, line, { mode: 0o600 })
  await appendFile(latestPath, line, { mode: 0o600 })
  await Promise.all([
    chmod(logDir, 0o700).catch(() => {}),
    chmod(sessionPath, 0o600).catch(() => {}),
    chmod(latestPath, 0o600).catch(() => {}),
  ])
}

export function entryFromLegacyPermission(
  permission: Permission,
  outcome: PermissionAuditEntry["outcome"],
  ctx: PluginContext
): PermissionAuditEntry {
  const entry: PermissionAuditEntry = {
    version: 1,
    timestamp: new Date().toISOString(),
    source: "permission.ask",
    outcome,
    sessionID: permission.sessionID,
    permissionID: permission.id,
    messageID: permission.messageID,
    ...(permission.callID ? { callID: permission.callID } : {}),
    type: permission.type,
    title: permission.title,
    metadata: asJsonValue(permission.metadata),
    directory: ctx.directory,
    worktree: ctx.worktree,
  }
  return permission.pattern ? { ...entry, pattern: permission.pattern } : entry
}

export function entryFromAskedEvent(
  request: Record<string, unknown>,
  ctx: PluginContext
): PermissionAuditEntry | undefined {
  const sessionID = request.sessionID
  if (typeof sessionID !== "string") return undefined

  const tool =
    request.tool && typeof request.tool === "object"
      ? (request.tool as Record<string, unknown>)
      : undefined
  const patterns = toPatterns(request.patterns)
  const always = toPatterns(request.always)

  return {
    version: 1,
    timestamp: new Date().toISOString(),
    source: "event.permission.asked",
    outcome: "prompted",
    sessionID,
    ...(typeof request.id === "string" ? { requestID: request.id } : {}),
    ...(typeof request.permission === "string" ? { permission: request.permission } : {}),
    ...(patterns ? { patterns } : {}),
    ...(always ? { always } : {}),
    ...(typeof tool?.messageID === "string" ? { messageID: tool.messageID } : {}),
    ...(typeof tool?.callID === "string" ? { callID: tool.callID } : {}),
    metadata: asJsonValue(request.metadata),
    directory: ctx.directory,
    worktree: ctx.worktree,
  }
}

export function entryFromRepliedEvent(
  reply: Record<string, unknown>,
  pending: Map<string, PermissionAuditEntry>,
  ctx: PluginContext
): PermissionAuditEntry | undefined {
  const sessionID = reply.sessionID
  const requestID = reply.requestID ?? reply.permissionID
  if (typeof sessionID !== "string" || typeof requestID !== "string") return undefined

  const response = reply.reply ?? reply.response
  const outcome = response === "reject" || response === "deny" ? "denied" : "granted"
  const prior = pending.get(requestID)
  pending.delete(requestID)

  const entry: PermissionAuditEntry = {
    ...prior,
    version: 1,
    timestamp: new Date().toISOString(),
    source: "event.permission.replied",
    outcome,
    ...(response === "always" || response === "once" ? { grantScope: response } : {}),
    sessionID,
    requestID,
    directory: prior?.directory ?? ctx.directory,
    worktree: prior?.worktree ?? ctx.worktree,
  }
  const permissionID = typeof reply.permissionID === "string" ? reply.permissionID : prior?.permissionID
  return permissionID ? { ...entry, permissionID } : entry
}

export const PermissionAudit: Plugin = async (ctx) => {
  const pending = new Map<string, PermissionAuditEntry>()

  return {
    "permission.ask": async (input, output) => {
      const outcome =
        output.status === "allow" ? "granted" : output.status === "deny" ? "denied" : "prompted"

      const entry = entryFromLegacyPermission(input, outcome, ctx)
      await appendEntry(entry)
    },

    event: async ({ event }) => {
      const eventType = (event as { type?: string }).type
      const properties = (event as { properties?: unknown }).properties as Record<string, unknown>

      if (eventType === "permission.asked") {
        const entry = entryFromAskedEvent(properties, ctx)
        if (!entry) return
        if (entry.requestID) pending.set(entry.requestID, entry)
        await appendEntry(entry)
        return
      }

      if (eventType === "permission.replied") {
        const entry = entryFromRepliedEvent(properties, pending, ctx)
        if (entry) await appendEntry(entry)
      }
    },
  }
}

export default PermissionAudit
