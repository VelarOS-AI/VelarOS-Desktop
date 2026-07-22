import { createHash } from 'node:crypto'

import {
  AgentPermissionPolicy,
  CodingSessionTracker,
  type PrimaryAgentProfile,
  ToolExecutionPolicy,
  ToolExecutor,
  type ToolExecutorEvents,
} from '@velaros/agent-runtime'
import type { ElectronBrowserRuntime } from '@velaros/browser-runtime'
import { getDefaultToolCategoriesForSpace } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import {
  type VelarToolCallEnvelope,
  type VelarToolCatalogSnapshot,
  type VelarToolDescriptor,
  type VelarToolResultEnvelope,
  type WebConversationBinding,
  WebConversationProtocolVersion,
} from '@velaros/core/types'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory'

import type { ToolContextBuilder } from '../agent/context/ToolContext'
import type { ConfigService } from '../config/Service'
import type { SystemDomainService } from '../system/domain/Service'
import { ToolCategoryToolNames } from '../tools/ToolCollections'
import { compactStructuredToolDescription } from '../tools/ToolDescription'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { SubAgentDispatchInput, ToolContext } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

const ToolCatalogDiscoveryName = 'velaros_tool_catalog'
const ToolSchemaDiscoveryName = 'velaros_tool_schema'

/** 网页会话不复用本地 Agent loop 或后台 job；独立子会话只经 dispatch_agent 进入。 */
const WebConversationHiddenToolNames = new Set([
  'run_agent_workflow',
  'read_background_job_output',
  'wait_background_jobs',
  'cancel_background_job',
  // 官网自带搜索/研究能力；网页会话不再额外调用本地 web 工具。
  ...ToolCategoryToolNames.web,
])

