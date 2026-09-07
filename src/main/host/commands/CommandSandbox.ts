import { existsSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  buildSystemProcessConfinementSpawnSpec,
  type CommandSpec,
  type SystemProcessConfinementEvidence,
  type SystemProcessConfinementMode,
  type SystemProcessConfinementProvider,
} from '@velaros-ai/system'

type CommandSandboxMode = 'off' | 'read-only' | 'workspace-write'
type CommandSandboxReason = string

interface CommandSandboxSpec {
  mode: CommandSandboxMode
  provider?: SystemProcessConfinementProvider
  writeRoots?: readonly string[]
  network?: boolean
}

interface CommandSandboxBuildOptions extends CommandSandboxSpec {
  platform?: NodeJS.Platform
  sandboxExecPath?: string
  sandboxExecAvailable?: boolean
  bubblewrapPath?: string
  bubblewrapAvailable?: boolean
  homeDir?: string
  tempDir?: string
}

interface CommandSandboxSpawnSpecResult {
  spec: CommandSpec
  sandboxed: boolean
  reason: CommandSandboxReason
  evidence: SystemProcessConfinementEvidence
  profile?: string
}

interface SeatbeltWriteAllowDirOptions {
  writeRoots?: readonly string[]
  homeDir?: string
  tempDir?: string
}

const ToolchainCacheSubdirs = [
  'Library/Caches',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.yarn',
  '.bun',
  '.deno',
  '.cargo',
  '.rustup',
  '.gradle',
  '.m2',
  'go',
]

function resolveExistingPath(path: string): string {
  const absolute = resolve(path)
  return existsSync(absolute) ? realpathSync(absolute) : absolute
}

function pushUniqueResolved(paths: string[], seen: Set<string>, path?: string): void {
  const normalized = path?.trim()
  if (!normalized) return
  const resolvedPath = resolveExistingPath(normalized)
  if (seen.has(resolvedPath)) return
  seen.add(resolvedPath)
  paths.push(resolvedPath)
}

/** Desktop 对工具链缓存的额外写授权是宿主策略，不再由进程沙箱原语暗中决定。 */
function buildSeatbeltWriteAllowDirs(options: SeatbeltWriteAllowDirOptions = {}): string[] {
  const seen = new Set<string>()
  const paths: string[] = []
  for (const root of options.writeRoots ?? []) pushUniqueResolved(paths, seen, root)
  pushUniqueResolved(paths, seen, '/tmp')
  pushUniqueResolved(paths, seen, '/private/tmp')
  pushUniqueResolved(paths, seen, options.tempDir ?? tmpdir())

  const home = (options.homeDir ?? homedir()).trim()
  if (home) {
    for (const subdir of ToolchainCacheSubdirs) {
      pushUniqueResolved(paths, seen, join(home, subdir))
    }
  }
  return paths
}

function resolveMode(mode: CommandSandboxMode): SystemProcessConfinementMode {
  return mode === 'off' ? 'danger-full-access' : mode
}

function resolvePolicy(options: CommandSandboxBuildOptions) {
  const writeRoots = buildSeatbeltWriteAllowDirs(options)
  return {
    mode: resolveMode(options.mode),
    workspaceRoot: writeRoots[0] ?? process.cwd(),
    writeRoots,
    network: options.network,
  }
}

function toDesktopResult(
  result: ReturnType<typeof buildSystemProcessConfinementSpawnSpec>
): CommandSandboxSpawnSpecResult {
  return {
    spec: result.spec,
    sandboxed: result.evidence.enforcement !== 'none',
    reason: result.evidence.reason,
    evidence: result.evidence,
    ...(result.profile ? { profile: result.profile } : {}),
  }
}

/**
 * 缺省安全水位：默认只读，写盘必须显式放宽。
 *
 * 沙箱的实际覆盖率由默认值决定，而不是由能力决定：默认最宽档时，「调用点忘记传沙箱参数」
 * 的后果是整条命令没有约束；默认最严档时，后果只是命令跑不起来。所以放宽（更大的写根、
 * 乃至 mode: 'off'）必须由调用方显式声明，并在调用点写清楚为什么。
 */
const FailClosedCommandSandboxSpec: CommandSandboxSpec = { mode: 'read-only' }

/**
 * Desktop 薄适配：策略仍由 Desktop 决定，argv 包装与 fail-closed 语义只由 Platform/System 实现。
 */
function buildCommandSandboxSpawnSpec(
  shellSpec: CommandSpec,
  options: CommandSandboxBuildOptions
): CommandSandboxSpawnSpecResult {
  return toDesktopResult(
    buildSystemProcessConfinementSpawnSpec(
      { spec: shellSpec, policy: resolvePolicy(options) },
      {
        provider: options.provider,
        platform: options.platform,
        sandboxExecPath: options.sandboxExecPath,
        sandboxExecAvailable: options.sandboxExecAvailable,
        bubblewrapPath: options.bubblewrapPath,
        bubblewrapAvailable: options.bubblewrapAvailable,
      }
    )
  )
}

export {
  buildCommandSandboxSpawnSpec,
  type CommandSandboxBuildOptions,
  type CommandSandboxMode,
  type CommandSandboxSpawnSpecResult,
  type CommandSandboxSpec,
  FailClosedCommandSandboxSpec,
}
