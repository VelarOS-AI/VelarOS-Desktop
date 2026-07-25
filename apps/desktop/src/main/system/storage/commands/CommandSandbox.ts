import { existsSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { isFalse } from '@velaros-ai/core'
import type { CommandSpec } from '@velaros-ai/core/utils/PlatformCompatibilityHelper'

type CommandSandboxMode = 'off' | 'workspace-write'
type CommandSandboxReason =
  | 'disabled'
  | 'unsupported-platform'
  | 'sandbox-exec-unavailable'
  | 'bubblewrap-unavailable'
  | 'enforced'

interface CommandSandboxSpec {
  mode: CommandSandboxMode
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
  profile?: string
}

interface SeatbeltWriteAllowDirOptions {
  writeRoots?: readonly string[]
  homeDir?: string
  tempDir?: string
}

const SandboxExecPath = '/usr/bin/sandbox-exec'
const BubblewrapPath = '/usr/bin/bwrap'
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

function commandSandboxSpecDisabled(
  reason: CommandSandboxReason,
  spec: CommandSpec
): CommandSandboxSpawnSpecResult {
  return { spec, sandboxed: false, reason }
}

function sandboxExecExists(path: string): boolean {
  return existsSync(path)
}

function resolveExistingPath(path: string): string {
  const absolute = resolve(path)
  if (!existsSync(absolute)) return absolute
  return realpathSync(absolute)
}

function pushUniqueResolved(paths: string[], seen: Set<string>, path: string | undefined): void {
  const normalized = path?.trim()
  if (!normalized) return

  const resolvedPath = resolveExistingPath(normalized)
  if (seen.has(resolvedPath)) return

  seen.add(resolvedPath)
  paths.push(resolvedPath)
}

function buildSeatbeltWriteAllowDirs(options: SeatbeltWriteAllowDirOptions = {}): string[] {
  const seen = new Set<string>()
  const paths: string[] = []

  for (const root of options.writeRoots ?? []) {
    pushUniqueResolved(paths, seen, root)
  }

  pushUniqueResolved(paths, seen, '/dev')
  pushUniqueResolved(paths, seen, '/tmp')
  pushUniqueResolved(paths, seen, '/private/tmp')
  pushUniqueResolved(paths, seen, '/private/var/folders')
  pushUniqueResolved(paths, seen, options.tempDir ?? tmpdir())

  const home = (options.homeDir ?? homedir()).trim()
  if (home) {
    for (const subdir of ToolchainCacheSubdirs) {
      pushUniqueResolved(paths, seen, join(home, subdir))
    }
  }

  return paths
}

function quoteSeatbeltString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function buildSeatbeltProfile(options: CommandSandboxBuildOptions): string {
  const lines = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write*',
  ]

  for (const path of buildSeatbeltWriteAllowDirs(options)) {
    lines.push(`  (subpath ${quoteSeatbeltString(path)})`)
  }

  lines.push(')')

  if (isFalse(options.network)) {
    lines.push('(deny network*)')
  }

  return lines.join('\n')
}

function buildBubblewrapSpawnSpec(
  shellSpec: CommandSpec,
  options: CommandSandboxBuildOptions
): CommandSandboxSpawnSpecResult {
  const bubblewrapPath = options.bubblewrapPath ?? BubblewrapPath
  const available = options.bubblewrapAvailable ?? sandboxExecExists(bubblewrapPath)
  if (!available) return commandSandboxSpecDisabled('bubblewrap-unavailable', shellSpec)

  const args = [
    '--die-with-parent',
    '--new-session',
    '--unshare-pid',
    '--ro-bind',
    '/',
    '/',
    '--dev-bind',
    '/dev',
    '/dev',
    '--proc',
    '/proc',
  ]

  if (isFalse(options.network)) args.push('--unshare-net')

  for (const writeDir of buildSeatbeltWriteAllowDirs(options)) {
    if (writeDir === '/dev' || !existsSync(writeDir)) continue
    args.push('--bind', writeDir, writeDir)
  }

  args.push('--', shellSpec.file, ...shellSpec.args)
  return {
    spec: { file: bubblewrapPath, args },
    sandboxed: true,
    reason: 'enforced',
  }
}

function buildCommandSandboxSpawnSpec(
  shellSpec: CommandSpec,
  options: CommandSandboxBuildOptions
): CommandSandboxSpawnSpecResult {
  if (options.mode === 'off') return commandSandboxSpecDisabled('disabled', shellSpec)

  const platform = options.platform ?? process.platform
  if (platform === 'linux') return buildBubblewrapSpawnSpec(shellSpec, options)
  if (platform !== 'darwin') return commandSandboxSpecDisabled('unsupported-platform', shellSpec)

  const sandboxExecPath = options.sandboxExecPath ?? SandboxExecPath
  const available = options.sandboxExecAvailable ?? sandboxExecExists(sandboxExecPath)
  if (!available) return commandSandboxSpecDisabled('sandbox-exec-unavailable', shellSpec)

  const profile = buildSeatbeltProfile(options)
  return {
    spec: {
      file: sandboxExecPath,
      args: ['-p', profile, shellSpec.file, ...shellSpec.args],
    },
    sandboxed: true,
    reason: 'enforced',
    profile,
  }
}

export {
  buildBubblewrapSpawnSpec,
  buildCommandSandboxSpawnSpec,
  buildSeatbeltProfile,
  buildSeatbeltWriteAllowDirs,
  type CommandSandboxBuildOptions,
  type CommandSandboxMode,
  type CommandSandboxSpawnSpecResult,
  type CommandSandboxSpec,
}
