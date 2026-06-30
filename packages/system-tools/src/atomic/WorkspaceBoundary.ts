import { homedir, tmpdir } from 'node:os'
import { relative, resolve, sep } from 'node:path'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import { resolveSystemPathInput } from './Filesystem.js'

export function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const resolvedCandidate = resolve(candidatePath)
  const resolvedRoot = resolve(rootPath)
  if (resolvedCandidate === resolvedRoot) return true
  return resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)
}

// scratch/临时目录永远豁免确认（与 bash 默认 sandbox cwd 一致）。
const ScratchRootPrefixes = ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp'] as const
// 系统级目录：写入可能影响系统行为、二进制或全局配置。
const SensitiveSystemRootPrefixes = [
  '/etc',
  '/private/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/System',
  '/Library',
  '/opt',
  '/boot',
  '/var',
  '/private/var',
] as const

function isWithinAnyRoot(candidatePath: string, roots: readonly string[]): boolean {
  return roots.some((root) => isPathInsideRoot(candidatePath, root))
}

/**
 * 该绝对路径的写/改是否触及系统敏感区——需要与 bash 的危险写入一致地走确认。
 *
 * 命中条件：①系统级根目录（/etc、/usr、/System、/Library 等）；②用户主目录下的 dotfile
 * 或 dot 目录（~/.zshrc、~/.ssh/**、~/.aws/** 等凭证与登录执行面）；③macOS 自启动项
 * （~/Library/LaunchAgents|LaunchDaemons）。临时目录始终豁免。
 */
export function isSensitiveSystemMutationPath(resolvedPath: string): boolean {
  const abs = resolve(resolvedPath)
  if (isWithinAnyRoot(abs, [tmpdir(), ...ScratchRootPrefixes])) return false
  if (isWithinAnyRoot(abs, SensitiveSystemRootPrefixes)) return true

  const home = homedir()
  if (home && isPathInsideRoot(abs, home)) {
    const relativeSegments = relative(home, abs).split(sep)
    const firstSegment = relativeSegments[0] ?? ''
    if (firstSegment.startsWith('.')) return true
    if (
      relativeSegments[0] === 'Library' &&
      (relativeSegments[1] === 'LaunchAgents' || relativeSegments[1] === 'LaunchDaemons')
    ) return true
  }
  return false
}

/**
 * 写/改系统敏感路径前的确认门控，补齐 write/edit 相对 bash 缺失的那道闸：
 * bash 对工作区外的绝对路径写入会要求确认，直连的 write/edit 此前完全没有，等于旁路。
 */
export async function confirmSensitiveSystemMutation(
  ctx: ToolContext,
  resolvedPath: string,
  action: 'write' | 'edit'
): Promise<void> {
  if (!isSensitiveSystemMutationPath(resolvedPath)) return

  // 权限模型：只有交互式（有确认通道的）上下文才弹确认；无确认通道说明是后台/子 Agent 等
  // 无人值守场景——此时按"尽量不卡住 agent"的宗旨直接放行，不抛错也不阻塞。子 Agent 的
  // autonomous execution 与后台的 never-ask 会自动批准本确认，不会触达这里阻塞。
  if (!ctx.execution) return

  const verb = action === 'write' ? '写入/覆盖' : '修改'
  await ctx.execution.awaitConfirmation(
    `即将${verb}系统敏感路径：\n${resolvedPath}\n\n该路径位于系统目录或主目录的配置/凭证区（如 ~/.ssh、shell 启动文件、/etc 等），可能影响登录、凭证或系统行为。确认继续？`,
    ctx.abortSignal,
    { approvalRisk: 'high', riskScope: 'system-mutation:sensitive-path' }
  )
}

/** 写类 atomic 工具不得直接修改当前 active workspace root 内的项目文件。 */
export function assertAtomicWritePathOutsideActiveWorkspace(path: string, ctx: ToolContext): void {
  const activeRoot = ctx.system.getOverview().activeWorkspaceRoot?.trim()
  if (!activeRoot) return

  const resolvedPath = resolveSystemPathInput(path)
  if (!isPathInsideRoot(resolvedPath, activeRoot)) return

  throw new AppError(
    'VALIDATION',
    `Path is inside the active workspace root (${activeRoot}). Use workspace-edit tools instead of atomic write tools.`
  )
}

export function assertBashCwdOutsideActiveWorkspace(
  cwd: string | undefined,
  ctx: ToolContext
): void {
  if (!ctx.hasWorkspaceRoot?.()) return

  const activeRoot = ctx.system.getOverview().activeWorkspaceRoot?.trim()
  if (!activeRoot) return

  if (!cwd?.trim()) {
    throw new AppError(
      'VALIDATION',
      `bash 当前有 active workspace root (${activeRoot})，未显式 cwd 的命令可能绕过工作区门控；请改用 ws_run_command，或为系统级命令传入工作区外 cwd。`
    )
  }

  const resolvedCwd = resolveSystemPathInput(cwd)
  if (!isPathInsideRoot(resolvedCwd, activeRoot)) return

  throw new AppError(
    'VALIDATION',
    `bash cwd 位于 active workspace root (${activeRoot}) 内；请改用 ws_run_command。`
  )
}
