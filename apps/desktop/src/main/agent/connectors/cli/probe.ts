import { formatCliError } from './errors'
import type { CliCommandResult, CliConnectorDefinition, CliProbeResult, CliRunner } from './types'

function combineOutput(result: CliCommandResult): string {
  return result.stdout || result.stderr ? `${result.stdout}${result.stderr}` : ''
}

async function runProbeCommand(
  definition: CliConnectorDefinition,
  runner: CliRunner,
  args: readonly string[],
  timeoutMs?: number
): Promise<{ launched: boolean; ok: boolean; output?: string; error?: string }> {
  try {
    const result = await runner({
      connectorId: definition.id,
      executable: definition.executable,
      args,
      cwd: definition.defaultCwd,
      env: definition.defaultEnv,
      timeoutMs,
    })
    const output = combineOutput(result)
    return {
      launched: true,
      ok: result.exitCode === 0 && !result.timedOut && !result.aborted,
      output,
      error: result.exitCode === 0 ? undefined : output || `exit code ${result.exitCode}`,
    }
  } catch (error) {
    // launched=false 表示可执行文件根本没起来（不在 PATH），据此区分「未安装」与「已装但报错」。
    return { launched: false, ok: false, error: formatCliError(error) }
  }
}

/**
 * 探测一个 CLI 连接器：先查安装（version），再查鉴权（auth）。
 *
 * 状态语义：
 * - missing：可执行文件不在 PATH。
 * - error：装了但 version 命令报错。
 * - available：装了、无鉴权检查。
 * - unauthenticated：装了但 auth 命令失败。
 * - ready：装了且已鉴权。
 */
export async function probeCliConnector(
  definition: CliConnectorDefinition,
  runner: CliRunner
): Promise<CliProbeResult> {
  const versionArgs = definition.probe?.versionArgs ?? ['--version']
  const authArgs = definition.probe?.authArgs
  const timeoutMs = definition.probe?.timeoutMs

  const versionResult = await runProbeCommand(definition, runner, versionArgs, timeoutMs)
  if (!versionResult.launched) return {
      connectorId: definition.id,
      executable: definition.executable,
      available: false,
      authStatus: 'unknown',
      status: 'missing',
      error: versionResult.error,
    }
  if (!versionResult.ok) return {
      connectorId: definition.id,
      executable: definition.executable,
      available: false,
      authStatus: 'unknown',
      status: 'error',
      versionOutput: versionResult.output,
      error: versionResult.error,
    }

  if (!authArgs) return {
      connectorId: definition.id,
      executable: definition.executable,
      available: true,
      authStatus: 'unknown',
      status: 'available',
      versionOutput: versionResult.output,
    }

  const authResult = await runProbeCommand(definition, runner, authArgs, timeoutMs)
  return {
    connectorId: definition.id,
    executable: definition.executable,
    available: true,
    authStatus: authResult.ok ? 'authenticated' : 'unauthenticated',
    status: authResult.ok ? 'ready' : 'unauthenticated',
    versionOutput: versionResult.output,
    authOutput: authResult.output,
    error: authResult.ok ? undefined : authResult.error,
  }
}
