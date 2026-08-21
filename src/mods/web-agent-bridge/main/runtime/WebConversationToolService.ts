import {
  type ToolContractExecutionBinding,
  type ToolContractExecutionContext,
  ToolContractExecutionFacade,
  type ToolContractExecutionRegistry,
} from '@velaros-ai/agent/node'
import {
  type HostProjection,
  type LeaseDenialReason,
  type LeaseDeniedResponse,
  ToolCatalogDiscoveryToolName,
  type ToolCatalogEntry,
  ToolCatalogSnapshotSchema,
} from '@velaros-ai/agent/protocol'
import { compactStructuredToolDescription } from '@velaros-ai/agent/tool-contract'
import { isArray, isPlainObject, isString, isTrue, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import {
  type WebConversationBinding,
  WebConversationProtocolVersion,
  type WebWireToolCallEnvelope,
  type WebWireToolCatalogSnapshot,
  type WebWireToolResultEnvelope,
} from '@velaros/ipc'

import type { WebConversationSessionPort } from './WebConversationSessionPort'

const WebAgentHostId = 'web-agent'

/**
 * 网页会话不复用本地 Agent loop 或后台 job；独立子会话只经 agent:dispatch 进入。
 *
 * 宿主目录相关的隐藏项（如本机 web 类别工具）由 `WebConversationSessionPort.hostHiddenToolNames`
 * 追加——那份名单随宿主目录长，包内抄一份必然漂移。
 */
const WebConversationHiddenToolNames = [
  'agent:run_workflow',
  'job:read_output',
  'job:wait',
  'job:cancel',
] as const

const WebDispatchAgentInputNames = new Set([
  'agent_name',
  'subagent_type',
  'tool_scope',
  'tool_categories',
  'prompt',
  'description',
  'readonly',
  'route_category',
  'attachments',
])

interface WebConversationToolRuntime<TContext extends ToolContractExecutionContext> {
  configFingerprint: string
  workspaceSpace: WebConversationBinding['workspaceSpace']
  abortController: AbortController
  binding: ToolContractExecutionBinding<TContext>
}

interface WebConversationToolServiceOptions<TContext extends ToolContractExecutionContext> {
  /** 宿主端口：造会话绑定 + 算配置指纹。原先这里是 12 个 Desktop 运行时成员。 */
  sessionPort: WebConversationSessionPort<TContext>
  /**
   * 结构化工具注册表。
   *
   * 用 Platform 的结构接口而不是 Desktop 的 `ToolRegistry` 类：这是本服务里最后一处宿主类型，
   * 收掉之后领域层对 Desktop 的类型依赖归零——把桥抽进包时不必再改一行。
   */
  toolRegistry: ToolContractExecutionRegistry<TContext> & { readonly names: string[] }
}

interface ExecuteWebConversationToolOptions {
  sessionId: string
  workspaceSpace: WebConversationBinding['workspaceSpace']
  readOnly?: boolean
  call: WebWireToolCallEnvelope
  onProgress?: (text: string) => void
}

function narrowWebDispatchAgentSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = isPlainObject(schema.properties)
    ? Object.fromEntries(
        Object.entries(schema.properties).filter(([name]) => WebDispatchAgentInputNames.has(name))
      )
    : {}
  const required = isArray(schema.required)
    ? schema.required.filter(
        (name): name is string => isString(name) && WebDispatchAgentInputNames.has(name)
      )
    : undefined
  return {
    ...schema,
    properties,
    required: toOptional(required),
    additionalProperties: false,
  }
}

function compactDescription(description: string): string {
  const compacted = compactStructuredToolDescription(description).replace(/\s+/gu, ' ').trim()
  return compacted.length > 280 ? `${compacted.slice(0, 277)}...` : compacted
}

/** 网页 host 的可编程投影：agent:dispatch 窄化到官网入参白名单，其余工具压缩描述。 */
function projectWebDescriptor(descriptor: ToolCatalogEntry): ToolCatalogEntry {
  if (descriptor.name === 'agent:dispatch')
    return {
      name: descriptor.name,
      description:
        '使用 Desktop 当前配置的本地子 Agent 完成独立复杂任务，并把结果同步返回当前官网会话。',
      inputSchema: narrowWebDispatchAgentSchema(descriptor.inputSchema),
      category: descriptor.category,
      readOnly: false,
    }
  return { ...descriptor, description: compactDescription(descriptor.description) }
}

// 对外 JSON 的字段名保持现状（`revision` / 结果信封 denied），kernel-protocol 侧已正名为
// `catalogRevision` 与分立的 LeaseDeniedResponse；两者的映射在此桥内做，待浏览器扩展同步升级后统一。
function leaseDenialMessage(reason: LeaseDenialReason, toolName: string): string {
  switch (reason) {
    case 'stale-revision':
      return '工具目录已经变化，本次调用未执行。VelarOS 将续租最新目录。'
    case 'out-of-scope':
    case 'unknown-tool':
      return `工具 ${toolName} 不在当前网页会话目录中，本次调用未执行。`
    case 'unknown-contract':
      return '工具调用使用了失效的官网 Kernel 契约，本次调用未执行。'
    case 'malformed':
      return '工具调用信封格式无效，本次调用未执行。'
  }
}

/**
 * 官网会话的本地工具门面。
 *
 * 它是 Agent 工具契约门面（{@link ToolContractExecutionFacade}）的消费者：自己只负责构建网页
 * host 的每会话 ToolContext（宿主装配）与把 kernel-protocol 形状映射回已部署浏览器扩展的 wire
 * 形状，执行本体一律走门面，不再手搓 ToolExecutor 或自算目录修订。
 */
