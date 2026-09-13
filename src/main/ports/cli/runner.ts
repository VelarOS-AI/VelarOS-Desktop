import { spawn } from 'node:child_process'

import { shellEnvService } from '@main/storage/core/ShellEnv'
import { isPresent, optionalWhen } from '@velaros-ai/core'
import {
  buildSystemNativeCommandSpec,
  buildSystemOwnedProcessSpec,
  createSystemOutputDecoder as createCommandOutputDecoder,
  manageSystemProcess,
  resolveSystemShellReady,
} from '@velaros-ai/system/execution'

import { shouldDetachCliProcess, terminateCliProcessTree } from './CliProcessLifecycle'
import { CliExecutionError, formatCliError } from './errors'
import type { CliCommandRequest, CliCommandResult, CliRunner } from './types'

/** 单个 CLI 命令的默认硬超时。 */
const DEFAULT_CLI_TIMEOUT_MS = 60_000
const MAX_CLI_OUTPUT_CHARS = 50_000

/**
 * 合并 spawn 环境变量。
 *
 * 基座用登录 shell 抓到的真实环境（含用户 PATH），再叠加调用方声明的 env。
 * value 显式缺省时删除该键。
 */
export async function getCliSpawnEnv(
  extra?: Record<string, string | undefined>
): Promise<NodeJS.ProcessEnv> {
  // ShellEnv 返回缓存快照；调用方叠加/删除键时必须改副本，不能污染后续 CLI 的进程环境。
  const merged: NodeJS.ProcessEnv = { ...(await shellEnvService.getShellEnv()) }
  if (!extra) return merged

  for (const [key, value] of Object.entries(extra)) {
    if (isPresent(value)) merged[key] = value
    else delete merged[key]
  }
  return merged
}

/**
 * 外部 Agent 引擎共用的 argv CLI 执行端口。
 *
 * 刻意不经过 shell 字符串拼接：参数以数组直传，避免命令注入。
 * 环境来自登录 shell（复用 ShellEnv 缓存），因此 Electron 缺失 PATH 时也能找到 CLI。
 */
export const runCliCommand: CliRunner = async (
  request: CliCommandRequest
): Promise<CliCommandResult> => {
  const args = [...(request.args ?? [])]
  const timeoutMs =
    request.timeoutMs && request.timeoutMs > 0 ? request.timeoutMs : DEFAULT_CLI_TIMEOUT_MS
  const startedAt = Date.now()

  if (request.signal?.aborted) {
    throw new CliExecutionError('CLI 命令在启动前已被取消。', {
      targetId: request.targetId,
      executable: request.executable,
      args,
      cwd: request.cwd,
      aborted: true,
    })
  }

  const env = await getCliSpawnEnv(request.env)
  request.signal?.throwIfAborted()
  const shell = await resolveSystemShellReady({ env })
  request.signal?.throwIfAborted()
  const nativeSpec = buildSystemNativeCommandSpec({ file: request.executable, args }, shell)
  const ownedSpec = buildSystemOwnedProcessSpec(nativeSpec, { env: nativeSpec.env })
  const child = spawn(ownedSpec.spec.file, ownedSpec.spec.args, {
    cwd: request.cwd,
    detached: shouldDetachCliProcess(),
    env: nativeSpec.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments:
      ownedSpec.ownership.backend === 'process-tree' && nativeSpec.windowsVerbatimArguments,
  })
  const owned = manageSystemProcess(child, {
    timeoutMs,
    abortSignal: request.signal,
    terminate: (signal) => terminateCliProcessTree(child.pid, signal),
  })
  const decoders = { stdout: createCommandOutputDecoder(), stderr: createCommandOutputDecoder() }
  const output = { stdout: '', stderr: '' }
  let truncated = false
  let totalBytes = 0
  const append = (stream: 'stdout' | 'stderr', text: string): void => {
    totalBytes += Buffer.byteLength(text)
    const combined = output[stream] + text
    if (combined.length > MAX_CLI_OUTPUT_CHARS) truncated = true
    output[stream] = combined.slice(-MAX_CLI_OUTPUT_CHARS)
    if (/^[\uDC00-\uDFFF]/u.test(output[stream])) output[stream] = output[stream].slice(1)
  }
  for (const stream of ['stdout', 'stderr'] as const)
    child[stream].on('data', (chunk: Buffer) => append(stream, decoders[stream].write(chunk)))
  child.stdin.on('error', () => {
    /* 子进程可能在读完输入之前关闭标准输入。 */
  })
  child.stdin.end(request.input)
  const result = await owned.completion
  for (const stream of ['stdout', 'stderr'] as const) append(stream, decoders[stream].end())
  if (result.spawnError)
    throw new CliExecutionError(`启动 CLI 命令失败：${formatCliError(result.spawnError)}`, {
      targetId: request.targetId,
      executable: request.executable,
      args,
      cwd: request.cwd,
      stdout: output.stdout,
      stderr: output.stderr,
      cause: result.spawnError,
    })
  const storedBytes = Buffer.byteLength(output.stdout) + Buffer.byteLength(output.stderr)
  return {
    ...result,
    targetId: request.targetId,
    executable: request.executable,
    args,
    cwd: request.cwd,
    stdout: output.stdout,
    stderr: output.stderr,
    durationMs: Date.now() - startedAt,
    truncated,
    ownership: ownedSpec.ownership,
    capture: {
      status: result.cleanupIncomplete ? 'failed' : truncated ? 'truncated' : 'complete',
      error: optionalWhen(
        result.cleanupIncomplete,
        'Process cleanup or output drain could not be confirmed before the deadline.'
      ),
      encoding: 'utf-8',
      totalBytes,
      storedBytes,
      omittedBytes: Math.max(0, totalBytes - storedBytes),
      decodeErrors: decoders.stdout.decodeErrors + decoders.stderr.decodeErrors,
    },
  }
}
