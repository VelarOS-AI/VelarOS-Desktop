import { BrowserWindow } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import type { SystemBrowserSiteChangedEvent } from '@shared/types'
import {
  AgentCodingContextCoordinator,
  AgentContextHelper,
  AgentSoloModeStreamLoop,
  AgentHistoryHelper,
  AgentKnowledgeHelper,
  AgentMemoryHelper,
  AgentQueryLoop,
  AgentRunContextHelper,
  AgentRuntimeHelper,
  SoloModeAgentProfile,
} from '../../agent/AgentHelper'
import { ContextBuilder } from '../../agent/ContextBuilder'
import { AgentRoleEngine } from '../../agent/AgentRoleEngine'
import { AgentRunner } from '../../agent/AgentRunner'
import {
  AgentSkillRepository,
  BuiltInRoleSkillProvider,
  ConfigSkillProvider,
} from '../../agent/skills'
import { AgentTurnHelper } from '../../agent/utils/AgentTurnHelper'
import { ExecutionService } from '../../domain/execution'
import { SoloExecutionService } from '../../services/solo/SoloExecutionService'
import { TeamExecutionService } from '../../services/team/TeamExecutionService'
import { TeamIntentClassifier } from '../../services/team/TeamIntentClassifier'
import { TeamModelRouter } from '../../services/team/TeamModelRouter'
import { TeamPlanBuilder } from '../../services/team/TeamPlanBuilder'
import { TeamToolBroker } from '../../services/team/TeamToolBroker'
import { TeamWriteLeaseCoordinator } from '../../services/team/TeamWriteLeaseCoordinator'
import type { ConfigService } from '../../services/config/ConfigService'
import {
  BrowserWorkspaceAutoSnapshotService,
  ElectronBrowserRuntime,
} from '../../infrastructure/browser'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MemoryRuntime,
  SelfIterationRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from './MainProcessRuntimeTypes'

/** 把浏览器站点变化广播给所有 renderer 窗口，保持侧边栏/状态栏同步。 */
function emitBrowserSiteChanged(event: SystemBrowserSiteChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(IpcChannel.System_BrowserSiteChanged, event)
    }
  }
}

/**
 * 创建 Agent 执行 runtime。
 *
 * 这是聊天请求真正开始“跑”的地方：
 * 1. 创建上下文、记忆、知识、角色、工具等 Agent helper。
 * 2. 创建 ElectronBrowserRuntime，并把浏览器状态变化同步回 workspace/system。
 * 3. 创建 AgentRunner，作为 solo 和 team worker 的底层执行引擎。
 * 4. 创建 ExecutionService，再包装出 SoloExecutionService 和 TeamExecutionService。
 */
function createExecutionRuntime(
  workspaceRuntime: WorkspaceRuntime,
  systemRuntime: SystemRuntime,
  memoryRuntime: MemoryRuntime,
  knowledgeRuntime: KnowledgeRuntime,
  selfIterationRuntime: SelfIterationRuntime,
  configService: ConfigService,
  toolRegistry: ToolRegistry
): ExecutionRuntime {
  // TODO[主链路-14]: ExecutionRuntime 是聊天执行链路的依赖装配点；后面所有“一轮模型调用”都会复用这里创建的 helper/runner/service。
  const contextBuilder = new ContextBuilder()
  const contextHelper = new AgentContextHelper(toolRegistry)
  const memoryHelper = new AgentMemoryHelper()
  const knowledgeHelper = new AgentKnowledgeHelper()
  const codingContextCoordinator = new AgentCodingContextCoordinator(
    memoryHelper,
    memoryRuntime.memoryDomainService,
    knowledgeRuntime.knowledgeDomainService,
    workspaceRuntime.workspaceDomainService
  )
  const historyHelper = new AgentHistoryHelper()
  const runtimeHelper = new AgentRuntimeHelper()
  const turnHelper = new AgentTurnHelper(toolRegistry)
  const skillRepository = new AgentSkillRepository([
    new BuiltInRoleSkillProvider(),
    new ConfigSkillProvider(configService),
  ])
  const roleEngine = new AgentRoleEngine(skillRepository)
  const soloModeProfile = new SoloModeAgentProfile(skillRepository)
  // BrowserRuntime 是工具和 UI 共用的浏览器会话管理器。
  const browserRuntime = new ElectronBrowserRuntime()
  const browserAutoSnapshotService = new BrowserWorkspaceAutoSnapshotService(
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
  const runContextHelper = new AgentRunContextHelper(
    contextBuilder,
    contextHelper,
    memoryHelper,
    knowledgeHelper,
    workspaceRuntime.workspaceAgentSignals,
  )

  // TODO[主链路-16]: AgentRunner 是 LLM + tool loop 的执行引擎；solo 路径最终会调用 AgentRunner.streamSoloWorker。
  const agentRunner = new AgentRunner(
    {
      runtimeHelper,
      contextHelper,
      codingContextCoordinator,
      soloModeStreamLoop: new AgentSoloModeStreamLoop(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        toolRegistry
      ),
      queryLoop: new AgentQueryLoop(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        roleEngine,
        toolRegistry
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
  const executionService = new ExecutionService(agentRunner, workspaceRuntime.workspaceRootService)
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)
  // team 模式需要共享一个模型路由器，以便健康状态/模型选择在 worker 间复用。
  const modelRouter = new TeamModelRouter()

  return {
    executionService,
    soloExecutionService,
    teamExecutionService: new TeamExecutionService(
      executionService,
      workspaceRuntime.workspaceRootService,
      new TeamIntentClassifier(),
      new TeamPlanBuilder(),
      new TeamToolBroker(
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
      new TeamWriteLeaseCoordinator(),
      configService
    ),
    browserRuntime,
    dispose: () => {
      workspaceRuntime.workspaceAgentSignals.dispose()
      browserAutoSnapshotService.dispose()
      browserRuntime.dispose()
    },
  }
}

export { createExecutionRuntime }
