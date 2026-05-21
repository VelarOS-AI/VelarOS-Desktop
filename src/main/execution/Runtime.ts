import { BrowserWindow } from 'electron'

import {
  AgentHistoryHelper,
  AgentMemoryHelper,
  CodingContextCoordinator,
  ContextBuilder,
  IntentClassifier,
  QueryLoop,
  SoloProfile,
  SoloStreamLoop,
  TeamModelRouter,
  TeamPlanBuilder,
  TurnRunner,
  WriteLeaseCoordinator,
} from '@velaros/agent-runtime'
import { ElectronBrowserRuntime } from '@velaros/browser-runtime'
import { IpcChannel } from '@velaros/ipc'
import { KnowledgeContext } from '@velaros/memory-knowledge'

import type { SystemBrowserSiteChangedEvent } from '@shared/types'

import { AgentRoleEngine } from '../agent/AgentRoleEngine'
import { AgentRunner } from '../agent/AgentRunner'
import { RunContext } from '../agent/context/RunContext'
import { type CodingContextSignals, ToolContextBuilder } from '../agent/context/ToolContext'
import { ModelRuntime } from '../agent/runtime/ModelRuntime'
import { AgentSkillRepository, BuiltinRoleProvider, ConfigSkillProvider } from '../agent/skills'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MemoryRuntime,
  SelfIterationRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../bootstrap/RuntimeTypes'
import { BrowserAutoSnapshotService } from '../BrowserSnapshot'
import type { ChatContextRetrievalService } from '../chat/ContextRetrievalService'
import type { ConfigService } from '../config/Service'
import { typedIpc } from '../ipc/TypedIpc'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { getToolCategoryId, getToolNamesForCategories } from '../tools/ToolCollections'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'

import { ExecutionService } from './domain/ExecutionService'
import { TeamExecutionService } from './team/Service'
import { ToolBroker } from './team/ToolBroker'
import type { ExecutionEventBus } from './Events'
import { SoloExecutionService } from './Solo'

/** 把浏览器站点变化广播给所有 renderer 窗口，保持侧边栏/状态栏同步。 */
function emitBrowserSiteChanged(event: SystemBrowserSiteChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      typedIpc.renderer.send(window.webContents, IpcChannel.System_BrowserSiteChanged, event)
    }
  }
}

/**
 * 创建智能体执行运行时。
 *
 * 这是聊天请求真正开始“跑”的地方：
 * 1. 创建上下文、记忆、知识、角色、工具等智能体辅助对象。
 * 2. 创建浏览器运行时，并把浏览器状态变化同步回工作区和系统域。
 * 3. 创建智能体宿主，作为单智能体和团队执行单元的底层执行引擎。
 * 4. 创建执行服务，再包装出单智能体执行服务和团队执行服务。
 */
