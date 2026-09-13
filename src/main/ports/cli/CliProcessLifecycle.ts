import { optionalWhen } from '@velaros-ai/core'
import { SystemPlatformCompatibility } from '@velaros-ai/system'
import { resolveSystemShellReady, terminateSystemProcessTree } from '@velaros-ai/system/execution'

interface CliCommandSpec {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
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

/** 解析安装向导命令在目标平台上的真实 Shell 调用方式。 */
async function resolveCliShellCommandSpec(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<CliCommandSpec> {
  const shell = await resolveSystemShellReady({ env, platform })
  return {
    ...new SystemPlatformCompatibility({ env, platform }).getShellCommandSpec(command, shell),
    env: shell.env,
  }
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
    fallbackPid: optionalWhen(killPid !== pid, pid),
    signal,
  }
}

/** 终止 CLI 及其派生进程；进程已退出属于正常竞态。 */
async function terminateCliProcessTree(
  pid: LooseOptional<number>,
  signal: NodeJS.Signals = 'SIGTERM'
): Promise<boolean> {
  return terminateSystemProcessTree(pid ?? 0, signal)
}

export {
  buildCliProcessTreeTerminationPlan,
  resolveCliShellCommandSpec,
  shouldDetachCliProcess,
  terminateCliProcessTree,
}
