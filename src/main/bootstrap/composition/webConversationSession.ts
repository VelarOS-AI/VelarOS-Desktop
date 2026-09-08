import type {
  WebConversationSessionBinding,
  WebConversationSessionPort,
} from '@plugins/chatgpt/main/runtime/WebConversationSessionPort'
import { ExecutionEventBus, type PrimaryAgentProfile } from '@velaros-ai/agent'
import { toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { WebConversationBinding } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getDefaultToolCategoriesForSpace } from '@shared/capabilities/DesktopToolSpacePolicy'

import { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import { createDesktopAgentModelSelection } from '../../agent/DesktopAgentConfig'
import type { ConfigService } from '../../config/Service'
import { ToolCategoryToolNames } from '../../tools/ToolCollections'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { SubAgentDispatchInput, ToolContext } from '../../tools/ToolTypes'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  ResolvedMemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../RuntimeTypes'

/**
 * 网页会话端口的 Desktop 实现。
 *
 * 这是**端口适配**，不是领域逻辑：它把 Desktop 的一堆运行时拼成一条会话的 ToolContext，
 * 网页桥那边只认端口的两个动词。原先这些运行时是直接灌进 `WebConversationToolService` 的，
 * 于是那个本该可插拔的东西挂着 12 根宿主脐带。
 */
export function createWebConversationSessionPort(deps: {
  executionRuntime: ExecutionRuntime
  toolRegistry: ToolRegistry
  configService: ConfigService
  memoryRuntime: ResolvedMemoryRuntime
  knowledgeRuntime: KnowledgeRuntime
  systemRuntime: SystemRuntime
  workspaceRuntime: WorkspaceRuntime
}): WebConversationSessionPort {
  const {
    executionRuntime,
    toolRegistry,
    configService,
    memoryRuntime,
    knowledgeRuntime,
    systemRuntime,
    workspaceRuntime,
  } = deps

  const dispatchSubAgent = (
    input: SubAgentDispatchInput,
    parentCtx: ToolContext
  ): Promise<string> => {
    const selection = configService.systemConfig.auxiliaryModels.webAgentDispatch
    const chatConfig =
      selection.provider === 'chat-config'
        ? configService.chatConfig
        : executionRuntime.resolveExecutionChatConfig(
            configService.chatConfig,
            configService.systemConfig,
            { provider: selection.provider, model: selection.model }
          )
    const automatic = selection.provider === 'chat-config'
    return executionRuntime.subAgentDispatcher.dispatch({
      input: {
        ...input,
        // 官网不能越过 Desktop 设置指定子 Agent 模型。Auto 清空模型覆盖并保留团队路由；
        // 显式选择时则强制使用设置里的模型。
        model: automatic ? undefined : toOptional(chatConfig.model),
        // 官网会话要把结果直接交还给当前回合，不能留下只能由 Desktop UI 收束的后台 job。
        mode: 'sync',
      },
      parentCtx,
      events: ExecutionEventBus.noop(),
      config: {
        modelSelection: {
          provider: chatConfig.provider,
          model: chatConfig.model,
          apiKey: chatConfig.apiKey,
          baseURL: chatConfig.baseURL,
        },
        sessionId: parentCtx.sessionId,
        scope: WorkspaceSpaceKind.Project,
        agentSurfaceId: 'chat',
        thinkingDepth: configService.systemConfig.thinkingDepth,
      },
    })
  }

  const resolveProfile = (
    profile: PrimaryAgentProfile,
    workspaceSpace: WebConversationBinding['workspaceSpace'],
    hiddenToolNames: readonly string[],
    allowSubAgents: boolean
  ) =>
    profile.resolve({
      knownToolNames: toolRegistry.names,
      selectedSkillIds: [],
      promptFeatures: [],
      activeCapabilityScope: workspaceSpace,
      hiddenToolNames: [...hiddenToolNames],
      allowSubAgents,
    })

  return {
    // 官网自带搜索/研究能力；网页会话不再额外调用本机 web 工具。
    hostHiddenToolNames: [...ToolCategoryToolNames.web],

    fingerprint: (workspaceSpace) => {
      const systemConfig = configService.systemConfig
      return JSON.stringify({
        disabledToolNames: [...systemConfig.disabledToolNames].sort(),
        permissionConfirmationMode: systemConfig.advancedRuntime.permissionConfirmationMode,
        workspaceSpace,
      })
    },

    build: ({ sessionId, workspaceSpace, hiddenToolNames }): WebConversationSessionBinding => {
      const systemConfig = configService.systemConfig
      const initialCategories = getDefaultToolCategoriesForSpace(workspaceSpace)
      const codingSession = new CodingSessionTracker(initialCategories, [], [], [], {
        activeToolCategories: initialCategories,
        activeWorkspaceSpace: workspaceSpace,
      })
      // 空间可组装（宪章 §2）：子 Agent 按空间绑定语义派生（root|site），读 descriptor.binding，
      // 不按枚举硬分派。
      const allowSubAgents = getSpaceDescriptor(workspaceSpace).binding === 'root'
      const resolution = resolveProfile(
        executionRuntime.primaryAgentProfile,
        workspaceSpace,
        hiddenToolNames,
        allowSubAgents
      )
      const abortController = new AbortController()
      const context = executionRuntime.contextHelper.buildToolContext({
        abortController,
        config: {
          sessionId,
          locale: 'zh-CN',
          selectedSkillIds: [],
          permissionConfirmationMode: systemConfig.advancedRuntime.permissionConfirmationMode,
          unattended: false,
          promptFeatures: [],
          modelSelection: createDesktopAgentModelSelection(configService.chatConfig),
          agentSurfaceId: 'chat',
        },
        codingSession,
        roleState: {
          getAllowedToolNames: () => resolution.allowedTools,
          getEnabledToolCategories: () => resolution.enabledToolCategories,
          getResolution: () => resolution,
        },
        disabledToolNames: systemConfig.disabledToolNames,
        memoryDomainService: memoryRuntime.memoryDomainService,
        memoryStoreBackend: memoryRuntime.memoryStoreBackend,
        isSessionMemoryReadAllowed: memoryRuntime.isSessionMemoryReadAllowed,
        isSessionMemoryWriteAllowed: memoryRuntime.isSessionMemoryWriteAllowed,
        knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
        systemDomainService: systemRuntime.systemDomainService,
        workspaceRootService: workspaceRuntime.workspaceRootService,
        workspaceDomainService: workspaceRuntime.workspaceDomainService,
        workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
        browserRuntime: executionRuntime.browserRuntime,
        query: async () => {
          throw new AppError('PERMISSION', '网页会话不提供 query 快捷执行入口。')
        },
        dispatchSubAgent: allowSubAgents ? (input) => dispatchSubAgent(input, context) : undefined,
      })
      codingSession.attachToolContext(context)
      return {
        toolContext: context,
        allowedToolNames: resolution.allowedTools,
        abortController,
        runInSessionScope: (run) =>
          workspaceRuntime.workspaceRootService.runWithSessionContext(sessionId, run),
      }
    },
  }
}
