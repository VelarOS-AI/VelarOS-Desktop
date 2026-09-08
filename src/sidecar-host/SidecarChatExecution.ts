import {
  type AuthGatePort,
  ChatMessageHelper,
  ChatKernelSessionBridge,
  ExecutionService,
  type SoloExecutionAgentRunner,
  SoloExecutionService,
} from '@velaros-ai/agent'
import { AppError } from '@velaros-ai/core/error'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'
import type { BrowserWindow } from 'electron'

import { ChatExecutionCoordinator } from '../main/chat/ExecutionCoordinator'
import { PureChatExecutionService } from '../main/chat/PureChatExecutionService'
import { chatStreamSnapshotStore } from '../main/chat/StreamSnapshots'
import type { ConfigService } from '../main/config/Service'
import { createExecutionChatConfigResolver } from '../main/model/ExecutionChatConfig'
import { storagePathService } from '../main/storage/core/PathService'

import { SidecarAuthGate } from './adapters/HeadlessAuthGate'
import { resolveHeadlessStreamTarget } from './adapters/HeadlessStreamTarget'

/**
 * chat 执行域的 headless 装配（0003 规格裁决 1；0002 §4 的「分域点亮」再走一域）。
 *
 * 用的是 Electron 组合根用的**同一批类**——`ExecutionService`、`SoloExecutionService`、
 * `PureChatExecutionService`、`ChatExecutionCoordinator`、`ChatStreamBridge`（由协调器内部
 * new）、`chatStreamSnapshotStore`（进程唯一单例）。裁决 1 要的「流事件顺序与重放与 Electron 路
 * 等价」因此不是两份实现凑出来的巧合，而是同一段代码的必然。
 *
 * ## 这一域向宿主要什么（逐项，无一例外）
 *
 * | 需求 | W2 已备？ | 本波次的解 |
 * | --- | --- | --- |
 * | 配置读（provider / 模型 / 思考档） | ✅ `ConfigService` | 直接复用 |
 * | 模型解析与 provider 目录 | ✅ `createModelRuntimeComposition()` | 取 `agentModelResolver` / `modelAdapterRegistry` |
 * | 执行记录落盘路径 | ✅ `storagePathService` | 直接复用（`ExecutionRecordsPathPort`） |
 * | 流事件出口 | ❌ | headless typed-ipc（0002 §2 的 typed-ipc 一行）+ {@link resolveHeadlessStreamTarget} |
 * | 准入断言 | ❌ | {@link SidecarAuthGate}（BYOK 姿态），见下「准入」一节 |
 * | 执行资源解析（工作区根 / 浏览器站点） | ❌ | 恒 null：workspace 域是壳的，不在本波次 |
 * | 宿主活动信号（执行期保活） | ❌ | no-op：没有窗口需要保活 |
 * | 带工具的 Agent 主链 | ❌ | {@link createUnlitAgentRunner} 具名拒绝，见下「两条执行路」 |
 *
 * 表外的一切——通知、窗口、记忆、浏览器、computer——**一个都没进来**：协调器对它们的依赖
 * 全是可选构造参数，缺省即整条支路不触发（`memoryEvidenceBridge` 缺席 = 不记证据、
 * `browserPreviewSource` 缺席 = 观察窗拿 UNAVAILABLE 终态、`turnContextFanIn` 缺席 =
 * 不做 mid-run 投递）。这正是 0002 §2 表里「不进 sidecar」那几行的字面执行。
 *
 * ## 两条执行路：一条真跑，一条具名拒绝
 * `ChatExecutionCoordinator` 内部按 `pureChatMode && surface==='chat' && 无 developerContext`
 * 分叉。本波次点亮的是**纯净聊天路**（无工具、直连模型流），它正是 P2a 的验收面
 * （0003 §1「文本 + 代码块」；T1 工具卡是 P2b）。带工具的 Solo 路要的是整台 `AgentRunner`
 * ——ToolRegistry、ContextBuilder、browser/computer 运行时、记忆域（`better-sqlite3`，
 * 按 Electron ABI 编译，裸 Node 上装不进来，且是 `build:sidecar` 的禁用模块之一）。
 * 所以 Solo 路走**真的 `SoloExecutionService`** 配一个具名拒绝的 runner：会话互斥、
 * 执行记录、终态帧全部照常走真实路径，只有「调模型跑工具」那一步抛具名错。
 * 壳因此拿到的是一条**收敛了的**流（error 终态帧），不是一个永远转圈的会话。
 *
 * ## 准入：BYOK 姿态，云托管形态具名拒绝
 * `authGate` 注入的是 {@link SidecarAuthGate} 而不是 Electron 侧那个 `cloudSessionAccess`
 * 单例——判据、依据与推翻方式全部写在那个类的头注里，此处不复述。一句话：sidecar 在本波次
 * 是一台自带密钥的 headless 宿主，本地 API-key 形态放行、云托管 provider 具名拒绝，
 * 与裁决 1 的分界逐字对齐。这是一条**产品姿态**，可以被一行推翻。
 */

/** {@link SidecarChatExecutionDomain} 的装配依赖。 */
interface SidecarChatExecutionDependencies {
  readonly configService: ConfigService
  readonly modelRuntime: ModelRuntimeComposition
}

