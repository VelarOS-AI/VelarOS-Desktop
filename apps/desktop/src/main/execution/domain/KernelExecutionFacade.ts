// 域：kernel 执行层门面（宪章 §3 执行层——给"只借手脚"的 host 的无状态工具执行栈）。
//
// 这是**全内核唯一的工具执行路径**：把 web 桥历史上手搓的「目录解析 + 单调用执行 +
// catalogRevision 计算」收口成一处，形状全部走 @velaros-ai/kernel-protocol 的类型与常量。
// 门面复用既有 ToolRegistry / ToolExecutionPolicy / ToolExecutor，不重写它们；host 只需
// 组装好一份 {@link KernelExecutionBinding}（ToolContext + 允许工具名 + 投影 + 会话作用域）。
import { createHash } from 'node:crypto'

import {
  ToolExecutionPolicy,
  ToolExecutor,
  type ToolExecutorEvents,
  type ToolResult,
} from '@velaros-ai/agent-runtime'
import { isArray, isEmpty, isPlainObject, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ToolDescriptor as RegistryToolDescriptor } from '@velaros-ai/core/types'
import {
  type DescribeToolSchemaResponse,
  type HostProjection,
  KernelProtocolVersion,
  type LeaseDenialReason,
  type LeaseDeniedResponse,
  ToolCatalogDiscoveryToolName,
  type ToolCatalogSnapshot,
  type ToolDescriptor,
  ToolSchemaDiscoveryToolName,
  type VelarToolCallEnvelope,
  type VelarToolResultEnvelope,
} from '@velaros-ai/kernel-protocol'

import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ToolContext } from '../../tools/ToolTypes'

/**
 * host 组装的每会话执行绑定。
 *
 * 门面对会话状态零所有权：ToolContext 的构建与生命周期由 host 持有（Ring 3 装配选择），
 * 门面只在这份绑定之上跑通用执行机制。
 */
export interface KernelExecutionBinding {
  /** 该执行会话的工具上下文（host 已按自身策略构建）。 */
  toolContext: ToolContext
  /** host 允许暴露给这条会话的工具名单（`ToolRegistry.listAvailable` 的 allowList）。 */
  allowedToolNames: string[]
  /** per-host 目录投影：声明式窄化（剔除工具族 / 限定分类），宪章 §6。 */
  hostProjection: HostProjection
  /** 可编程投影：逐个改写描述符（窄化 schema / 改写描述），宪章 §6「可编程投影层」。 */
  projectDescriptor: (descriptor: ToolDescriptor) => ToolDescriptor
  /** 把一次工具执行包进会话作用域（host 注入的 AsyncLocalStorage 绑定）。 */
  runInSessionScope: <T>(run: () => Promise<T>) => Promise<T>
}

/** 目录发现工具的常驻描述符：两条自恢复工具随每份目录一起下发（宪章 §3）。 */
const CatalogDiscoveryDescriptors: readonly ToolDescriptor[] = [
  {
    name: ToolCatalogDiscoveryToolName,
    description: '重新读取当前 VelarOS 工具目录及其目录版本。',
    category: 'general',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: ToolSchemaDiscoveryToolName,
    description: '按工具名读取当前版本的真实参数结构；调用不熟悉的工具前先使用它。',
    category: 'general',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          minItems: 1,
          maxItems: 12,
        },
      },
      required: ['names'],
      additionalProperties: false,
    },
  },
]

function normalizeSchema(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {}
}

