import { EngineExecutionCoordinator } from '@agent-engines/main/chat/EngineExecutionCoordinator'
import { withEngineHookEvents } from '@agent-engines/main/chat/EngineHookEventBridge'
import { getEngineSessionLedger, getEngineSessionService } from '@agent-engines/main/runtime'
import { createBrowserCurrentPageSource } from '@mods/browser/main/turn-context/BrowserCurrentPageSource'
import { createProjectRootsSource } from '@mods/project/main/turn-context/ProjectRootsSource'
import type { TurnContextAppendHub } from '@velaros-ai/agent'
import { type ChatContextRetrievalService, ChatMessageHelper } from '@velaros-ai/agent'

import { IpcChannel } from '@velaros/ipc'

import { resolveTurnContextSourceScopes } from '@shared/capabilities/DesktopTurnContextPolicy'

import { ChatExecutionCoordinator } from '../../chat/ExecutionCoordinator'
import { ChatLedgerMirror, SessionLedgerReadAssembler } from '../../chat/ledger'
import { PureChatExecutionService } from '../../chat/PureChatExecutionService'
import { ChatService } from '../../chat/Service'
import { type SessionSearchService } from '../../chat/SessionSearchService'
import { ChatStreamBridge } from '../../chat/StreamBridge'
import { ChatTurnContextFanIn } from '../../chat/turncontext/FanIn'
import { TurnContextChangedBroadcaster } from '../../chat/turncontext/TurnContextChangedBroadcaster'
import type { ConfigService } from '../../config/Service'
import type { VelarHookRuntime } from '../../hooks/VelarHookRuntime'
import { typedIpc } from '../../ipc/TypedIpc'
import type { ActiveContextStore } from '../../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import { createSessionLedgerReadSource } from '../../storage/chat/sessionLedgerReadSource'
import { createMirrorSidecarStore } from '../../storage/chat/sessionLedgerSidecarStore'
import type { ChatStateStore } from '../../storage/chat/StateStore'
import { storagePathService } from '../../storage/core/PathService'
import type { ExecutionRuntime, MemoryRuntime, WorkspaceRuntime } from '../RuntimeTypes'

import type { DesktopMemoryAdapter } from './memory'
import type { SessionMemoryCaptureStore } from '@mods/memory/main/storage/SessionMemoryCaptureStore'

/**
 * 聊天门面装配：环境回合上下文聚合 + 执行协调器 + ChatService。
 *
 * 环境回合上下文：唯一聚合权威。各领域 owner 自产 adapter；可见 source 走
 * renderer pre-send chips / SoloLoop mid-run 双投递，模型专用 source 只走 mid-run。
 */
