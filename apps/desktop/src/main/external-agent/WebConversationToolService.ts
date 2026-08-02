import { type PrimaryAgentProfile } from '@velaros-ai/agent'
import {
  type HostProjection,
  type LeaseDenialReason,
  type LeaseDeniedResponse,
  ToolCatalogDiscoveryToolName,
  ToolCatalogSnapshotSchema,
  type ToolDescriptor,
} from '@velaros-ai/agent/protocol'
import type { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { isArray, isPlainObject, isString, isTrue, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'
import type { KnowledgeDomain } from '@velaros-ai/memory/knowledge'

import {
  type WebConversationBinding,
  WebConversationProtocolVersion,
  type WebWireToolCallEnvelope,
  type WebWireToolCatalogSnapshot,
  type WebWireToolResultEnvelope,
} from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { getDefaultToolCategoriesForSpace } from '@shared/capabilities/DesktopToolSpacePolicy'

import { AgentPermissionPolicy } from '../agent/AgentPermissionPolicy'
import { CodingSessionTracker } from '../agent/CodingSessionTracker'
import type { ToolContextBuilder } from '../agent/context/ToolContext'
import { createDesktopAgentModelSelection } from '../agent/DesktopAgentConfig'
import type { ConfigService } from '../config/Service'
import {
  type KernelExecutionBinding,
  KernelExecutionFacade,
} from '../execution/domain/KernelExecutionFacade'
import type { SystemDomainService } from '../system/domain/Service'
import { resolveEffectiveDisabledToolNames } from '../tools/DesktopToolPermissionPolicy'
import { ToolCategoryToolNames } from '../tools/ToolCollections'
import { compactStructuredToolDescription } from '../tools/ToolDescription'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { SubAgentDispatchInput, ToolContext } from '../tools/ToolTypes'
import type {
  ProjectKernelRegistry,
  WorkspaceDomainService,
  WorkspaceRootService,
} from '../workspace/domain'

const WebAgentHostId = 'web-agent'

/** 网页会话不复用本地 Agent loop 或后台 job；独立子会话只经 agent:dispatch 进入。 */
const WebConversationHiddenToolNames = new Set([
  'agent:run_workflow',
  'job:read_output',
  'job:wait',
  'job:cancel',
  // 官网自带搜索/研究能力；网页会话不再额外调用本地 web 工具。
  ...ToolCategoryToolNames.web,
])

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

interface WebConversationToolRuntime {
  configFingerprint: string
  workspaceSpace: WebConversationBinding['workspaceSpace']
  abortController: AbortController
  binding: KernelExecutionBinding
}

interface WebConversationToolServiceOptions {
  contextHelper: ToolContextBuilder
  primaryAgentProfile: PrimaryAgentProfile
  toolRegistry: ToolRegistry
  configService: ConfigService
  memoryDomainService: MemoryDomain
  memoryStoreBackend: MemoryStoreBackend
  knowledgeDomainService: KnowledgeDomain
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: ProjectKernelRegistry
  browserRuntime: ElectronBrowserRuntime
  dispatchSubAgent?: (input: SubAgentDispatchInput, parentCtx: ToolContext) => Promise<string>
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
function projectWebDescriptor(descriptor: ToolDescriptor): ToolDescriptor {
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
// `catalogRevision` 与分立的 LeaseDeniedResponse；两者的映射在此桥内做，待插件同步升级后统一。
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
 * 它是 kernel 执行层门面（{@link KernelExecutionFacade}）的消费者：自己只负责构建网页
 * host 的每会话 ToolContext（宿主装配）与把 kernel-protocol 形状映射回已部署插件的 wire
 * 形状，执行本体一律走门面，不再手搓 ToolExecutor 或自算目录修订。
 */
export class WebConversationToolService {
  private readonly runtimes = new Map<string, WebConversationToolRuntime>()
  private readonly permissionPolicy = new AgentPermissionPolicy()
  private readonly facade: KernelExecutionFacade

  constructor(private readonly options: WebConversationToolServiceOptions) {
    this.facade = new KernelExecutionFacade(options.toolRegistry)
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
  ): WebConversationToolRuntime {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) throw new AppError('VALIDATION', '网页会话缺少 sessionId。')
    const systemConfig = this.options.configService.systemConfig
    const disabledToolNames = resolveEffectiveDisabledToolNames(
      systemConfig,
      this.options.toolRegistry.names
    )
    const configFingerprint = JSON.stringify({
      disabledToolNames: [...disabledToolNames].sort(),
      permissionConfirmationMode: systemConfig.advancedRuntime.permissionConfirmationMode,
      workspaceSpace,
    })
    const existing = this.runtimes.get(normalizedSessionId)
    if (existing?.configFingerprint === configFingerprint) return existing
    existing?.abortController.abort()

    const initialCategories = getDefaultToolCategoriesForSpace(workspaceSpace)
    const codingSession = new CodingSessionTracker(initialCategories, [], [], [], {
      activeToolCategories: initialCategories,
      activeWorkspaceSpace: workspaceSpace,
    })
    // 空间可组装（宪章 §2）：子 Agent/浏览器模式/工作区根均按空间绑定语义派生（root|site），
    // 读 descriptor.binding，不再按枚举硬分派。逐字节等价于按 workspaceSpace 判等。
    const spaceBinding = getSpaceDescriptor(workspaceSpace).binding
    const allowSubAgents = spaceBinding === 'root' && !!this.options.dispatchSubAgent
    const resolution = this.options.primaryAgentProfile.resolve({
      knownToolNames: this.options.toolRegistry.names,
      selectedSkillIds: [],
      promptFeatures: [],
      activeCapabilityScope: workspaceSpace,
      hiddenToolNames: [...WebConversationHiddenToolNames],
      allowSubAgents,
    })
    const abortController = new AbortController()
    const context = this.options.contextHelper.buildToolContext({
      abortController,
      config: {
        grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        sessionId: normalizedSessionId,
        locale: 'zh-CN',
        selectedSkillIds: [],
        permissionConfirmationMode: systemConfig.advancedRuntime.permissionConfirmationMode,
        unattended: false,
        promptFeatures: [],
        modelSelection: createDesktopAgentModelSelection(this.options.configService.chatConfig),
        agentSurfaceId: 'chat',
      },
      codingSession,
      roleState: {
        getAllowedToolNames: () => resolution.allowedTools,
        getEnabledToolCategories: () => resolution.enabledToolCategories,
        getResolution: () => resolution,
      },
      disabledToolNames,
      memoryDomainService: this.options.memoryDomainService,
      memoryStoreBackend: this.options.memoryStoreBackend,
      knowledgeDomainService: this.options.knowledgeDomainService,
      systemDomainService: this.options.systemDomainService,
      workspaceRootService: this.options.workspaceRootService,
      workspaceDomainService: this.options.workspaceDomainService,
      workspaceKernelRegistry: this.options.workspaceKernelRegistry,
      browserRuntime: this.options.browserRuntime,
      query: async () => {
        throw new AppError('PERMISSION', '网页会话不提供 query 快捷执行入口。')
      },
      dispatchSubAgent: allowSubAgents
        ? (input) =>
            this.options.dispatchSubAgent?.(
              {
                ...input,
                // 官网会话需要把结果直接交还给当前 ChatGPT 回合，不能留下只能由 Desktop UI
                // 收束的后台 job。
                mode: 'sync',
              },
              context
            ) ?? Promise.reject(new AppError('UNAVAILABLE', '子 Agent 调度服务尚未就绪。'))
        : undefined,
    })
    codingSession.attachToolContext(context)
    const hostProjection: HostProjection = {
      hostId: WebAgentHostId,
      includeCategories: null,
      excludeToolNames: [...WebConversationHiddenToolNames],
    }
    const binding: KernelExecutionBinding = {
      toolContext: context,
      allowedToolNames: resolution.allowedTools,
      hostProjection,
      projectDescriptor: projectWebDescriptor,
      runInSessionScope: (run) =>
        this.options.workspaceRootService.runWithSessionContext(normalizedSessionId, run),
    }
    const runtime = {
      configFingerprint,
      workspaceSpace,
      abortController,
      binding,
    }
    this.runtimes.set(normalizedSessionId, runtime)
    return runtime
  }

  // 对外快照仍用 `revision` 字段名（映射门面的 catalogRevision），不破坏已部署插件。
  private toWireCatalog(
    tools: ToolDescriptor[],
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
  // denied 语义（携最新 revision + currentCatalogRevision），逐字节对齐已部署插件。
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