export class WebConversationToolService<
  TContext extends ToolContractExecutionContext = ToolContractExecutionContext,
> {
  private readonly runtimes = new Map<string, WebConversationToolRuntime<TContext>>()
  private readonly facade: ToolContractExecutionFacade<TContext>

  constructor(private readonly options: WebConversationToolServiceOptions<TContext>) {
    this.facade = new ToolContractExecutionFacade(options.toolRegistry)
  }

  public resolveCatalog(
    sessionId: string,
    workspaceSpace: WebConversationBinding['workspaceSpace'],
    readOnly = false
  ): WebWireToolCatalogSnapshot {
    const runtime = this.resolveRuntime(sessionId, workspaceSpace)
    const { tools, catalogRevision } = this.facade.resolveCatalog(runtime.binding, { readOnly })
    return this.toWireCatalog(tools, catalogRevision)
  }

  public async execute(
    input: ExecuteWebConversationToolOptions
  ): Promise<WebWireToolResultEnvelope> {
    const runtime = this.resolveRuntime(input.sessionId, input.workspaceSpace)
    const outcome = await this.facade.executeTool(runtime.binding, input.call, {
      readOnly: isTrue(input.readOnly),
      onProgress: (chunk) => input.onProgress?.(chunk),
    })
    return this.toWireResult(outcome, input.call)
  }

  public dispose(): void {
    for (const runtime of this.runtimes.values()) runtime.abortController.abort()
    this.runtimes.clear()
  }

  public disposeSession(sessionId: string): void {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return
    const runtime = this.runtimes.get(normalizedSessionId)
    if (!runtime) return
    runtime.abortController.abort()
    this.runtimes.delete(normalizedSessionId)
  }

  private resolveRuntime(
    sessionId: string,
    workspaceSpace: WebConversationBinding['workspaceSpace']
  ): WebConversationToolRuntime<TContext> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) throw new AppError('VALIDATION', '网页会话缺少 sessionId。')
    const configFingerprint = this.options.sessionPort.fingerprint(workspaceSpace)
    const hiddenToolNames = [
      ...WebConversationHiddenToolNames,
      ...this.options.sessionPort.hostHiddenToolNames,
    ]
    const existing = this.runtimes.get(normalizedSessionId)
    if (existing && existing.configFingerprint === configFingerprint) return existing
    existing?.abortController.abort()

    const session = this.options.sessionPort.build({
      sessionId: normalizedSessionId,
      workspaceSpace,
      hiddenToolNames,
    })
    const hostProjection: HostProjection = {
      hostId: WebAgentHostId,
      includeCategories: null,
      excludeToolNames: hiddenToolNames,
    }
    const binding: ToolContractExecutionBinding<TContext> = {
      toolContext: session.toolContext,
      allowedToolNames: [...session.allowedToolNames],
      hostProjection,
      projectDescriptor: projectWebDescriptor,
      runInSessionScope: (run) => session.runInSessionScope(run),
    }
    const abortController = session.abortController
    const runtime = {
      configFingerprint,
      workspaceSpace,
      abortController,
      binding,
    }
    this.runtimes.set(normalizedSessionId, runtime)
    return runtime
  }

  // 对外快照仍用 `revision` 字段名（映射门面的 catalogRevision），不破坏已部署浏览器扩展。
  private toWireCatalog(
    tools: ToolCatalogEntry[],
    catalogRevision: string
  ): WebWireToolCatalogSnapshot {
    return { protocolVersion: WebConversationProtocolVersion, revision: catalogRevision, tools }
  }

  private toWireResult(
    outcome: WebWireToolResultEnvelope | LeaseDeniedResponse,
    call: WebWireToolCallEnvelope
  ): WebWireToolResultEnvelope {
    // 判别字段区分两种 denied：租约层 `'lease-denied'`（执行前，压平成对外结果信封）vs 结果信封
    // 权限 `'denied'`（执行后，直通）。取代旧的 `'reason' in outcome` 结构嗅探。
    if (outcome.status === 'lease-denied') return this.flattenLeaseDenied(outcome, call)
    if (outcome.toolName === ToolCatalogDiscoveryToolName && outcome.status === 'success')
      return { ...outcome, output: this.toWireCatalogOutput(outcome.output) }
    return outcome
  }

  // 租约层拒绝在 kernel-protocol 里是分立的 LeaseDeniedResponse；对外仍压平成结果信封的
  // denied 语义（携最新 revision + currentCatalogRevision），逐字节对齐已部署浏览器扩展。
  private flattenLeaseDenied(
    denied: LeaseDeniedResponse,
    call: WebWireToolCallEnvelope
  ): WebWireToolResultEnvelope {
    return {
      protocolVersion: WebConversationProtocolVersion,
      contractId: call.contractId,
      catalogRevision: denied.latestCatalogRevision,
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      status: 'denied',
      error: leaseDenialMessage(denied.reason, call.toolName),
      output: { currentCatalogRevision: denied.latestCatalogRevision },
    }
  }

  private toWireCatalogOutput(output: unknown): WebWireToolCatalogSnapshot {
    const snapshot = ToolCatalogSnapshotSchema.parse(output)
    return this.toWireCatalog(snapshot.tools, snapshot.catalogRevision)
  }
}