function readRequestedToolNames(input: Record<string, unknown>): string[] {
  if (!isArray(input.names)) return []
  return [
    ...new Set(
      input.names
        .filter((value): value is string => isString(value))
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ].slice(0, 12)
}

/**
 * kernel 执行层门面。
 *
 * 动词（宪章 §3）：`resolveCatalog(hostProjection) → {tools, catalogRevision}` /
 * `describeToolSchema(name)` / `executeTool(envelope) → 结果信封`。目录发现工具
 * （velaros_tool_catalog / velaros_tool_schema）由 `executeTool` 在租约校验之后处理，
 * 保持「revision 先校验、再派发」的次序。
 */
export class KernelExecutionFacade {
  constructor(private readonly toolRegistry: ToolRegistry) {}

  /** 解析投影后的可见工具目录 + 目录修订号（sha256 前缀，实测校准算法不动）。 */
  public resolveCatalog(
    binding: KernelExecutionBinding,
    options: { readOnly: boolean }
  ): { tools: ToolDescriptor[]; catalogRevision: string } {
    const tools = this.listCatalogDescriptors(binding, options.readOnly)
    const catalogRevision = createHash('sha256')
      .update(JSON.stringify(tools))
      .digest('base64url')
      .slice(0, 20)
    return { tools, catalogRevision }
  }

  /** 读取单个工具在当前目录中的精确描述符 + 目录修订号；不在目录内返回 null。 */
  public describeToolSchema(
    binding: KernelExecutionBinding,
    name: string,
    options: { readOnly: boolean }
  ): Nullable<DescribeToolSchemaResponse> {
    const { tools, catalogRevision } = this.resolveCatalog(binding, options)
    const tool = tools.find((descriptor) => descriptor.name === name)
    return tool ? { tool, catalogRevision } : null
  }

  /**
   * 执行一次工具调用信封。
   *
   * 次序即安全语义：先做**租约层** revision 校验（失配 → {@link LeaseDeniedResponse}），
   * 再处理目录发现工具，随后目录成员校验（越界 → LeaseDeniedResponse），最后经 ToolExecutor
   * 派发并映射成结果信封（权限拒绝 → `status:'denied'`）。两种 denied 是不同 wire 类型：
   * 租约层拒绝在派发前、携最新 revision 触发续租；结果信封 denied 是派发后的权限语义。
   */
  public async executeTool(
    binding: KernelExecutionBinding,
    envelope: VelarToolCallEnvelope,
    options: { readOnly: boolean; onProgress: (chunk: string) => void }
  ): Promise<VelarToolResultEnvelope | LeaseDeniedResponse> {
    const { tools, catalogRevision } = this.resolveCatalog(binding, options)

    if (envelope.catalogRevision !== catalogRevision)
      return this.leaseDenied('stale-revision', envelope.contractId, catalogRevision)

    if (envelope.toolName === ToolCatalogDiscoveryToolName)
      return this.successEnvelope(envelope, catalogRevision, this.catalogSnapshot(tools, catalogRevision))
    if (envelope.toolName === ToolSchemaDiscoveryToolName)
      return this.describeSchemasResult(envelope, tools, catalogRevision)

    const descriptor = tools.find((tool) => tool.name === envelope.toolName)
    if (!descriptor) return this.leaseDenied('out-of-scope', envelope.contractId, catalogRevision)

    return this.dispatchTool(binding, envelope, tools, catalogRevision, options.onProgress)
  }

  private listCatalogDescriptors(
    binding: KernelExecutionBinding,
    readOnly: boolean
  ): ToolDescriptor[] {
    const excluded = new Set(binding.hostProjection.excludeToolNames ?? [])
    const includeCategories = binding.hostProjection.includeCategories
    const tools = this.toolRegistry
      .listAvailable(binding.toolContext, binding.allowedToolNames)
      .filter((tool) => !excluded.has(tool.name))
      .filter((tool) => includeCategories === null || includeCategories.includes(tool.categoryId))
      .filter((tool) => !readOnly || tool.role === 'inspect')
      .map((tool) => binding.projectDescriptor(this.buildRawDescriptor(binding.toolContext, tool)))
      .sort((left, right) => left.name.localeCompare(right.name))
    return [...CatalogDiscoveryDescriptors, ...tools]
  }

  private buildRawDescriptor(
    context: ToolContext,
    tool: RegistryToolDescriptor
  ): ToolDescriptor {
    const schema = this.toolRegistry.describeToolInputSchema(context, tool.name)
    return {
      name: tool.name,
      description: schema?.description ?? tool.description,
      inputSchema: normalizeSchema(schema?.schema),
      category: tool.categoryId,
      readOnly: tool.role === 'inspect',
    }
  }

  private describeSchemasResult(
    envelope: VelarToolCallEnvelope,
    tools: ToolDescriptor[],
    catalogRevision: string
  ): VelarToolResultEnvelope {
    const names = readRequestedToolNames(envelope.input)
    if (isEmpty(names))
      return this.errorEnvelope(envelope, catalogRevision, 'names 必须包含 1 到 12 个工具名。')
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    return this.successEnvelope(envelope, catalogRevision, {
      catalogRevision,
      tools: names.flatMap((name) => {
        const descriptor = byName.get(name)
        return descriptor ? [descriptor] : []
      }),
      missing: names.filter((name) => !byName.has(name)),
    })
  }

  private async dispatchTool(
    binding: KernelExecutionBinding,
    envelope: VelarToolCallEnvelope,
    tools: ToolDescriptor[],
    catalogRevision: string,
    onProgress: (chunk: string) => void
  ): Promise<VelarToolResultEnvelope> {
    this.applyVisibleTools(binding.toolContext, tools)
    try {
      return await binding.runInSessionScope(async () => {
        const executionPolicy = new ToolExecutionPolicy(this.toolRegistry)
        const events: ToolExecutorEvents = {
          emitRuntime: () => undefined,
          emitNotice: () => undefined,
          emitToolStart: () => undefined,
          emitToolProgress: (payload) => onProgress(payload.chunk),
          emitToolMetadata: () => undefined,
          emitToolDone: () => undefined,
        }
        const executor = new ToolExecutor(binding.toolContext, events, executionPolicy)
        executor.enqueue(
          envelope.toolCallId,
          envelope.toolName,
          envelope.input,
          executionPolicy.resolveConcurrencySafe(envelope.toolName, envelope.input)
        )
        const [result] = await executor.collectAll()
        if (!result)
          throw new AppError('INVARIANT', `工具 ${envelope.toolName} 没有返回执行结果。`)
        return this.toResultEnvelope(envelope, catalogRevision, result)
      })
    } catch (error) {
      const appError = AppError.from(error)
      return {
        ...this.baseEnvelope(envelope, catalogRevision),
        status: appError.code === 'PERMISSION' ? 'denied' : 'error',
        error: appError.message,
      }
    }
  }

  private applyVisibleTools(context: ToolContext, tools: ToolDescriptor[]): void {
    context.setCurrentVisibleToolNames(
      tools
        .map((tool) => tool.name)
        .filter(
          (name) => name !== ToolCatalogDiscoveryToolName && name !== ToolSchemaDiscoveryToolName
        )
    )
    context.setCurrentVisibleToolRegistrationSignatures?.(
      Object.fromEntries(
        tools.flatMap((tool) => {
          const signature = this.toolRegistry.getRegistrationSignature(tool.name)
          return signature ? [[tool.name, signature]] : []
        })
      )
    )
  }

  private toResultEnvelope(
    envelope: VelarToolCallEnvelope,
    catalogRevision: string,
    result: ToolResult
  ): VelarToolResultEnvelope {
    const base = this.baseEnvelope(envelope, catalogRevision)
    if (result.error)
      return {
        ...base,
        status: result.error.toLowerCase().includes('permission') ? 'denied' : 'error',
        error: result.error,
        output: result.modelResult ?? result.result,
      }
    return { ...base, status: 'success', output: result.modelResult ?? result.result }
  }

  private catalogSnapshot(tools: ToolDescriptor[], catalogRevision: string): ToolCatalogSnapshot {
    return { protocolVersion: KernelProtocolVersion, catalogRevision, tools }
  }

  private baseEnvelope(
    envelope: VelarToolCallEnvelope,
    catalogRevision: string
  ): Pick<
    VelarToolResultEnvelope,
    'protocolVersion' | 'contractId' | 'catalogRevision' | 'toolCallId' | 'toolName'
  > {
    return {
      protocolVersion: KernelProtocolVersion,
      contractId: envelope.contractId,
      catalogRevision,
      toolCallId: envelope.toolCallId,
      toolName: envelope.toolName,
    }
  }

  private successEnvelope(
    envelope: VelarToolCallEnvelope,
    catalogRevision: string,
    output: unknown
  ): VelarToolResultEnvelope {
    return { ...this.baseEnvelope(envelope, catalogRevision), status: 'success', output }
  }

  private errorEnvelope(
    envelope: VelarToolCallEnvelope,
    catalogRevision: string,
    error: string
  ): VelarToolResultEnvelope {
    return { ...this.baseEnvelope(envelope, catalogRevision), status: 'error', error }
  }

  private leaseDenied(
    reason: LeaseDenialReason,
    contractId: string,
    latestCatalogRevision: string
  ): LeaseDeniedResponse {
    return {
      protocolVersion: KernelProtocolVersion,
      status: 'lease-denied',
      reason,
      contractId,
      latestCatalogRevision,
    }
  }
}