/** 本域向通道路由交出的把手。 */
interface SidecarChatExecutionDomain {
  /**
   * 本宿主的准入策略。
   *
   * 路由在 `chat:send` 上先调一次（与 Electron 侧 `ChatIpc` 同序），托管执行内部还会再调
   * 一次——**同一个实例**，因此两处永远同解。交出来而不是让路由自己 new 一个，就是为了
   * 堵掉「两道门判据分头漂移」这条路。
   */
  readonly authGate: AuthGatePort
  /** 中止、待处理交互查询；`Chat_Abort` 走它。 */
  readonly executionService: ExecutionService
  /** 一次发送的唯一入口；内部 new 出 `ChatStreamBridge` 与 `ExecutionEventBus`。 */
  readonly executionCoordinator: ChatExecutionCoordinator
  /** 与标准发送入口共用准入、排队、取消及完成回执。 */
  readonly sessionBridge: ChatKernelSessionBridge<BrowserWindow>
  /** 交给协调器的流目标令牌（不是窗口，见 HeadlessStreamTarget 头注）。 */
  readonly streamTarget: BrowserWindow
  /** 重放读取面；与流桥写入的是同一个进程级单例。 */
  readonly snapshotStore: typeof chatStreamSnapshotStore
}

/**
 * 带工具的主 Agent 运行器的具名拒绝替身。
 *
 * `SoloExecutionAgentRunner` 只有 `streamSoloWorker` 一个动词，所以「未点亮」在这里是一个
 * 单方法端口的事——不需要假造 `AgentRunner` 的其余表面，也就没有「假件跑着跑着露出半条真路」
 * 的风险。抛在托管执行**内部**（`runManagedExecution` 的 run 回调里），因此失败会经
 * ExecutionService 的正常失败路收尾：执行记录落终态、流上出 error 帧、session 互斥释放。
 */
function createUnlitAgentRunner(): SoloExecutionAgentRunner {
  return {
    streamSoloWorker: () =>
      Promise.reject(
        new AppError(
          'UNAVAILABLE',
          '带工具的 Agent 主链未在 headless sidecar-host 点亮：它要 ToolRegistry、ContextBuilder ' +
            '与 browser / computer / 记忆运行时，超出本波次（P2a-1)的替身集合。' +
            '本波次可用的是纯净聊天路——请在发送请求里带 pureChatMode: true。'
        )
      ),
  }
}

/**
 * 执行资源端口：恒 null。
 *
 * 真身答的是「这个会话当前绑在哪个工作区根 / 浏览器站点上」，权威是 `WorkspaceRootService`
 * ——窗口与工作区域都是壳的（0002 §2）。答 null 是**诚实的缺席**而不是降级：执行记录里
 * `resourceId` 为空读作「本次执行没有绑定资源」，与 Electron 侧「用户没开项目」时同解。
 */
function createHeadlessExecutionResourcePort(): {
  getActiveResourceId: () => null
  getExecutionResourceId: () => null
} {
  return {
    getActiveResourceId: () => null,
    getExecutionResourceId: () => null,
  }
}

/**
 * 宿主活动信号端口：no-op 释放函数。
 *
 * 真身在 Electron 侧保活的是窗口级监听与遥测会话（执行期间别让宿主把它们收掉）。
 * sidecar 的进程生命周期由语言宿主的服务监督管，没有可被"收掉"的宿主侧监听——
 * 这里的 no-op 因此不是省略了一件该做的事,而是这件事在本宿主上不存在。
 */
function createHeadlessActivitySignalsPort(): {
  beginExecutionSession: () => () => void
} {
  return {
    beginExecutionSession: () => () => undefined,
  }
}

/** 装配 chat 执行域。必须在配置域装好之后调用（协调器与纯聊天路都读 `ConfigService`）。 */
function composeSidecarChatExecution(
  dependencies: SidecarChatExecutionDependencies
): SidecarChatExecutionDomain {
  const { configService, modelRuntime } = dependencies

  const authGate = new SidecarAuthGate(() => configService.chatConfig.provider)
  const executionService = new ExecutionService(
    createHeadlessExecutionResourcePort(),
    createHeadlessActivitySignalsPort(),
    {
      authGate,
      executionRecordsPath: storagePathService,
    }
  )

  const resolveExecutionChatConfig = createExecutionChatConfigResolver(
    modelRuntime.modelAdapterRegistry,
    modelRuntime.providerCollection
  )

  const executionCoordinator = new ChatExecutionCoordinator(
    new SoloExecutionService(executionService, createUnlitAgentRunner()),
    new PureChatExecutionService(executionService, configService, {
      modelResolver: modelRuntime.agentModelResolver,
      resolveExecutionChatConfig,
    }),
    new ChatMessageHelper(),
    configService,
    resolveExecutionChatConfig
    // 其余构造参数（workspaceRootService / velarHookRuntime / turnContextFanIn /
    // memoryEvidenceBridge / browserPreviewSource）全部缺省——见文件头需求表的「表外」一段。
  )

  return {
    authGate,
    executionCoordinator,
    executionService,
    sessionBridge: new ChatKernelSessionBridge({ executionCoordinator, executionService }),
    snapshotStore: chatStreamSnapshotStore,
    streamTarget: resolveHeadlessStreamTarget(),
  }
}

export { composeSidecarChatExecution }
export type { SidecarChatExecutionDomain }
