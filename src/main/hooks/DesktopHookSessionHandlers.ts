import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'

import type { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import type { SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import type { ContextGovernanceSessionRegistry, GovernanceEpochReport } from '@velaros-ai/agent'
import { canonicalJsonStringify } from '@velaros-ai/agent'
import type { UserActionCardResult } from '@velaros-ai/agent/protocol'
import { isEmpty, optionalWhen, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { BrowserWindow } from 'electron'

import { IpcChannel, type VelarHookResolveConfirmationCommand } from '@velaros/ipc'

import { inferWorkspaceSpaceFromBindings } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { parseOptionalWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  resolveSpaceRuntimeAvailability,
  type SpaceRuntimeAvailability,
  type SpaceRuntimeGateProbes,
} from '@shared/capabilities/DesktopSpaceRuntimeGates'

import type { PeerCoordinationService } from '../chat/PeerCoordination'
import type { ChatService } from '../chat/Service'
import { typedIpc } from '../ipc/TypedIpc'
import { writeWindowCaptureArtifact } from '../storage/hooks/WindowCaptureArtifactStore'
import {
  type HeadlessCardActionGapReason,
  type HeadlessCardActionSelection,
  isDrivableCardActionKind,
  selectHeadlessCardAction,
} from '../tools/collections/builtin/UserActionCard'

import {
  type DesktopHookWindowRouter,
  normalizeHookText,
  settleHookWindowFrame,
} from './DesktopHookWindowRouting'
import { velarHookBridgePing } from './VelarHookBridgeReady'
import { velarHookTaskDelivery } from './VelarHookTaskDelivery'
import type { VelarHookCommandAdapters, VelarHookSendTargetInput } from './VelarHookCommandGateway'
import type { VelarHookGuideRelay } from './VelarHookGuideRelay'
import type { VelarHookRuntime } from './VelarHookRuntime'

/** `compact_session` 回传多少条历史 epoch 摘要（B3 只需要近况，全量在迁移事件 JSONL 里）。 */
const MaxHookEpochReports = 8

/** epoch 报告 → hook 可见的紧凑投影（丢掉 headless 用不上的绝对 token 与时刻字段）。 */
function projectEpochReportForHook(report: GovernanceEpochReport): Record<string, unknown> {
  return {
    epoch: report.epoch,
    applied: report.applied,
    trigger: report.trigger,
    // 记账口径随报告出门：同一本账本用不同密度/不同代跑出来的 before/after 不可比，
    // 离线重放与扫参必须能从报告本身读出用的是哪把尺子（审计 V9 / U34）。
    source: report.source,
    charsPerToken: report.charsPerToken,
    ledgerGeneration: report.ledgerGeneration,
    skipReason: report.skipReason,
    savingPercent: report.savingPercent,
    beforePercent: report.beforePercent,
    afterPercent: report.afterPercent,
    reachedTarget: report.reachedTarget,
    byInstrument: report.byInstrument,
    distill: report.distill,
  }
}

/** 当前挂起确认卡的决策投影；完整卡片由 runtime 暴露，这里只取补全动作所需字段。 */
type HookPendingCard = { id: string; blocking: boolean; actions: Array<{ kind: string }> }

/** 某张挂起卡这次没被代点，以及为什么——`cardResultCount=0` 的可读原因。 */
interface HookUncoveredCard {
  cardId: string
  reason: HeadlessCardActionGapReason
}

/** 本次解析最终交给内核的卡结果，以及它们从哪来、哪些卡没覆盖到。 */
interface HookCardResultResolution {
  results: UserActionCardResult[]
  source: 'explicit' | 'derived' | 'none'
  uncovered: HookUncoveredCard[]
}

/** 读当前挂起确认的卡面；没有挂起确认（或它压根不带卡）时为空数组。 */
async function readHookPendingCards(
  chatService: ChatService,
  sessionId: string
): Promise<HookPendingCard[]> {
  const status = await chatService.handleRuntimeStatus({ sessionId })
  return status.pendingConfirmation?.userActionCards ?? []
}

/**
 * 按挂起卡的**真实动作面**补一条与 approved 同向的无载荷结果。
 *
 * 补不出来的卡逐张记进 `uncovered`：调用方必须能分辨"这次确认压根没挂卡"与"挂了卡但没有
 * 一条同向的可代点动作 / 那条动作要用户填值"——三者在旧回执里长得一模一样（都是
 * `cardResultSource:'none'`）。可代点判据单源在 {@link selectHeadlessCardAction}。
 *
 * **只覆盖阻塞卡**：非阻塞卡是通知，产品侧也从不等它被点（渲染层的确认聚合只收 blocking），
 * 替它补一条结果等于凭空开启一张用户根本没碰过的卡上的能力。
 */
function deriveHookCardResults(
  cards: HookPendingCard[],
  approved: boolean
): { results: UserActionCardResult[]; uncovered: HookUncoveredCard[] } {
  const results: UserActionCardResult[] = []
  const uncovered: HookUncoveredCard[] = []
  for (const card of blockingHookCards(cards)) {
    const selection = selectHeadlessCardAction(
      card.actions.map((action) => action.kind),
      approved ? 'approve' : 'reject'
    )
    if (!selection.actionKind) {
      uncovered.push({ cardId: card.id, reason: selection.gapReason })
      continue
    }
    results.push({ cardId: card.id, actionKind: selection.actionKind, approved })
  }

  return { results, uncovered }
}

/** 调用方显式给的一条卡结果（`actionKind` 可省略，交给动作面解析）。 */
type HookExplicitCardResult = NonNullable<
  VelarHookResolveConfirmationCommand['cardResults']
>[number]

/**
 * 这次解析最终交给内核的卡结果，以及它从哪来。
 *
 * 优先级（刻意）：
 *  ① 调用方给了卡结果就照它走——显式意图永远优先；只有**省略动作 kind** 的条目才按该卡的真实
 *     动作面解析。命令行侧曾自己写死「批准→确认 / 拒绝→拒绝」这两条默认值，那是与本文件同一
 *     个病：卡型一变（插件卡的批准位是开启能力那条动作）默认值就指向一条卡上根本没有的按钮，
 *     而结果照样被内核收下。
 *  ② 没给就按挂起卡补一条同向的无载荷动作：不补的话「读卡结果决定语义」的卡（方案评审 /
 *     定时任务提案卡）会把 headless 的"批准"听成"拒绝"。
 *
 * **拒绝侧同样补**（曾在此加过"给了理由就不补"的第三条，已删）：那条例外是内核还把决策消息
 * 当二选一的年代加的保险；内核改成「卡结果与拒绝理由并存于同一信封」之后，例外反而把链路整条
 * 掐断——不补卡结果 → 信封不建 → 理由以裸字符串下发 → 方案评审拿不到逐卡理由，修订反馈落回
 * 硬编码兜底。
 *
 * 混合批（批一张、退一张）时每条的方向跟随**条目自己**的批准位，不是命令级的那个。
 */
function resolveHookCardResults(
  explicitEntries: LooseOptional<readonly HookExplicitCardResult[]>,
  pendingCards: HookPendingCard[],
  approved: boolean
): HookCardResultResolution {
  const entries = explicitEntries ?? []
  const actionKindsByCardId = new Map(
    pendingCards.map((card) => [
      card.id,
      card.actions.map((action) => action.kind),
    ])
  )
  const results: UserActionCardResult[] = []
  const uncovered: HookUncoveredCard[] = []
  for (const entry of entries) {
    const declared = normalizeHookText(entry.actionKind)
    const selection = declared
      ? selectExplicitCardAction(declared)
      : selectHeadlessCardAction(
          actionKindsByCardId.get(entry.cardId) ?? [],
          entry.approved ? 'approve' : 'reject'
        )
    if (!selection.actionKind) {
      uncovered.push({ cardId: entry.cardId, reason: selection.gapReason })
      continue
    }
    results.push({
      cardId: entry.cardId,
      actionKind: selection.actionKind,
      approved: entry.approved,
      message: toOptional(normalizeHookText(entry.message)),
      values: entry.values,
    })
  }
  if (!isEmpty(entries)) return { results, source: 'explicit', uncovered }

  const derived = deriveHookCardResults(pendingCards, approved)
  return {
    results: derived.results,
    source: isEmpty(derived.results) ? 'none' : 'derived',
    uncovered: derived.uncovered,
  }
}

/**
 * 调用方显式写死的 kind 一字不改地收下，未知 kind 记一笔而不是静默丢。
 *
 * 拦的是 `timeout` / `skip`：那是宿主替用户给出的收尾态，让外部代点等于伪造一句"用户超时了"。
 * 但**拦掉这件事必须出现在回执里**，否则调用方以为自己点上了。
 */
function selectExplicitCardAction(declaredKind: string): HeadlessCardActionSelection {
  return isDrivableCardActionKind(declaredKind)
    ? { actionKind: declaredKind, gapReason: null }
    : { actionKind: null, gapReason: 'no_matching_action' }
}

/** 真正等着被点的那些卡（阻塞卡）；非阻塞卡是通知，不是决策点。 */
function blockingHookCards(cards: HookPendingCard[]): HookPendingCard[] {
  return cards.filter((card) => card.blocking)
}

interface DesktopHookSessionHandlerDependencies {
  velarHookRuntime: VelarHookRuntime
  /** 治理会话登记处：`compact_session` 的落点（手动开一次 epoch）。 */
  contextGovernanceSessions: ContextGovernanceSessionRegistry
  chatService: ChatService
  scheduledTaskService: Nullable<ScheduledTaskService>
  windowRouter: DesktopHookWindowRouter
  desktopActions: SystemRuntimeDesktopActions
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
  /** 空间运行期门的真值来源（mod 装载报告 / 系统配置开关），装配层注入。 */
  spaceRuntimeGateProbes: SpaceRuntimeGateProbes
  /** 同组会话横向协调（组内消息 / 申请多开会话）。 */
  peerCoordination: PeerCoordinationService
  /** 引导气泡通道：HTTP 路径唯一可用的「问用户一句并等回答」机制，用作 spawn 的批准门。 */
  guideRelay: VelarHookGuideRelay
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
    spaceRuntimeGateProbes,
    peerCoordination,
    guideRelay,
  } = deps
  const resolveAndFocusHookWindow = windowRouter.resolveAndFocusHookWindow.bind(windowRouter)

  /**
   * HTTP 路径的 spawn 批准门：推一张带「批准 / 不用」两个选项的引导气泡，挂起等应答。
   *
   * 为什么不是确认卡：确认卡（`ctx.approval`）绑在一次**工具执行**上，而走到这里的调用方是
   * 外部引擎成员——它没有 Velar 工具，也就没有那个上下文。引导气泡是这条路径上唯一能「问用户
   * 一句并等回答」的机制。Velar 原生成员走工具路径，用的是正式确认卡（见 Peers.tool.ts）。
   *
   * 超时按**未批准**收尾：新开一条会话是持久副作用，"没人应答"绝不能等价于"可以开"。
   */
  const requestSpawnApprovalViaGuide = async (input: {
    title: string
    body: string
    timeoutMs: number
  }): Promise<{ approved: boolean; reason: Nullable<string> }> => {
    const window = resolveHookTargetWindow()
    if (!window) return { approved: false, reason: '主窗口不可用，无法向用户征求批准。' }

    const bubbleId = `peer-spawn-approval:${randomUUID()}`
    guideRelay.register(bubbleId)
    typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
      kind: 'show',
      bubbleId,
      bubble: {
        title: input.title,
        body: input.body,
        options: [
          { id: 'approve', label: '批准，新开一条' },
          { id: 'decline', label: '不用' },
        ],
      },
    })

    const result = await guideRelay.waitForResult(bubbleId, input.timeoutMs)
    guideRelay.clear()
    typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, { kind: 'hide' })

    if (!result) return { approved: false, reason: '等待用户批准超时。' }
    if (result.optionId === 'approve') return { approved: true, reason: null }
    return { approved: false, reason: '用户拒绝了新开会话。' }
  }

  /**
   * 这条 send 最终落在哪个空间、那个空间此刻能不能干活。
   *
   * 空间优先级 = 已存在会话自己的空间 > 调用方给的 `--space` > **按绑定参数反推**。前两者的
   * 顺序不能反：`--space` 按产品契约**只对新建生效**，对已存在会话是被忽略的——照 `--space`
   * 判门会得出一个与实际执行无关的结论（既漏拦也误拦）。
   *
   * 第三档必须是反推而不是"回落 system"：最常用的隐式路径
   * `send --session <新id> --workspace-root <dir>` 建出来的是 project 会话，回落 system 会让回执
   * 里的 `space` 变成一个**错的结论**，而 headless 手册正教人拿它当判据。反推规则与渲染层建会话
   * 走同一个 `inferWorkspaceSpaceFromBindings`（注册表单源），两边不再各写一份。
   *
   * 网关的门与 send 回执共用这一个函数：两处各写一遍就会出现"拦的条件"与"报的结论"分家。
   */
  const resolveSendTargetAvailability = async (
    input: VelarHookSendTargetInput
  ): Promise<SpaceRuntimeAvailability> =>
    resolveSpaceRuntimeAvailability(
      (await chatService.resolveHookSessionSpace(input.sessionId)) ??
        parseOptionalWorkspaceSpaceKind(input.requestedSpace, 'hook.send_task.space') ??
        inferWorkspaceSpaceFromBindings(input),
      spaceRuntimeGateProbes
    )

  return {
    resolveSendTargetSpaceAvailability: (input) => resolveSendTargetAvailability(input),
    sendTask: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      // 生效空间随回执一起交出去（网关的门已经放行过一次，这里是把结论说给调用方听）。
      // 只回 accepted:true 的年代，"这条消息落进哪个空间、那个空间此刻开着吗"要事后去
      // debug 里数 enabledToolCategories 才知道——而驱动方没有理由知道该去数。
      const spaceAvailability = await resolveSendTargetAvailability({
        sessionId,
        requestedSpace: command.space,
        workspaceRoot: normalizeHookText(command.workspaceRoot),
        browserSiteUrl: normalizeHookText(command.browserSiteUrl),
      })
      authorization.assertCurrent()
      // 窗口先行推广到 send（不只 start）：每次 hook 发消息都把主窗口带到前台并聚焦，
      // 用户能看到每一步操作，而不只是首次。
      const { window, surface } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })

      // 图片输入透传:只留合法项(有 base64 数据 + image/ 媒体类型),上限 4 张防滥用。
      const imageAttachments = (command.imageAttachments ?? [])
        .filter((item) => !!item?.data?.trim() && item.mediaType?.startsWith('image/'))
        .slice(0, 4)

      const commandId = command.id?.trim() || `hook:${randomUUID()}`
      const task = {
        sessionId,
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        space: toOptional(command.space),
        folderId: toOptional(normalizeHookText(command.folderId)),
        browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
        engineId: toOptional(command.engineId),
        messageId: commandId,
        message: command.message.trim(),
        config: toOptional(command.config),
        imageAttachments: isEmpty(imageAttachments) ? undefined : imageAttachments,
      }
      await velarHookTaskDelivery.deliver({
        commandId,
        sessionId,
        fingerprint: createHash('sha256').update(canonicalJsonStringify({
          ...task,
          // CLI 每次读取同一张图片会生成新的 UI attachment id；内容一致仍是同一逻辑任务。
          imageAttachments: imageAttachments.map((image) => ({
            kind: image.kind,
            filename: image.filename,
            mediaType: image.mediaType,
            data: image.data,
            size: image.size,
          })),
        })).digest('hex'),
        sender: window.webContents,
        authorization,
        dispatch: (hookSubmission) => typedIpc.renderer.send(
          window.webContents,
          IpcChannel.Chat_HookSendTask,
          { ...task, timestamp: Date.now(), hookSubmission }
        ),
      })
      return {
        accepted: true,
        commandId,
        messageId: commandId,
        sessionId,
        surface,
        windowFocused: true,
        /** 这条消息实际落在哪个空间（已存在会话按自己的空间跑，`--space` 被忽略）。 */
        space: spaceAvailability.space,
        /** 该空间此刻可不可用；门已放行故恒 available:true，字段在则证明门跑过。 */
        spaceAvailability,
      }
    },
    abortSession: async (command) => {
      // 等结果再回：`requested:true` 只说明"发出去了"，而中止最常见的失败是**根本没有在跑的
      // 执行**（打错会话 / 早就结束了）。驱动方靠 aborted 分辨"真停下了"与"什么都没发生"。
      // reason 不进内核（包契约只收 sessionId），落进 hook 事件账供事后追溯。
      const outcome = await chatService.handleAbortAndReport(resolveHookTargetWindow(), {
        sessionId: command.sessionId.trim(),
        reason: normalizeHookText(command.reason),
      })
      return {
        requested: true,
        ...outcome,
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
      const { surface } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      return { focused: true, surface }
    },
    captureWindow: async (command, authorization) => {
      // 截主窗口画面存 PNG，返回路径——外部驱动据此自证界面反馈。
      //
      // sessionId 省略 = **拍当前界面**：不聚焦、不选会话。窗口先行会无条件把主窗口拉回
      // `#/chat`（DesktopHookWindowRouting 的选中通知 → renderer 改 hash），所以带会话截图
      // 永远拍不到设置/插件市场/任务/归档页——navigate 之后的"改了→看一眼"闭环必须走这条无
      // 会话路径。
      const sessionId = normalizeHookText(command.sessionId)
      const window = sessionId
        ? (
            await resolveAndFocusHookWindow(sessionId, {
              assertCurrent: () => authorization.assertCurrent(),
            })
          ).window
        : resolveHookTargetWindow()
      if (!window) {
        throw new AppError('VALIDATION', 'No Velar window is available to capture.')
      }
      authorization.assertCurrent()
      // 界面落定屏障：界面指令（会话选中 / navigate 改 hash）都是 fire-and-forget + 异步 React
      // 渲染，紧跟着 capturePage 会拍到**切换前**那一帧。
      //
      // **无条件做，不按有没有 --session 分叉**：省略 --session 恰恰是控制面自证的那条路径
      // （带了会把主窗口拉回聊天页），而 navigate 只 await 到"hash 赋值返回"，React 提交与
      // 设置页懒 chunk 都在后面。上一轮把屏障挂在 `if (sessionId)` 里，等于只给不需要它的
      // 那半边装了屏障。桥不活时 ping 2s 超时后照常拍，不阻断截图。
      await settleHookWindowFrame(window)
      authorization.assertCurrent()
      const image = await window.webContents.capturePage()
      authorization.assertCurrent()
      const outputDir = normalizeHookText(command.outputDir) ?? tmpdir()
      authorization.assertCurrent()
      const filePath = await writeWindowCaptureArtifact({
        outputDir,
        sessionId: sessionId ?? 'window',
        png: image.toPNG(),
      })
      authorization.assertCurrent()
      const size = image.getSize()
      return {
        captured: true,
        filePath,
        width: size.width,
        height: size.height,
        focusedSession: toNullable(sessionId),
      }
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
          title: normalizeHookText(command.title) ?? `Browser ${browserScopeId ?? sessionId}`,
          locale: command.locale === 'en-US' ? 'en-US' : 'zh-CN',
        },
        ownerWindow,
      })
      authorization.assertCurrent()
      // 取帧可行性必须随命令返回：`opened:true` 只说明窗口开出来了，而观察窗最常见的结局是
      // 「窗口在、永远不出帧」（默认 webview 模式）。那句终态文案只渲染在预览窗内部，而预览窗
      // **不可能被 hook 截图**（目标窗口判定显式排除 browser-preview），所以 headless 除了这里
      // 没有第二个地方能知道自己等的是不是一个不可能出现的帧。
      return {
        opened: true,
        ...windowState,
        frameSource: chatService.describeBrowserPreviewFrameSource(),
      }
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
      const sessionId = command.sessionId.trim()
      const rejectionMessage = toOptional(normalizeHookText(command.rejectionMessage))
      // 挂起卡的真实动作面：缺席补全与「显式结果省略 actionKind」都读它，取一次共用。
      const pendingCards = await readHookPendingCards(chatService, sessionId)
      authorization.assertCurrent()
      const resolution = resolveHookCardResults(command.cardResults, pendingCards, command.approved)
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
        rejectionMessage,
        userActionCardResults: optionalWhen(!isEmpty(resolution.results), resolution.results),
      })
      return {
        resolved: true,
        approved: command.approved,
        cardResultCount: resolution.results.length,
        cardResultSource: resolution.source,
        /**
         * 本次挂起确认里**等着被点**的卡数（0 = 无卡确认，如权限闸 / 危险命令闸）。
         *
         * 只数阻塞卡：非阻塞卡是通知，产品侧也不等它，数进来会让"为什么没补出结果"变成一个
         * 假问题。派生路径上恒有 `pendingCardCount = cardResultCount + uncoveredCards.length`。
         */
        pendingCardCount: blockingHookCards(pendingCards).length,
        /**
         * 挂了卡却没被代点的那些，逐张带原因。
         *
         * 这是 `cardResultSource:'none'` 的**可读解释**：光看 'none' 分不出"这次确认没有卡"
         * 与"卡在，但没有一条同向的可代点动作 / 那条动作要用户填值"。后者需要调用方补
         * `--card` / `--card-values`，前者什么都不用做。
         */
        uncoveredCards: resolution.uncovered,
        /**
         * 拒绝理由到底有没有随这次解析交出去。
         *
         * 三条通路都到得了模型：有卡结果 = 信封（逐卡 message 缺席时由信封级 rejectionMessage
         * 兜底）；有卡但补不出结果 = 裸字符串，由读卡工具经
         * `readConfirmationRejectionMessage` 交给模型；无卡的终止型确认 = 随
         * `EXECUTION_DENIED` 的错误消息下发。
         */
        rejectionMessageSent: !!rejectionMessage,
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
          startupGraceMs: command.startupGraceMs,
        },
        authorization
      )
      return { ...status }
    },
    listSessions: async () => chatService.handleListHookSessions(),
    createScheduledTask: async (command) => {
      if (!scheduledTaskService)
        throw new AppError('UNAVAILABLE', '定时任务 Mod 未安装，无法创建定时任务。')
      // 直通 ScheduledTaskService(与提案卡点确认走的 renderer IPC 同一服务):
      // 自驱测试/无人值守需要任务夹具,提案卡是 notice 无法 headless 点击。
      const task = scheduledTaskService.createTask({
        name: command.name.trim(),
        prompt: command.prompt.trim(),
        schedule: command.schedule,
        // 缺席就**交给服务层按绑定参数反推**，不在这里回落 system：以前这里一律回落，于是
        // `schedule-create --workspace-root <dir>`（不带 --space）建出来的是一条带项目根的
        // System 任务——工具档按 System 发，模型手上不会出现 Project Mod 工具。
        space: parseOptionalWorkspaceSpaceKind(command.space, 'hook.create_scheduled_task.space'),
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        browserUrl: toNullable(normalizeHookText(command.browserUrl)),
        provider: toNullable(command.config?.provider),
        model: toNullable(normalizeHookText(command.config?.model)),
        reasoningLevel: toNullable(command.config?.reasoningLevel),
        promptFeatures: command.config?.promptFeatures,
        executionModes: command.config?.executionModes,
        enabled: command.enabled ?? true,
      })
      return { created: true, taskId: task.id, name: task.name }
    },
    compactSession: async (command, authorization) => {
      // 上下文治理 v2：手动开一次 epoch，**就地在 main 进程做完**。
      //
      // v1 这里要把事件发给 renderer 再由 React 跑压缩循环——治理住在渲染层的那条路已下线，
      // 现在账本与治理器都在 main，绕窗口一圈只会引入一个"窗口没就绪就压不了"的假失败。
      // 语义与模型调 context:distill 一致：请求开一次 epoch，反空转/尾保护/达标即停一条不减。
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
    // ── 同伴面：同组会话之间的横向协调 ──────────────────────────────────────
    // 三条命令都**不聚焦窗口**：同伴协调是会话之间的事，一次协调抢一次焦点会让用户
    // 没法在任何一条会话里安静工作（`send_task` 会聚焦，是因为那条路径假设有人正盯着看）。
    listPeers: async (command) => ({
      ...(await peerCoordination.listPeers(command.sessionId.trim())),
    }),
    sendPeerMessage: async (command, authorization) => {
      const data = await peerCoordination.sendPeerMessage({
        fromSessionId: command.sessionId.trim(),
        toSessionId: command.toSessionId.trim(),
        message: command.message.trim(),
      })
      authorization.assertCurrent()
      return { ...data }
    },
    spawnMember: async (command, authorization) => {
      const data = await peerCoordination.spawnMember({
        fromSessionId: command.sessionId.trim(),
        purpose: command.purpose.trim(),
        initialTask: command.initialTask.trim(),
        timeoutMs: command.timeoutMs,
        requestApproval: requestSpawnApprovalViaGuide,
      })
      authorization.assertCurrent()
      return { ...data }
    },
  }
}

export { createDesktopHookSessionAdapters }
