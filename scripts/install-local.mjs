import { copyFile, mkdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const target =
  process.env.OPENCODE_PLUGIN_TARGET ??
  resolve(process.env.HOME, ".config/opencode/plugins/permission-audit.ts")

await mkdir(dirname(target), { recursive: true })
await copyFile(resolve(root, "src/index.ts"), target)

console.log(`Installed permission-audit plugin to ${target}`)
