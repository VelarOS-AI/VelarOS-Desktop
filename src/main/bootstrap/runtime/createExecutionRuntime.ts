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

function emitBrowserSiteChanged(event: SystemBrowserSiteChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(IpcChannel.System_BrowserSiteChanged, event)
    }
  }
}

function createExecutionRuntime(
  workspaceRuntime: WorkspaceRuntime,
  systemRuntime: SystemRuntime,
  memoryRuntime: MemoryRuntime,
  knowledgeRuntime: KnowledgeRuntime,
  selfIterationRuntime: SelfIterationRuntime,
  configService: ConfigService,
  toolRegistry: ToolRegistry
): ExecutionRuntime {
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
  const browserRuntime = new ElectronBrowserRuntime()
  const browserAutoSnapshotService = new BrowserWorkspaceAutoSnapshotService(
    workspaceRuntime.workspaceRootService,
    workspaceRuntime.workspaceDomainService,
    browserRuntime
  )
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
  const runContextHelper = new AgentRunContextHelper(
    contextBuilder,
    contextHelper,
    memoryHelper,
    knowledgeHelper
  )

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
    },
    {
      browserRuntime,
      configService,
      toolRegistry,
    }
  )

  const executionService = new ExecutionService(agentRunner, workspaceRuntime.workspaceRootService)
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)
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
      browserAutoSnapshotService.dispose()
      browserRuntime.dispose()
    },
  }
}

export { createExecutionRuntime }