function createExecutionRuntime(
  workspaceRuntime: WorkspaceRuntime,
  systemRuntime: SystemRuntime,
  memoryRuntime: MemoryRuntime,
  knowledgeRuntime: KnowledgeRuntime,
  selfIterationRuntime: SelfIterationRuntime,
  configService: ConfigService,
  toolRegistry: ToolRegistry,
  activeContextStore: ActiveContextStore,
  contextRetrievalService?: ChatContextRetrievalService
): ExecutionRuntime {
  // TODO[主链路-14]: ExecutionRuntime 是聊天执行链路的依赖装配点；后面所有“一轮模型调用”都会复用这里创建的 helper/runner/service。
  const contextBuilder = new ContextBuilder()
  const contextHelper = new ToolContextBuilder(
    toolRegistry,
    activeContextStore,
    contextRetrievalService
  )
  const memoryHelper = new AgentMemoryHelper()
  const knowledgeHelper = new KnowledgeContext()
  const codingContextCoordinator = new CodingContextCoordinator(
    memoryHelper,
    memoryRuntime.memoryDomainService,
    knowledgeRuntime.knowledgeDomainService,
    workspaceRuntime.workspaceDomainService
  )
  const historyHelper = new AgentHistoryHelper()
  const runtimeHelper = new ModelRuntime()
  const turnHelper = new TurnRunner(toolRegistry)
  const skillRepository = new AgentSkillRepository([
    new BuiltinRoleProvider(),
    new ConfigSkillProvider(configService),
  ])
  const roleEngine = new AgentRoleEngine(skillRepository)
  const soloModeProfile = new SoloProfile(skillRepository, { getToolCategoryId })
  // BrowserRuntime 是工具和 UI 共用的浏览器会话管理器。
  const browserRuntime = new ElectronBrowserRuntime()
  const browserAutoSnapshotService = new BrowserAutoSnapshotService(
    workspaceRuntime.workspaceRootService,
    workspaceRuntime.workspaceDomainService,
    browserRuntime
  )
  // 浏览器会话状态会反向写入 workspaceRootService，系统概览再广播给 renderer。
  browserRuntime.setOptions({
    onSessionSiteChange: (sessionId, url, navigationHistory) => {
      workspaceRuntime.workspaceRootService.enterBrowserSiteContext(sessionId, url)
      emitBrowserSiteChanged({
        sessionId,
        overview: systemRuntime.systemDomainService.getOverview(sessionId),
        navigationHistory,
      })
    },
    onSessionPageReady: (sessionId, url) => {
      // 页面 ready 后延迟抓取快照，供浏览器工具和调试面板读取。
      browserAutoSnapshotService.schedule(sessionId, url)
    },
    onSessionClosed: (sessionId) => {
      browserAutoSnapshotService.clearSession(sessionId)
      workspaceRuntime.workspaceRootService.clearBrowserSiteContext(sessionId)
      emitBrowserSiteChanged({
        sessionId,
        overview: systemRuntime.systemDomainService.getOverview(sessionId),
      })
    },
  })
  // TODO[主链路-15]: runContextHelper 会在每一轮模型调用前拼 system prompt、记忆、知识和 dev/workspace 上下文。
  const runContextHelper = new RunContext(
    contextBuilder,
    contextHelper,
    memoryHelper,
    knowledgeHelper,
    workspaceRuntime.workspaceAgentSignals
  )

  // TODO[主链路-16]: 在此装配 AgentRunner（main 宿主入口）；solo 路径最终会委托 AgentRunner.streamSoloWorker，由 agent-runtime 推进推理轮次。
  const agentRunner = new AgentRunner(
    {
      runtimeHelper,
      contextHelper,
      codingContextCoordinator,
      soloModeStreamLoop: new SoloStreamLoop<ToolContext, ExecutionEventBus>(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        toolRegistry
      ),
      queryLoop: new QueryLoop<ToolContext, ExecutionEventBus, CodingContextSignals>(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        roleEngine,
        toolRegistry,
        getToolNamesForCategories
      ),
      soloModeProfile,
    },
    {
      memoryDomainService: memoryRuntime.memoryDomainService,
      knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
      selfIterationDomainService: selfIterationRuntime.selfIterationDomainService,
      systemDomainService: systemRuntime.systemDomainService,
      workspaceRootService: workspaceRuntime.workspaceRootService,
      workspaceDomainService: workspaceRuntime.workspaceDomainService,
      workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
    },
    {
      browserRuntime,
      configService,
      toolRegistry,
    }
  )

  // TODO[主链路-17]: ExecutionService 包住执行生命周期：创建记录、session 互斥、abort、debug/state 事件和收尾。
  const executionService = new ExecutionService(
    agentRunner,
    workspaceRuntime.workspaceRootService,
    workspaceRuntime.workspaceAgentSignals
  )
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)
  // team 模式需要共享一个模型路由器，以便健康状态/模型选择在 worker 间复用。
  const modelRouter = new TeamModelRouter()

  return {
    executionService,
    soloExecutionService,
    teamExecutionService: new TeamExecutionService(
      executionService,
      workspaceRuntime.workspaceRootService,
      new IntentClassifier(),
      new TeamPlanBuilder(),
      new ToolBroker(
        agentRunner,
        contextHelper,
        roleEngine,
        memoryRuntime.memoryDomainService,
        knowledgeRuntime.knowledgeDomainService,
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        workspaceRuntime.workspaceKernelRegistry,
        browserRuntime,
        modelRouter,
        configService,
        toolRegistry,
        selfIterationRuntime.selfIterationDomainService
      ),
      new WriteLeaseCoordinator(),
      configService
    ),
    contextHelper,
    runContextHelper,
    codingContextCoordinator,
    runtimeHelper,
    soloModeProfile,
    browserRuntime,
    dispose: () => {
      workspaceRuntime.workspaceAgentSignals.dispose()
      browserAutoSnapshotService.dispose()
      browserRuntime.dispose()
    },
  }
}

export { createExecutionRuntime }