const CatalogDiscoveryDescriptors: readonly VelarToolDescriptor[] = [
  {
    name: ToolCatalogDiscoveryName,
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
    name: ToolSchemaDiscoveryName,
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

interface WebConversationToolRuntime {
  configFingerprint: string
  workspaceSpace: WebConversationBinding['workspaceSpace']
  abortController: AbortController
  context: ToolContext
  allowedToolNames: string[]
}

interface WebConversationToolServiceOptions {
  contextHelper: ToolContextBuilder
  primaryAgentProfile: PrimaryAgentProfile
  toolRegistry: ToolRegistry
  configService: ConfigService
  memoryDomainService: MemoryDomain
  knowledgeDomainService: KnowledgeDomain
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: WorkspaceKernelRegistry
  browserRuntime: ElectronBrowserRuntime
  dispatchSubAgent?: (input: SubAgentDispatchInput, parentCtx: ToolContext) => Promise<string>
}

interface ExecuteWebConversationToolOptions {
  sessionId: string
  workspaceSpace: WebConversationBinding['workspaceSpace']
  readOnly?: boolean
  call: VelarToolCallEnvelope
  onProgress?: (text: string) => void
}

function normalizeSchema(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {}
}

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

function normalizeWebDispatchAgentSchema(value: unknown): Record<string, unknown> {
  const schema = normalizeSchema(value)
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
 * 官网会话的本地工具门面。
 *
 * 它复用 Desktop 的 ToolRegistry/ToolContext/ToolExecutor，但不进入 Agent loop，
 * dispatch_agent 复用 Desktop 的 SubAgentDispatcher；官网只看到版本化工具目录与结果信封。
 */
export class WebConversationToolService {
  private readonly runtimes = new Map<string, WebConversationToolRuntime>()
  private readonly permissionPolicy = new AgentPermissionPolicy()

  constructor(private readonly options: WebConversationToolServiceOptions) {}

  public resolveCatalog(
    sessionId: string,
    workspaceSpace: WebConversationBinding['workspaceSpace'],
    readOnly = false
  ): VelarToolCatalogSnapshot {
    const runtime = this.resolveRuntime(sessionId, workspaceSpace)
    const tools = this.listRuntimeTools(runtime, readOnly)
    const revision = createHash('sha256')
      .update(JSON.stringify(tools))
      .digest('base64url')
      .slice(0, 20)
    return {
      protocolVersion: WebConversationProtocolVersion,
      revision,
      tools,
    }
  }

  public async execute(input: ExecuteWebConversationToolOptions): Promise<VelarToolResultEnvelope> {
    const runtime = this.resolveRuntime(input.sessionId, input.workspaceSpace)
    const catalog = this.resolveCatalog(
      input.sessionId,
      input.workspaceSpace,
      isTrue(input.readOnly)
    )
    const baseResult = {
      protocolVersion: WebConversationProtocolVersion,
      contractId: input.call.contractId,
      catalogRevision: catalog.revision,
      toolCallId: input.call.toolCallId,
      toolName: input.call.toolName,
    } as const

    if (input.call.catalogRevision !== catalog.revision)
      return {
        ...baseResult,
        status: 'denied',
        error: '工具目录已经变化，本次调用未执行。VelarOS 将续租最新目录。',
        output: { currentCatalogRevision: catalog.revision },
      }

    if (input.call.toolName === ToolCatalogDiscoveryName)
      return { ...baseResult, status: 'success', output: catalog }
    if (input.call.toolName === ToolSchemaDiscoveryName) {
      const names = readRequestedToolNames(input.call.input)
      if (names.isEmpty)
        return {
          ...baseResult,
          status: 'error',
          error: 'names 必须包含 1 到 12 个工具名。',
        }
      const descriptors = new Map(catalog.tools.map((tool) => [tool.name, tool]))
      return {
        ...baseResult,
        status: 'success',
        output: {
          catalogRevision: catalog.revision,
          tools: names.flatMap((name) => {
            const descriptor = descriptors.get(name)
            return descriptor ? [descriptor] : []
          }),
          missing: names.filter((name) => !descriptors.has(name)),
        },
      }
    }

    const descriptor = catalog.tools.find((tool) => tool.name === input.call.toolName)
    if (!descriptor || WebConversationHiddenToolNames.has(input.call.toolName))
      return {
        ...baseResult,
        status: 'denied',
        error: `工具 ${input.call.toolName} 不在当前网页会话目录中，本次调用未执行。`,
        output: { currentCatalogRevision: catalog.revision },
      }

    runtime.context.setCurrentVisibleToolNames?.(
      catalog.tools
        .map((tool) => tool.name)
        .filter((name) => name !== ToolCatalogDiscoveryName && name !== ToolSchemaDiscoveryName)
    )
    runtime.context.setCurrentVisibleToolRegistrationSignatures?.(
      Object.fromEntries(
        catalog.tools.flatMap((tool) => {
          const signature = this.options.toolRegistry.getRegistrationSignature(tool.name)
          return signature ? [[tool.name, signature]] : []
        })
      )
    )

    try {
      return await this.options.workspaceRootService.runWithSessionContext(
        input.sessionId,
        async () => {
          const executionPolicy = new ToolExecutionPolicy(this.options.toolRegistry)
          const events: ToolExecutorEvents = {
            emitRuntime: () => undefined,
            emitNotice: () => undefined,
            emitToolStart: () => undefined,
            emitToolProgress: (payload) => input.onProgress?.(payload.chunk),
            emitToolMetadata: () => undefined,
            emitToolDone: () => undefined,
          }
          const executor = new ToolExecutor(runtime.context, events, executionPolicy)
          executor.enqueue(
            input.call.toolCallId,
            input.call.toolName,
            input.call.input,
            executionPolicy.resolveConcurrencySafe(input.call.toolName, input.call.input)
          )
          const [result] = await executor.collectAll()
          if (!result)
            throw new AppError('INVARIANT', `工具 ${input.call.toolName} 没有返回执行结果。`)
          if (result.error)
            return {
              ...baseResult,
              status: result.error.toLowerCase().includes('permission') ? 'denied' : 'error',
              error: result.error,
              output: result.modelResult ?? result.result,
            }
          return {
            ...baseResult,
            status: 'success',
            output: result.modelResult ?? result.result,
          }
        }
      )
    } catch (error) {
      const appError = AppError.from(error)
      return {
        ...baseResult,
        status: appError.code === 'PERMISSION' ? 'denied' : 'error',
        error: appError.message,
      }
    }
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
    const configFingerprint = JSON.stringify({
      disabledToolNames: [...systemConfig.disabledToolNames].sort(),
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
    const allowSubAgents =
      workspaceSpace === WorkspaceSpaceKind.Project && !!this.options.dispatchSubAgent
    const resolution = this.options.primaryAgentProfile.resolve({
      browserModeActive: workspaceSpace === WorkspaceSpaceKind.Browser,
      knownToolNames: this.options.toolRegistry.names,
      hasWorkspaceRoot:
        workspaceSpace === WorkspaceSpaceKind.Project &&
        this.options.workspaceRootService.hasActiveProjectRoot(normalizedSessionId),
      selectedSkillIds: [],
      promptFeatures: [],
      activeWorkspaceSpace: workspaceSpace,
      allowRuntimeWorkspaceSwitching: false,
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
        workspaceSandboxEnabled: false,
        promptFeatures: [],
        space: workspaceSpace,
        agentSurfaceId: 'chat',
      },
      codingSession,
      roleState: {
        getAllowedToolNames: () => resolution.allowedTools,
        getEnabledToolCategories: () => resolution.enabledToolCategories,
        getResolution: () => resolution,
      },
      disabledToolNames: systemConfig.disabledToolNames,
      memoryDomainService: this.options.memoryDomainService,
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
    const runtime = {
      configFingerprint,
      workspaceSpace,
      abortController,
      context,
      allowedToolNames: resolution.allowedTools,
    }
    this.runtimes.set(normalizedSessionId, runtime)
    return runtime
  }

  private listRuntimeTools(
    runtime: WebConversationToolRuntime,
    readOnly: boolean
  ): VelarToolDescriptor[] {
    const tools = this.options.toolRegistry
      .listAvailable(runtime.context, runtime.allowedToolNames)
      .filter((tool) => !WebConversationHiddenToolNames.has(tool.name))
      .filter((tool) => !readOnly || tool.role === 'inspect')
      .map((tool): VelarToolDescriptor => {
        const schema = this.options.toolRegistry.describeToolInputSchema(runtime.context, tool.name)
        if (tool.name === 'dispatch_agent')
          return {
            name: tool.name,
            description:
              '使用 Desktop 当前配置的本地子 Agent 完成独立复杂任务，并把结果同步返回当前官网会话。',
            inputSchema: normalizeWebDispatchAgentSchema(schema?.schema),
            category: tool.categoryId,
            readOnly: false,
          }
        return {
          name: tool.name,
          description: compactDescription(schema?.description ?? tool.description),
          inputSchema: normalizeSchema(schema?.schema),
          category: tool.categoryId,
          readOnly: tool.role === 'inspect',
        }
      })
      .sort((left, right) => left.name.localeCompare(right.name))
    return [...CatalogDiscoveryDescriptors, ...tools]
  }
}

export { ToolCatalogDiscoveryName, ToolSchemaDiscoveryName }
