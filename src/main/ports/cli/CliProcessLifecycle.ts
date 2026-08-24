import { execFileSync } from 'node:child_process'

import { Log } from '@velaros-ai/core'
import { SystemPlatformCompatibility } from '@velaros-ai/system'

interface CliCommandSpec {
  file: string
  args: string[]
}

type CliProcessTreeTerminationPlan =
  | {
      kind: 'command'
      file: string
      args: string[]
    }
  | {
      kind: 'signal'
      pid: number
      fallbackPid?: number
      signal: NodeJS.Signals
    }

const log = Log.tag('CliProcessLifecycle')

/** 解析安装向导命令在目标平台上的真实 Shell 调用方式。 */
function resolveCliShellCommandSpec(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): CliCommandSpec {
  return new SystemPlatformCompatibility({ env, platform }).getShellCommandSpec(command, { env })
}

/** POSIX 用独立进程组，Windows 交给 taskkill 终止整棵进程树。 */
function shouldDetachCliProcess(platform: NodeJS.Platform = process.platform): boolean {
  return new SystemPlatformCompatibility({ platform }).shouldUseDetachedProcessGroup()
}

function buildCliProcessTreeTerminationPlan(
  pid: number,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform
): CliProcessTreeTerminationPlan {
  const compatibility = new SystemPlatformCompatibility({ platform })
  const command = compatibility.getProcessTreeKillCommandSpec(pid, signal)
  if (command) return { kind: 'command', file: command.file, args: command.args }

  const killPid = compatibility.getProcessKillPid(pid)
  return {
    kind: 'signal',
    pid: killPid,
    ...(killPid === pid ? {} : { fallbackPid: pid }),
    signal,
  }
}

/** 终止 CLI 及其派生进程；进程已退出属于正常竞态。 */
function terminateCliProcessTree(
  pid: number | undefined,
  signal: NodeJS.Signals = 'SIGTERM'
): boolean {
  if (!pid) return false
  const plan = buildCliProcessTreeTerminationPlan(pid, signal)

  try {
    if (plan.kind === 'command') {
      execFileSync(plan.file, plan.args, { stdio: 'ignore', windowsHide: true })
      return true
    }

    try {
      process.kill(plan.pid, plan.signal)
      return true
    } catch (error) {
      if (!plan.fallbackPid) throw error
      process.kill(plan.fallbackPid, plan.signal)
      return true
    }
  } catch (error) {
    log.debug('CLI 进程树终止时目标已退出或不可访问', { pid, signal, error })
    return false
  }
}

export {
  buildCliProcessTreeTerminationPlan,
  resolveCliShellCommandSpec,
  shouldDetachCliProcess,
  terminateCliProcessTree,
}
