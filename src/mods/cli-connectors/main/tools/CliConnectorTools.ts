import {
  type CliCommandResult,
  type CliRunner,
  formatCliError,
  probeCliConnector,
} from '@main/ports/cli'
import { renderParameterDescription as parameterDescription } from '@main/tools/ToolDescription'
import { defineVelaTool, type VelaTool } from '@main/tools/ToolTypes'
import { z } from 'zod'

import type { CliConnectorDefinition } from '../contracts'
import { CliConnectorClient } from '../runtime/Registry'

interface CliToolInput {
  args: string[]
  cwd?: string
  timeout_ms?: number
  input?: string
}

function successPayload(result: CliCommandResult): Record<string, unknown> {
  return {
    success: result.exitCode === 0 && !result.timedOut && !result.aborted,
    connector_id: result.connectorId,
    executable: result.executable,
    args: result.args,
    cwd: result.cwd,
    exit_code: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    duration_ms: result.durationMs,
    timed_out: result.timedOut,
    aborted: result.aborted,
  }
}

function installRequiredPayload(
  definition: CliConnectorDefinition,
  error?: string
): Record<string, unknown> {
  return {
    success: false,
    connector_id: definition.id,
    executable: definition.executable,
    action_required: 'install',
    setup: definition.setup?.install ?? {
      title: `安装 ${definition.name}`,
      description: `${definition.executable} 不在 PATH。请安装该 CLI 或更正可执行文件路径后重试原始请求。`,
    },
    error,
  }
}

function authRequiredPayload(
  definition: CliConnectorDefinition,
  authOutput?: string,
  error?: string
): Record<string, unknown> {
  return {
    success: false,
    connector_id: definition.id,
    executable: definition.executable,
    action_required: 'auth',
    setup: definition.setup?.auth ?? {
      title: `鉴权 ${definition.name}`,
      description: `${definition.executable} 已安装但未鉴权。请完成登录流程后重试原始请求。`,
    },
    auth_output: authOutput,
    error,
  }
}

/**
 * 把一个 CLI 连接器定义包装成主进程 VelaTool。
 *
 * 执行前先探针：未安装/未鉴权时直接返回结构化引导（action_required），让 agent 自愈补齐；
 * 就绪后以 argv 直传执行，输出统一为 JSON 字符串。
 */
export function createCliConnectorTool(
  definition: CliConnectorDefinition,
  runner: CliRunner
): VelaTool<CliToolInput> {
  const client = new CliConnectorClient(definition, runner)

  return defineVelaTool<CliToolInput>({
    name: definition.toolName,
    role: 'execute',
    category: 'system-execution',
    summary: definition.description ?? `通过 argv 调用 ${definition.name}。`,
    suitable: [`需要用 ${definition.name}（${definition.executable}）完成对应第三方能力。`],
    forbidden: ['不要把可执行文件名放进 args；不要用 shell 拼接，参数以数组逐项传入。'],
    protocol: [
      '返回 action_required=install/auth 时按 setup 引导协助用户补齐后重试，不要以「请手动安装」收尾。',
    ],
    usage: ['args 传参数数组；按需传 cwd、timeout_ms、input（stdin）。'],
    examples: [{ args: ['--help'] }],
    notes: [`凭据走用户 shell 或 ${definition.executable} 自身配置，不要写进命令参数。`],
    schema: z.object({
      args: z
        .array(z.string())
        .describe(
          parameterDescription({
            description: `传给 ${definition.executable} 的参数数组（不含可执行文件名）。`,
            usage: ['例如 GitHub CLI：["pr", "list", "--json", "number,title"]。'],
          })
        ),
      cwd: z
        .string()
        .optional()
        .describe(parameterDescription({ description: '命令工作目录。' })),
      timeout_ms: z
        .number()
        .int()
        .positive()
        .max(600000)
        .optional()
        .describe(parameterDescription({ description: '超时（毫秒），默认 60s。' })),
      input: z
        .string()
        .optional()
        .describe(parameterDescription({ description: '传给进程 stdin 的文本。' })),
    }),
    permissions: ['process:exec', 'network'],
    isConcurrencySafe: () => false,
    execute: async (input, ctx) => {
      const signal = ctx.abortSignal

      if (definition.probe) {
        const probe = await probeCliConnector(definition, runner)
        if (probe.status === 'missing') return JSON.stringify(installRequiredPayload(definition, probe.error))
        if (probe.status === 'unauthenticated') return JSON.stringify(authRequiredPayload(definition, probe.authOutput, probe.error))
        if (probe.status === 'error') return JSON.stringify({
            success: false,
            connector_id: definition.id,
            executable: definition.executable,
            error: probe.error,
            version_output: probe.versionOutput,
          })
      }

      try {
        const result = await client.run(input.args, {
          cwd: input.cwd,
          timeoutMs: input.timeout_ms,
          input: input.input,
          signal,
        })
        return JSON.stringify(successPayload(result))
      } catch (error) {
        return JSON.stringify({
          success: false,
          connector_id: definition.id,
          executable: definition.executable,
          error: formatCliError(error),
        })
      }
    },
  })
}

/** 生成全部内建 CLI 连接器工具，键为 toolName。 */
export function buildCliConnectorTools(
  definitions: readonly CliConnectorDefinition[],
  runner: CliRunner
): Record<string, VelaTool<CliToolInput>> {
  return Object.fromEntries(
    definitions.map((definition) => [
      definition.toolName,
      createCliConnectorTool(definition, runner),
    ])
  )
}
