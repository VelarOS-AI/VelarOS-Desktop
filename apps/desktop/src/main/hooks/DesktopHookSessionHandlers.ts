import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'

import type { ContextGovernanceSessionRegistry, GovernanceEpochReport } from '@velaros-ai/agent'
import { isEmpty, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { UserActionCardResult } from '@velaros-ai/core/types'
import type { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import {
  resolveWorkspaceSpaceKind,
  WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

import type { ChatService } from '../chat/Service'
import { typedIpc } from '../ipc/TypedIpc'
import type { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import { writeWindowCaptureArtifact } from '../storage/hooks/WindowCaptureArtifactStore'
import type { SystemRuntimeDesktopActions } from '../system/Runtime'

import { type DesktopHookWindowRouter, normalizeHookText } from './DesktopHookWindowRouting'
import { velarHookBridgePing } from './VelarHookBridgeReady'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import type { VelarHookRuntime } from './VelarHookRuntime'

/** `compact_session` 回传多少条历史 epoch 摘要（B3 只需要近况，全量在迁移事件 JSONL 里）。 */
const MaxHookEpochReports = 8

/** epoch 报告 → hook 可见的紧凑投影（丢掉 headless 用不上的绝对 token 与时刻字段）。 */
function projectEpochReportForHook(report: GovernanceEpochReport): Record<string, unknown> {
  return {
    epoch: report.epoch,
    applied: report.applied,
    trigger: report.trigger,
    skipReason: report.skipReason,
    savingPercent: report.savingPercent,
    beforePercent: report.beforePercent,
    afterPercent: report.afterPercent,
    reachedTarget: report.reachedTarget,
    byInstrument: report.byInstrument,
    distill: report.distill,
  }
}

interface DesktopHookSessionHandlerDependencies {
  velarHookRuntime: VelarHookRuntime
  /** 治理会话登记处：`compact_session` 的落点（手动开一次 epoch）。 */
  contextGovernanceSessions: ContextGovernanceSessionRegistry
  chatService: ChatService
  scheduledTaskService: ScheduledTaskService
  windowRouter: DesktopHookWindowRouter
  desktopActions: SystemRuntimeDesktopActions
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
}

type DesktopHookSessionAdapters = Omit<
  VelarHookCommandAdapters,
  | 'pluginOp'
  | 'modOp'
  | 'navigatePage'
  | 'configOp'
  | 'governanceOp'
  | 'guideOp'
  | 'petOp'
  | 'resolveSessionId'
>

/**
 * hook 会话域命令实现：发任务/引导/输入/聚焦/截图/观测/确认/压缩/转交/定时任务/活性探测。
 * 全部指令回旋到正式 chat/kernel 入口；窗口先行策略见 {@link DesktopHookWindowRouter}。
 */
function createDesktopHookSessionAdapters(
  deps: DesktopHookSessionHandlerDependencies
): DesktopHookSessionAdapters {
  const {
    velarHookRuntime,
    contextGovernanceSessions,
    chatService,
    scheduledTaskService,
    windowRouter,
    desktopActions,
    resolveHookTargetWindow,
  } = deps
  const resolveAndFocusHookWindow = windowRouter.resolveAndFocusHookWindow.bind(windowRouter)

  return {
    sendTask: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      // 窗口先行推广到 send（不只 start）：每次 hook 发消息都把主窗口带到前台并聚焦，
      // 用户能看到每一步操作，而不只是首次。
      const { window, surface, projectRoot } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })

      // 图片输入透传:只留合法项(有 base64 数据 + image/ 媒体类型),上限 4 张防滥用。
      const imageAttachments = (command.imageAttachments ?? [])
        .filter((item) => !!item?.data?.trim() && item.mediaType?.startsWith('image/'))
        .slice(0, 4)

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot:
          toOptional(normalizeHookText(command.workspaceRoot)) ?? toOptional(projectRoot),
        space: toOptional(command.space),
        folderId: toOptional(normalizeHookText(command.folderId)),
        browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
        imageAttachments: isEmpty(imageAttachments) ? undefined : imageAttachments,
      })
      return {
        accepted: true,
        sessionId,
        surface,
        windowFocused: true,
      }
    },
    abortSession: async (command) => {
      chatService.handleAbort(resolveHookTargetWindow(), {
        sessionId: command.sessionId.trim(),
      })
      return {
        requested: true,
      }
    },
    provideGuidance: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const messageId = command.id?.trim() || `hook-guidance:${randomUUID()}`
      const timestamp = Date.now()
      // 先完成可能跨异步边界的窗口解析，再把引导送入内核；这样送入内核到 renderer
      // 可见广播之间没有 await，注销无法把一条半完成的旧 Hook 引导留在内部队列。
      const { window: guidanceWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideGuidance(
        {
          sessionId,
          message: {
            messageId,
            timestamp,
            role: 'user',
            textBlocks: [command.message.trim()],
            toolCalls: [],
          },
        },
        authorization
      )
      authorization.assertCurrent()
      typedIpc.renderer.send(guidanceWindow.webContents, IpcChannel.Chat_HookProvideGuidance, {
        sessionId,
        messageId,
        message: command.message.trim(),
        timestamp,
      })
      return {
        delivered: true,
      }
    },
    provideInput: async (command, authorization) => {
      // 应答显式的 awaiting-input 等待点（等价前端输入框回答 agent 追问）。
      // 先聚焦让用户看到答案落入哪个会话，再把答案送进内核放行执行。
      await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideInput({
        sessionId: command.sessionId.trim(),
        answer: command.answer.trim(),
      })
      return { delivered: true }
    },
    focusSession: async (command, authorization) => {
      // 纯界面导航：把会话所在窗口带到前台并聚焦，不发消息、不改运行态。
      // 等 hook 桥就绪再发选中事件,否则冷启动窗口会静默丢事件(focus 报成功但界面没切)。
      const { surface, projectRoot } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      return { focused: true, surface, projectRoot: toOptional(projectRoot) }
    },
    captureWindow: async (command, authorization) => {
      // 截取会话所在窗口画面存 PNG，返回路径——外部驱动据此自证界面反馈。
      const { window } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      const image = await window.webContents.capturePage()
      authorization.assertCurrent()
      const outputDir = normalizeHookText(command.outputDir) ?? tmpdir()
      authorization.assertCurrent()
      const filePath = await writeWindowCaptureArtifact({
        outputDir,
        sessionId: command.sessionId,
        png: image.toPNG(),
      })
      authorization.assertCurrent()
      const size = image.getSize()
      return { captured: true, filePath, width: size.width, height: size.height }
    },
    showBrowserPreview: async (command, authorization) => {
      const showBrowserPreviewWindow = desktopActions.showBrowserPreviewWindow
      if (!showBrowserPreviewWindow) {
        throw new AppError('VALIDATION', 'Browser picture-in-picture window is unavailable.')
      }

      const sessionId = command.sessionId.trim()
      const browserScopeId = normalizeHookText(command.browserScopeId)
      const { window: ownerWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      const windowState = await showBrowserPreviewWindow({
        target: {
          sessionId,
          browserScopeId: toOptional(browserScopeId),
          title:
            normalizeHookText(command.title) ?? `Browser ${browserScopeId ?? sessionId}`,
          locale: command.locale === 'en-US' ? 'en-US' : 'zh-CN',
        },
        ownerWindow,
      })
      authorization.assertCurrent()
      return { opened: true, ...windowState }
    },
    getStatus: async (command) => ({
      snapshot: velarHookRuntime.listEvents({
        sessionId: command.sessionId.trim(),
        limit: 50,
      }),
    }),
    getTranscript: async (command) =>
      chatService.handleLoadSessionTranscript({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
      }),
    getDebug: async (command) =>
      chatService.handleLoadSessionDebug({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
        full: command.full,
      }),
    resolveConfirmation: async (command, authorization) => {
      // 复用前端「批准/拒绝」确认卡的同一条后端路径，让 hook 能 headless 放行工具确认流。
      // cardResults 等价前端点卡片动作按钮:proposal_review/scheduled-task 等「读卡结果
      // 决定语义」的工具,只有 approved 布尔会被判成退回(actionKind 缺失)。
      const allowedActionKinds = new Set([
        'acknowledge',
        'reject',
        'submit_input',
        'submit_form',
        'enable_prompt_features',
      ])
      const userActionCardResults = (command.cardResults ?? [])
        .filter((entry) => allowedActionKinds.has(entry.actionKind))
        .map((entry) => ({
          cardId: entry.cardId,
          actionKind: entry.actionKind as UserActionCardResult['actionKind'],
          approved: entry.approved,
          message: toOptional(normalizeHookText(entry.message)),
          values: entry.values,
        }))
      const sessionId = command.sessionId.trim()
      // 先让 renderer 重进 streaming 态,再放行 resume:UI 点按钮会自己 re-prime,hook 批准
      // 绕过 renderer,不补则批准后的恢复流被当迟到输入丢弃、不落 state store（见桥注释）。
      // 仅批准需要(拒绝会终止/非终止跳过,不产生后续恢复流)。fire-and-forget:re-prime 在
      // 恢复流的模型输出之前(有模型延迟)几乎必然先落地;waitBridgeReady 保事件不早于订阅。
      if (command.approved) {
        const { window } = await resolveAndFocusHookWindow(sessionId, {
          waitBridgeReady: true,
          assertCurrent: () => authorization.assertCurrent(),
        })
        authorization.assertCurrent()
        typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveConfirmation, {
          sessionId,
        })
      }
      authorization.assertCurrent()
      await chatService.handleResolveConfirmation({
        sessionId,
        approved: command.approved,
        rejectionMessage: toOptional(normalizeHookText(command.rejectionMessage)),
        userActionCardResults: !isEmpty(userActionCardResults) ? userActionCardResults : undefined,
      })
      return {
        resolved: true,
        approved: command.approved,
        cardResultCount: userActionCardResults.length,
      }
    },
    getRuntimeStatus: async (command) => {
      // KernelRuntimeStatus 是定型接口(无 index 签名),包成 Record 满足 adapter 返回类型。
      const status = await chatService.handleRuntimeStatus({
        sessionId: command.sessionId.trim(),
      })
      return { ...status }
    },
    waitForIdle: async (command, authorization) => {
      const status = await chatService.handleWaitForRuntimeIdle(
        {
          sessionId: command.sessionId.trim(),
          timeoutMs: command.timeoutMs,
        },
        authorization
      )
      return { ...status }
    },
    listSessions: async (command) =>
      chatService.handleListHookSessions({
        surface: command.surface,
        projectRoot: command.projectRoot,
      }),
    createScheduledTask: async (command) => {
      // 直通 ScheduledTaskService(与提案卡点确认走的 renderer IPC 同一服务):
      // 自驱测试/无人值守需要任务夹具,提案卡是 notice 无法 headless 点击。
      const task = scheduledTaskService.createTask({
        name: command.name.trim(),
        prompt: command.prompt.trim(),
        schedule: command.schedule,
        space: resolveWorkspaceSpaceKind(
          command.space,
          WorkspaceSpaceKind.System,
          'hook.create_scheduled_task.space'
        ),
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        browserUrl: toNullable(normalizeHookText(command.browserUrl)),
        provider: toNullable(command.config?.provider),
        model: toNullable(normalizeHookText(command.config?.model)),
        reasoningLevel: toNullable(command.config?.reasoningLevel),
        promptFeatures: command.config?.promptFeatures,
        goalMode: command.config?.goalMode,
        enabled: command.enabled ?? true,
      })
      return { created: true, taskId: task.id, name: task.name }
    },
    compactSession: async (command, authorization) => {
      // 上下文治理 v2：手动开一次 epoch，**就地在 main 进程做完**。
      //
      // v1 这里要把事件发给 renderer 再由 React 跑压缩循环——治理住在渲染层的那条路已下线，
      // 现在账本与治理器都在 main，绕窗口一圈只会引入一个"窗口没就绪就压不了"的假失败。
      // 语义与模型调 distill_context 一致：请求开一次 epoch，反空转/尾保护/达标即停一条不减。
      const sessionId = command.sessionId.trim()
      authorization.assertCurrent()
      const report = await Promise.resolve(contextGovernanceSessions.requestEpoch(sessionId))
      // 报告缺席 = 该会话还没编译过（没有账本）。这不是错误，是"没什么可压的"。
      if (!report) return { dispatched: true, sessionId, applied: false, reason: 'no-ledger' }

      return {
        dispatched: true,
        sessionId,
        applied: report.applied,
        epoch: report.epoch,
        savingPercent: report.savingPercent,
        beforePercent: report.beforePercent,
        afterPercent: report.afterPercent,
        trigger: report.trigger,
        skipReason: report.skipReason,
        reachedTarget: report.reachedTarget,
        migrationCount: report.migrationCount,
        byInstrument: report.byInstrument,
        // I2 分账（B2）：B3 测量电池按这块读接受/拒收/超时与 adaptive 判据取值 —— RQ3 的因变量
        // 全在这里，不透出来就只能靠事后翻 JSONL 反推。
        distill: report.distill,
        // 历次 epoch 摘要（B2）：**水位触发**的 epoch 不经任何 hook，报告只活在治理器内存里。
        // 只透出手动这一次，等于把三条实验臂里最常见的那类 epoch 变成盲区。
        recentEpochs: contextGovernanceSessions
          .epochReports(sessionId)
          .slice(-MaxHookEpochReports)
          .map(projectEpochReportForHook),
      }
    },
    armHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookArmHandoff, { sessionId })
      return { dispatched: true, sessionId }
    },
    resolveHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveHandoff, {
        sessionId,
        approved: command.approved,
      })
      return { dispatched: true, sessionId, approved: command.approved }
    },
    bridgePing: async (command, authorization) => {
      // 无副作用活性探测:向主窗口 renderer 桥发 ping(nonce),等 pong 往返。
      // 不建会话、不发消息、不聚焦窗口——取代 agent-lab 旧的「回一个字:好」send 探针
      // (那会在用户侧边栏留下探活会话垃圾)。ready 锁存抓不到 HMR 假死,往返才算数。
      const window = resolveHookTargetWindow()
      if (!window) return { alive: false, reason: 'no_window' }

      const nonce = `bridge-ping-${randomUUID()}`
      const timeoutMs = Math.min(Math.max(command.timeoutMs ?? 5_000, 500), 30_000)
      const startedAt = Date.now()
      // 先登记 waiter 再发事件,避免 pong 抢在登记前到达。
      const pongPromise = velarHookBridgePing.waitForPong(nonce, timeoutMs)
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookBridgePing, { nonce })
      const alive = await pongPromise
      authorization.assertCurrent()
      return {
        alive,
        roundTripMs: alive ? Date.now() - startedAt : null,
        timeoutMs,
      }
    },
  }
}

export { createDesktopHookSessionAdapters }
export type { DesktopHookSessionAdapters, DesktopHookSessionHandlerDependencies }