export function assembleChat(deps: {
  executionRuntime: ExecutionRuntime
  configService: ConfigService
  isEngineRuntimeEnabled: () => boolean
  workspaceRuntime: WorkspaceRuntime
  velarHookRuntime: VelarHookRuntime
  memoryAdapter: DesktopMemoryAdapter
  memoryRuntime: MemoryRuntime
  chatPayloadStore: ChatPayloadStore
  chatStateStore: ChatStateStore
  activeContextStore: ActiveContextStore
  contextRetrievalService: ChatContextRetrievalService
  sessionSearchService: SessionSearchService
  turnContextAppendHub: TurnContextAppendHub
  sessionCaptureStore: SessionMemoryCaptureStore
}) {
  const {
    executionRuntime,
    configService,
    isEngineRuntimeEnabled,
    workspaceRuntime,
    velarHookRuntime,
    memoryAdapter,
    memoryRuntime,
    chatPayloadStore,
    chatStateStore,
    activeContextStore,
    contextRetrievalService,
    sessionSearchService,
    turnContextAppendHub,
  } = deps

  // 可见 delta 写入 → 按会话防抖广播；模型专用 source 不触发 renderer 通知。
  const turnContextChangedBroadcaster = new TurnContextChangedBroadcaster((sessionId) =>
    typedIpc.renderer.broadcast(IpcChannel.Chat_TurnContextChanged, { sessionId })
  )
  turnContextAppendHub.subscribe((sessionId) => turnContextChangedBroadcaster.notify(sessionId))
  // cursor 前进（pre-send accept / mid-run 消费）同样要通知：只挂在 append 上的话，renderer 手上
  // 那份含已冻结 delta 的快照永不作废，下一条消息会把同一批 delta 再冻一遍（审计 U13）。
  const turnContextFanIn = new ChatTurnContextFanIn(
    (sessionId) => turnContextChangedBroadcaster.notify(sessionId),
    deps.sessionCaptureStore
  )
  for (const source of workspaceRuntime.workspaceAgentSignals.createTurnContextSources()) {
    turnContextFanIn.register(source)
  }
  // 后台任务与空间无关：scopes 从空间 descriptor 的 gate1 白名单反查，两道门同底不会再漂。
  turnContextFanIn.register(
    executionRuntime.backgroundJobManager.createTurnContextSource(
      resolveTurnContextSourceScopes('task.lifecycle')
    )
  )
  turnContextFanIn.register(executionRuntime.browserRuntime.createUserActivityTurnContextSource())
  turnContextFanIn.register(
    createProjectRootsSource({
      hasActiveProjectRoot: (sessionId) =>
        workspaceRuntime.workspaceRootService.hasActiveProjectRoot(sessionId),
      listRoots: (sessionId) => workspaceRuntime.workspaceRootService.listRoots(sessionId),
    })
  )
  turnContextFanIn.register(
    createBrowserCurrentPageSource({
      isBrowserModeActive: (sessionId) =>
        workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
      getSnapshot: (sessionId) => executionRuntime.browserRuntime.getTurnContextSnapshot(sessionId),
    })
  )
  turnContextFanIn.register(memoryAdapter.turnRecall.createTurnContextSource())
  // WS2 阶段 B 会话账本影子镜像：单写者 locator 指向数据根隔离分区 storage/chat/ledger/。
  // 一个实例同时作为 ChatService 的保存快照观察者与 ContextViewCompaction 的压缩产物入账本端口。
  const chatLedgerLocator = {
    resolveLedgerPath: (sessionId: string) => storagePathService.getChatLedgerPath(sessionId),
  }
  // sidecar 身份账（P0-1/P0-2）：fs 隔在 storage 层，路径由同一 locator 推导（`.jsonl` 并列 `.mirror.json`）。
  const chatLedgerSidecarStore = createMirrorSidecarStore(chatLedgerLocator)
  const chatLedgerMirror = new ChatLedgerMirror({
    locator: chatLedgerLocator,
    sidecarStore: chatLedgerSidecarStore,
  })

  // WS2 阶段 C 会话账本读路径装配器（读时保险）：与镜像共用同一 locator（经 storage 层只读读取源），
  // 读加载路径对照现存快照。开关 system.sessionLedgerRead（默认 verify）每次读实时解析，可热改；
  // drift 自动回落快照 + 记账。
  const sessionLedgerReadAssembler = new SessionLedgerReadAssembler({
    source: createSessionLedgerReadSource(chatLedgerLocator, chatLedgerSidecarStore),
    resolveMode: () => configService.getSessionLedgerReadMode(),
    // P1-6：读对照前排空该会话在途镜像写队列，避免读到半写账本出假 drift。
    quiesce: (sessionId) => chatLedgerMirror.quiesce(sessionId),
  })

  const chatExecutionCoordinator = new ChatExecutionCoordinator(
    executionRuntime.soloExecutionService,
    new PureChatExecutionService(executionRuntime.executionService, configService, {
      modelResolver: executionRuntime.agentModelResolver,
      resolveExecutionChatConfig: executionRuntime.resolveExecutionChatConfig,
    }),
    new ChatMessageHelper(),
    configService,
    executionRuntime.resolveExecutionChatConfig,
    workspaceRuntime.workspaceRootService,
    velarHookRuntime,
    turnContextFanIn,
    memoryAdapter.evidenceBridge,
    // 画中画取帧端口：装配根显式交出浏览器运行时，协调器自己不去抓全局实例。
    executionRuntime.browserRuntime
  )
  // 进程级唯一 owner：装配根显式登记 ledger/service，所有 surface 共享同一 driver 注册表与互斥。
  const engineSessionLedger = getEngineSessionLedger()
  const engineSessionService = getEngineSessionService()
  const engineExecutionCoordinator = new EngineExecutionCoordinator(
    engineSessionService,
    isEngineRuntimeEnabled,
    // 引擎流桥外面套一层 hook 事件记账：不套的话 events/stream/follow 对引擎会话整体失明
    //（流只经引擎协调器，从不路过 Solo 协调器那条唯一的记账点）。
    (window, sourceSessionId, onRecoveryFailure) =>
      withEngineHookEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure }),
        sourceSessionId,
        velarHookRuntime
      ),
    executionRuntime.executionSpanScopeFactory,
    // 引擎工具调用的时间窗报给改动归属账本：「本轮改动」与回溯据此认出引擎改的文件。
    workspaceRuntime.workspaceRunAttribution
  )
  const chatService = new ChatService(
    executionRuntime.executionService,
    chatExecutionCoordinator,
    chatPayloadStore,
    chatStateStore,
    activeContextStore,
    contextRetrievalService,
    sessionSearchService,
    configService,
    {
      taskApprovals: executionRuntime.taskApprovals,
      modelResolver: executionRuntime.agentModelResolver,
      resolveExecutionChatConfig: executionRuntime.resolveExecutionChatConfig,
      backgroundJobManager: executionRuntime.backgroundJobManager,
      velarHookRuntime,
      turnContextFanIn,
      memoryTurnRecall: memoryAdapter.turnRecall,
      sessionContextPreferences: deps.sessionCaptureStore,
      engineExecutionCoordinator,
      isEngineRuntimeEnabled,
      memoryEvidenceBridge: memoryAdapter.evidenceBridge,
      memorySuggestionSource: memoryRuntime.memoryDomainService,
      chatLedgerMirror,
      sessionLedgerReadAssembler,
    }
  )
  return {
    chatService,
    turnContextFanIn,
    engineSessionLedger,
    engineSessionService,
  }
}
