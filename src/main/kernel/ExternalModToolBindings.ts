import { resolveExternalModCommandEntry } from '@main/storage/kernel/ExternalModCommandEntry'
import type { AgentModBindings, VelaTool } from '@velaros-ai/agent'
import { convertMcpInputSchema } from '@velaros-ai/agent/mcp'
import type {
  AgentModToolCategoryContribution,
  AgentModToolContribution,
  ToolCategoryDefinition,
  ToolCategoryId,
} from '@velaros-ai/agent/protocol'
import { parseAgentModManifest } from '@velaros-ai/agent/protocol'
import { schemaToInputSchema } from '@velaros-ai/agent/tool-contract'
import { isEmpty, isPlainObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { parseVelarosModEnvelope } from '@velaros-ai/kernel/contracts/protocol'
import { z } from 'zod'

import {
  assertExternalModCommandPermissions,
  type ExternalModCommandPermissionPort,
  ExternalModCommandProtocolVersion,
  parseExternalModCommandJsonOutput,
  requestExternalModCommandPermissions,
  type ResolvedExternalModCommand,
  runExternalModCommand,
} from './ExternalModCommandRuntime'

const MandatoryExternalToolPermissions = ['agent:tools', 'process:exec'] as const

interface LoadExternalModToolBindingsInput {
  readonly packDirectory: string
  readonly envelope: unknown
  readonly permissions: ExternalModCommandPermissionPort
}

interface ResolvedExternalTool extends ResolvedExternalModCommand {
  readonly toolName: string
  readonly toolPermissions: readonly string[]
}

function uniquePermissions(...groups: ReadonlyArray<readonly string[]>): string[] {
  return [...new Set(groups.flat())]
}

function compileExternalToolInputSchema(
  modId: string,
  declaration: AgentModToolContribution
): VelaTool<Record<string, unknown>>['schema'] {
  const inputSchema = declaration.inputSchema
  if (!inputSchema) {
    throw new AppError(
      'VALIDATION',
      `外部 Mod「${modId}」的工具「${declaration.name}」必须声明 inputSchema。`
    )
  }
  if (inputSchema.type !== 'object') {
    throw new AppError(
      'VALIDATION',
      `外部 Mod「${modId}」的工具「${declaration.name}」inputSchema 根类型必须是 object。`
    )
  }

  try {
    const validationSchema = z.fromJSONSchema(inputSchema as never)
    z.toJSONSchema(validationSchema, { io: 'input' })
    // 注册面必须使用 Agent 包自己构造的 Zod 实例，不能把宿主的另一份 Zod 对象跨包传入。
    const schema = convertMcpInputSchema(inputSchema)
    // 回转一次，确保模型面与 ToolExecutor 实际能表达同一份输入契约；失败不降级成 loose object。
    schemaToInputSchema(schema)
    return schema
  } catch (error) {
    throw new AppError(
      'VALIDATION',
      `外部 Mod「${modId}」的工具「${declaration.name}」inputSchema 不能编译为工具输入契约。`,
      error
    )
  }
}

function buildExternalToolDescription(
  modId: string,
  declaration: AgentModToolContribution
): string {
  const summary = declaration.summary?.trim()
  return summary && !isEmpty(summary)
    ? summary
    : `外部 Mod「${modId}」提供的工具「${declaration.name}」。`
}

function createExternalToolBinding(
  tool: ResolvedExternalTool,
  declaration: AgentModToolContribution,
  schema: VelaTool<Record<string, unknown>>['schema'],
  permissions: ExternalModCommandPermissionPort
): VelaTool<Record<string, unknown>> {
  return {
    name: declaration.name,
    category: declaration.categoryId as ToolCategoryId,
    role: declaration.readOnly ? 'inspect' : 'execute',
    description: buildExternalToolDescription(tool.modId, declaration),
    schema,
    // 这是工具行为的完整上界，继续交给 ToolExecutor / Approval 做统一风险判定。
    // agent:tools 与 process:exec 是宿主启动 command runner 的附加权限，由下方 broker 另行把门。
    permissions: [...tool.toolPermissions],
    isConcurrencySafe: () => false,
    execute: async (input, context) => {
      await requestExternalModCommandPermissions(tool, permissions)
      const result = await runExternalModCommand(
        tool,
        {
          protocolVersion: ExternalModCommandProtocolVersion,
          input,
          context: {
            modId: tool.modId,
            toolName: tool.toolName,
          },
          source: { trust: tool.trust },
        },
        context.abortSignal
      )
      return parseExternalModCommandJsonOutput(result.stdout, {
        kind: 'tool',
        allowEmpty: false,
      })
    },
  }
}

function createExternalToolCategoryBindings(
  modId: string,
  declarations: readonly AgentModToolCategoryContribution[]
): Record<string, ToolCategoryDefinition> {
  return Object.fromEntries(
    declarations.map((declaration) => [
      declaration.id,
      {
        id: declaration.id,
        label: declaration.label,
        description: declaration.description ?? '',
        toolOs: {
          domain: `mod:${modId}`,
          defaultState: 'loadable',
        },
      } satisfies ToolCategoryDefinition,
    ])
  )
}

/**
 * 把外部 `.velarmod` 的 command tool 适配成标准 VelaTool binding。
 *
 * 本层不 import 包内代码；只把包内相对 entry 交给共用 command runner。返回后与编译期
 * Mod 一样进入 AgentModLoader -> ModToolProvider -> ToolRegistry -> ToolExecutor。
 */
async function loadExternalModToolBindings(
  input: LoadExternalModToolBindingsInput
): Promise<AgentModBindings> {
  const envelope = parseVelarosModEnvelope(input.envelope, { origin: input.packDirectory })
  if (!envelope.ok || !envelope.envelope.agent) return {}
  const parsed = parseAgentModManifest(envelope.envelope.agent, { origin: input.packDirectory })
  if (!parsed.ok) return {}

  const toolCategories = createExternalToolCategoryBindings(
    parsed.manifest.id,
    parsed.manifest.contributes.toolCategories ?? []
  )
  const bindings: Record<string, VelaTool<Record<string, unknown>>> = {}
  for (const declaration of parsed.manifest.contributes.tools ?? []) {
    if (!declaration.handler) continue
    if (!declaration.categoryId) {
      throw new AppError(
        'VALIDATION',
        `外部 Mod「${parsed.manifest.id}」的工具「${declaration.name}」必须声明 categoryId。`
      )
    }
    if (!isPlainObject(declaration.inputSchema)) {
      throw new AppError(
        'VALIDATION',
        `外部 Mod「${parsed.manifest.id}」的工具「${declaration.name}」必须声明标准 JSON inputSchema。`
      )
    }

    const resolved = await resolveExternalModCommandEntry(
      input.packDirectory,
      declaration.handler.entry
    )
    const toolPermissions = uniquePermissions(
      declaration.permissions ?? [],
      declaration.handler.permissions ?? []
    )
    const requiredPermissions = uniquePermissions(MandatoryExternalToolPermissions, toolPermissions)
    const tool: ResolvedExternalTool = {
      modId: parsed.manifest.id,
      contributionId: declaration.name,
      kind: 'tool',
      toolName: declaration.name,
      entryPath: resolved.entryPath,
      packDirectory: resolved.packDirectory,
      trust: parsed.manifest.trust,
      declaredPermissions: new Set(envelope.envelope.module.permissions),
      requiredPermissions,
      toolPermissions,
      reason: `外部 Mod 工具「${declaration.name}」请求执行 command handler。`,
      details: { toolName: declaration.name },
    }
    assertExternalModCommandPermissions(tool)
    const schema = compileExternalToolInputSchema(parsed.manifest.id, declaration)
    bindings[declaration.name] = createExternalToolBinding(
      tool,
      declaration,
      schema,
      input.permissions
    )
  }

  return { tools: bindings, toolCategories }
}

export { loadExternalModToolBindings }
