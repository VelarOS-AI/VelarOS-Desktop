import { randomUUID } from 'node:crypto'

import { ENGINE_DESCRIPTORS } from '@agent-engines/main/runtime'
import { isBoolean, isNonBlankString, isPlainObject, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { VelarHookCommand } from '@velaros/ipc'
import {
  isSettingsTabRouteId,
  isVelarHookLocalCommandKind,
  SettingsTabRouteIds,
  type VelarHookCommandResult,
  type VelarHookEventKind,
} from '@velaros/ipc'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { SpaceRuntimeAvailability } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import { isVelarToolFreeSpace } from '@shared/capabilities/DesktopToolSpacePolicy'

import type { CloudSessionAccess, CloudSessionLease } from '../account/CloudSessionAccess'
import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { isUnattendedRunSupportedSpace } from '../agent/unattended/UnattendedTaskToolPolicy'

import type { VelarHookRuntime } from './VelarHookRuntime'

type VelarHookCommandAdapter<Kind extends VelarHookCommand['kind']> = (
  command: Extract<VelarHookCommand, { kind: Kind }>,
  authorization: CloudSessionLease
) => Promise<Record<string, unknown>>

/** 判定「这条 send 落在哪个空间」所需的全部输入（会话身份 + 显式空间 + 绑定参数）。 */
interface VelarHookSendTargetInput {
  sessionId: string
  requestedSpace: LooseOptional<string>
  workspaceRoot: LooseOptional<string>
  browserSiteUrl: LooseOptional<string>
}

interface VelarHookCommandAdapters {
  sendTask: VelarHookCommandAdapter<'send_task'>
  abortSession: VelarHookCommandAdapter<'abort_session'>
  provideGuidance: VelarHookCommandAdapter<'provide_guidance'>
  provideInput: VelarHookCommandAdapter<'provide_input'>
  focusSession: VelarHookCommandAdapter<'focus_session'>
  captureWindow: VelarHookCommandAdapter<'capture_window'>
  showBrowserPreview: VelarHookCommandAdapter<'show_browser_preview'>
  getStatus: VelarHookCommandAdapter<'get_status'>
  getTranscript: VelarHookCommandAdapter<'get_transcript'>
  getDebug: VelarHookCommandAdapter<'get_debug'>
  resolveConfirmation: VelarHookCommandAdapter<'resolve_confirmation'>
  getRuntimeStatus: VelarHookCommandAdapter<'get_runtime_status'>
  waitForIdle: VelarHookCommandAdapter<'wait_for_idle'>
  listSessions: VelarHookCommandAdapter<'list_sessions'>
  governanceOp: VelarHookCommandAdapter<'governance_op'>
  armHandoff: VelarHookCommandAdapter<'arm_handoff'>
  resolveHandoff: VelarHookCommandAdapter<'resolve_handoff'>
  createScheduledTask: VelarHookCommandAdapter<'create_scheduled_task'>
  pluginOp: VelarHookCommandAdapter<'plugin_op'>
  modOp: VelarHookCommandAdapter<'mod_op'>
  navigatePage: VelarHookCommandAdapter<'navigate_page'>
  configOp: VelarHookCommandAdapter<'config_op'>
  guideOp: VelarHookCommandAdapter<'guide_op'>
  bridgePing: VelarHookCommandAdapter<'bridge_ping'>
  listPeers: VelarHookCommandAdapter<'list_peers'>
  sendPeerMessage: VelarHookCommandAdapter<'send_peer_message'>
  spawnMember: VelarHookCommandAdapter<'spawn_member'>
  /** 把传入 id（可能是 folder 或成员 id）解析到「成员（工作区）会话 id」，统一 send/读/控的寻址。 */
  resolveSessionId: (rawSessionId: string) => Promise<{ sessionId: string; found: boolean }>
  /**
   * 「这条 send 最终落到的空间，此刻能不能真的干活」。
   *
   * 生效空间由**已存在会话自己的空间**、调用方给的 `space`、以及绑定参数反推共同决定
   * （后两者只对新建生效），判定则读该空间 descriptor 声明的运行期门——网关自己不认识
   * 任何具体门控空间。绑定参数必须一起传：不传就只能回落 system，而那是个错的结论（见实现）。
   */
  resolveSendTargetSpaceAvailability: (
    input: VelarHookSendTargetInput
  ) => Promise<SpaceRuntimeAvailability>
}

class VelarHookCommandGateway {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly adapters: VelarHookCommandAdapters,
    private readonly sessionAccess: Pick<CloudSessionAccess, 'createLease'> = cloudSessionAccess
  ) {}

  /**
   * 纯本地命令的空票据。
   *
   * 同伴面（组内消息 / 申请多开会话）不出网也不碰云端资源，不该因为未登录或断网而失联——
   * 那正是同组会话最需要互相打招呼的时候。豁免闭集单源在契约里（`VelarHookLocalCommandKinds`），
   * 网关不自己抄一份：抄出来的名单不会跟着契约长，而漏抄的表现是「登录后能用、登出就静默失联」。
   */
  private static readonly LocalLease: CloudSessionLease = Object.freeze({
    assertCurrent: (): void => {},
  })

  private resolveAuthorization(command: VelarHookCommand): CloudSessionLease {
    if (isVelarHookLocalCommandKind(command.kind)) return VelarHookCommandGateway.LocalLease
    return this.sessionAccess.createLease()
  }

  public async execute(
    command: VelarHookCommand,
    explicitAuthorization?: CloudSessionLease
  ): Promise<VelarHookCommandResult> {
    const authorization = explicitAuthorization ?? this.resolveAuthorization(command)
    authorization.assertCurrent()
    const commandId = this.normalizeCommandId(command.id)
    const validationError = this.validateCommand(command)
    if (validationError) {
      this.recordCommandEvent('command.received', command, commandId)
      this.recordCommandEvent('command.rejected', command, commandId, {
        error: validationError,
      })
      return {
        ok: false,
        commandId,
        kind: command.kind,
        status: 'rejected',
        error: validationError,
      }
    }

    // 统一寻址：把 folder/成员 id 解析到成员 id，用解析后的 command 记录事件 + 派发，
    // 让命令生命周期事件与 agent 执行事件落在同一成员 id 下（修复事件流被拆成两半）。
    const resolved = await this.resolveCommandSession(command)
    authorization.assertCurrent()
    const resolvedCommand = {
      ...command,
      id: commandId,
      sessionId: resolved.sessionId,
    } as VelarHookCommand

    this.recordCommandEvent('command.received', resolvedCommand, commandId)

    // 能力门排在形状校验**之后、派发之前**：它要等寻址结果才知道生效空间是哪个。
    // 判在这里而不是 handler 里，是为了让"空间关着"与"参数非法"走同一条 rejected 出口
    // ——调用方看到的都是带 code 的结构化拒绝，而不是一个 ok:true 的空壳会话。
    const gateRejection = await this.rejectClosedSpaceRuntimeGate(resolvedCommand)
    authorization.assertCurrent()
    if (gateRejection) {
      this.recordCommandEvent('command.rejected', resolvedCommand, commandId, {
        error: gateRejection,
      })
      return {
        ok: false,
        commandId,
        kind: resolvedCommand.kind,
        status: 'rejected',
        error: gateRejection.error,
        // 结构化补救随拒绝一起给：驱动方可以直接照 remedy.command 自愈，不必解析人读文案。
        data: {
          spaceAvailability: gateRejection.availability,
          resolvedSessionId: resolved.sessionId,
          sessionFound: resolved.found,
        },
      }
    }

    this.recordCommandEvent('command.accepted', resolvedCommand, commandId)

    try {
      authorization.assertCurrent()
      const data = await this.dispatch(resolvedCommand, authorization)
      authorization.assertCurrent()
      const enriched =
        resolvedCommand.kind === 'list_sessions' ||
        resolvedCommand.kind === 'plugin_op' ||
        resolvedCommand.kind === 'bridge_ping'
          ? data
          : { ...data, resolvedSessionId: resolved.sessionId, sessionFound: resolved.found }
      this.recordCommandEvent('command.completed', resolvedCommand, commandId, { result: enriched })
      return {
        ok: true,
        commandId,
        kind: resolvedCommand.kind,
        status: 'completed',
        data: enriched,
      }
    } catch (error) {
      const normalized = this.normalizeError(error)
      this.recordCommandEvent('command.failed', resolvedCommand, commandId, { error: normalized })
      if (error instanceof AppError && error.code === 'AUTH') throw error
      return {
        ok: false,
        commandId,
        kind: resolvedCommand.kind,
        status: 'failed',
        error: normalized,
      }
    }
  }

  /** 无会话控制命令无需解析；其余命令把 folder/成员 id 解析到成员 id。 */
  private async resolveCommandSession(
    command: VelarHookCommand
  ): Promise<{ sessionId: string; found: boolean }> {
    if (
      command.kind === 'list_sessions' ||
      command.kind === 'plugin_op' ||
      command.kind === 'mod_op' ||
      command.kind === 'navigate_page' ||
      command.kind === 'config_op' ||
      command.kind === 'guide_op' ||
      command.kind === 'bridge_ping' ||
      !this.isNonBlank(command.sessionId)
    )
      return { sessionId: (command.sessionId ?? '').trim(), found: true }
    return this.adapters.resolveSessionId(command.sessionId.trim())
  }

  /**
   * 空间**运行期**能力门：目标空间此刻的工具档 / 执行体真的开着吗？
   *
   * 与 {@link validateSendTaskExecutionTarget} 分工明确：那个校验的是「参数形状对不对」
   * （静态、同步、只看命令本身），这个校验的是「能力此刻开没开」（动态、要问运行时）。
   * 只补齐前者时，关闭运行门的空间仍会返回 ok:true，跑完得到一段
   * 看起来像在干活、但 allowedTools 为空的自然语言——静默成功比报错危险
   * 得多，因为驱动方会拿着错的结论继续往下跑。
   *
   * 判据来自 descriptor 的 `runtimeGate` 声明（见 `DesktopSpaceRuntimeGates`），所以这里
   * **没有**空间闭集：新增受门控的空间只要在注册表里声明归谁管，这道门自动罩住它。给
   * 为每个具体空间各写一个 `if` 是反复踩过的病根——抄出来的闭集不会跟着注册表长。
   */
  private async rejectClosedSpaceRuntimeGate(
    command: VelarHookCommand
  ): Promise<
    Nullable<{ error: { code: string; message: string }; availability: SpaceRuntimeAvailability }>
  > {
    // 只罩 send_task：它是唯一能"凭空造出一条会话"的命令，也就是唯一能造出砖的命令。
    // 读/控命令对着一个关着门的空间是无害的（正好用来诊断），拦了反而挡住排查。
    if (command.kind !== 'send_task') return null

    const availability = await this.adapters.resolveSendTargetSpaceAvailability({
      sessionId: (command.sessionId ?? '').trim(),
      requestedSpace: command.space,
      workspaceRoot: command.workspaceRoot,
      browserSiteUrl: command.browserSiteUrl,
    })
    if (availability.available) return null

    const remedy = availability.remedy
    return {
      availability,
      error: {
        code: 'SPACE_UNAVAILABLE',
        message: [
          `space "${availability.space}" is not usable right now: ${availability.reason ?? 'gated'}`,
          remedy ? `Enable it: ${remedy.command}` : null,
          // 界面轴缺席 = 这道门在出厂形态下**没有**可达的界面入口（见 SpaceRuntimeGateRemedy）。
          // 这一行随之整条不出现，而不是打印一个 null 让调用方去导航一条死路。
          remedy?.settingsPath && remedy.settingsCommand
            ? `Or in the UI: ${remedy.settingsPath} (${remedy.settingsCommand})`
            : null,
          'Sending anyway would create a session that looks fine and never actually runs.',
        ]
          .filter((line) => !!line)
          .join('\n'),
      },
    }
  }

  private dispatch(
    command: VelarHookCommand,
    authorization: CloudSessionLease
  ): Promise<Record<string, unknown>> {
    switch (command.kind) {
      case 'send_task':
        return this.adapters.sendTask(command, authorization)
      case 'start_workbench_session':
        return Promise.reject(
          new AppError(
            'VALIDATION',
            'VelarOS Desktop does not host Workbench sessions. Launch the independent VelarOS Workbench application.'
          )
        )
      case 'abort_session':
        return this.adapters.abortSession(command, authorization)
      case 'provide_guidance':
        return this.adapters.provideGuidance(command, authorization)
      case 'provide_input':
        return this.adapters.provideInput(command, authorization)
      case 'focus_session':
        return this.adapters.focusSession(command, authorization)
      case 'capture_window':
        return this.adapters.captureWindow(command, authorization)
      case 'show_browser_preview':
        return this.adapters.showBrowserPreview(command, authorization)
      case 'get_status':
        return this.adapters.getStatus(command, authorization)
      case 'get_transcript':
        return this.adapters.getTranscript(command, authorization)
      case 'get_debug':
        return this.adapters.getDebug(command, authorization)
      case 'resolve_confirmation':
        return this.adapters.resolveConfirmation(command, authorization)
      case 'get_runtime_status':
        return this.adapters.getRuntimeStatus(command, authorization)
      case 'wait_for_idle':
        return this.adapters.waitForIdle(command, authorization)
      case 'list_sessions':
        return this.adapters.listSessions(command, authorization)
      case 'governance_op':
        return this.adapters.governanceOp(command, authorization)
      case 'arm_handoff':
        return this.adapters.armHandoff(command, authorization)
      case 'resolve_handoff':
        return this.adapters.resolveHandoff(command, authorization)
      case 'create_scheduled_task':
        return this.adapters.createScheduledTask(command, authorization)
      case 'plugin_op':
        return this.adapters.pluginOp(command, authorization)
      case 'mod_op':
        return this.adapters.modOp(command, authorization)
      case 'navigate_page':
        return this.adapters.navigatePage(command, authorization)
      case 'config_op':
        return this.adapters.configOp(command, authorization)
      case 'guide_op':
        return this.adapters.guideOp(command, authorization)
      case 'bridge_ping':
        return this.adapters.bridgePing(command, authorization)
      case 'list_peers':
        return this.adapters.listPeers(command, authorization)
      case 'send_peer_message':
        return this.adapters.sendPeerMessage(command, authorization)
      case 'spawn_member':
        return this.adapters.spawnMember(command, authorization)
    }
  }

  private validateCommand(command: VelarHookCommand): Nullable<{ code: string; message: string }> {
    // plugin_op 是插件运维命令,无需 sessionId;op 取值与目标插件 id 在边界校验。
    if (command.kind === 'plugin_op') {
      if (command.op !== 'list' && command.op !== 'install' && command.op !== 'set_enabled')
        return { code: 'INVALID_OP', message: 'op must be list, install or set_enabled.' }
      if (command.op !== 'list' && !this.isNonBlank(command.pluginId))
        return {
          code: 'INVALID_PLUGIN_ID',
          message: 'pluginId is required for install/set_enabled.',
        }
      return null
    }

    if (command.kind === 'mod_op') {
      if (command.op !== 'list' && command.op !== 'set_enabled')
        return { code: 'INVALID_OP', message: 'op must be list or set_enabled.' }
      if (command.op === 'set_enabled' && !this.isNonBlank(command.modId))
        return { code: 'INVALID_MOD_ID', message: 'modId is required for set_enabled.' }
      if (command.op === 'set_enabled' && !isBoolean(command.enabled))
        return { code: 'INVALID_ENABLED', message: 'enabled must be a boolean.' }
      return null
    }

    // navigate_page / config_op / guide_op 是应用控制面命令，无需 sessionId。
    if (command.kind === 'navigate_page') {
      const validPages = ['chat', 'tasks', 'archive', 'profile', 'token-usage', 'mods', 'settings']
      if (!validPages.includes(command.page))
        return { code: 'INVALID_PAGE', message: `page must be one of: ${validPages.join(', ')}.` }
      if (isPresent(command.settingsTab) && command.page !== 'settings')
        return { code: 'INVALID_TAB', message: 'settingsTab is only valid with page=settings.' }
      // tab 此前**零校验**原样透传：拼错一个名字，渲染层静默不切、命令照回 navigated:true。
      // 闭集读路由契约单源（`@velaros/ipc`），不在网关抄一份 tab 清单。
      if (isPresent(command.settingsTab) && !isSettingsTabRouteId(command.settingsTab))
        return {
          code: 'INVALID_TAB',
          message: `unknown settingsTab "${String(command.settingsTab)}". Known tabs: ${SettingsTabRouteIds.join(', ')}.`,
        }
      return null
    }

    if (command.kind === 'config_op') {
      if (command.op !== 'get' && command.op !== 'patch')
        return { code: 'INVALID_OP', message: 'op must be get or patch.' }
      if (command.key !== 'chat' && command.key !== 'system')
        return { code: 'INVALID_KEY', message: 'key must be chat or system.' }
      if (command.op === 'patch' && !isPlainObject(command.patch))
        return { code: 'INVALID_PATCH', message: 'patch object is required for op=patch.' }
      return null
    }

    // governance_op 是治理实验臂控制命令，sessionId 可选（给了就走统一寻址，读该会话的 epoch 账）。
    // 预设名的合法性由 handler 对 ContextGovernancePresets 单源核对——臂名单住在 agent 包，
    // 在网关复制一份必然漂移，而漂移的表现是"切了个不存在的臂却没人报错"。
    if (command.kind === 'governance_op') {
      if (command.op !== 'status' && command.op !== 'set_arm' && command.op !== 'reset')
        return { code: 'INVALID_OP', message: 'op must be status, set_arm or reset.' }
      if (command.op === 'set_arm' && !this.isNonBlank(command.arm))
        return { code: 'INVALID_ARM', message: 'arm is required for op=set_arm.' }
      if (isPresent(command.overrides) && !isPlainObject(command.overrides))
        return { code: 'INVALID_OVERRIDES', message: 'overrides must be an object.' }
      return null
    }

    if (command.kind === 'guide_op') {
      if (command.op !== 'show' && command.op !== 'hide' && command.op !== 'wait_result')
        return { code: 'INVALID_OP', message: 'op must be show, hide or wait_result.' }
      if (command.op === 'show') {
        if (!isPlainObject(command.bubble))
          return { code: 'INVALID_BUBBLE', message: 'bubble is required for op=show.' }
        if (!this.isNonBlank(command.bubble.title) || !this.isNonBlank(command.bubble.body))
          return { code: 'INVALID_BUBBLE', message: 'bubble.title and bubble.body are required.' }
        const options = command.bubble.options ?? []
        if (
          options.some((option) => !this.isNonBlank(option?.id) || !this.isNonBlank(option?.label))
        )
          return {
            code: 'INVALID_OPTIONS',
            message: 'each option requires non-blank id and label.',
          }
        if (options.length > 6)
          return { code: 'INVALID_OPTIONS', message: 'at most 6 options per bubble.' }
      }
      return null
    }

    // bridge_ping 是无副作用活性探测，无需 sessionId、无必填参数。
    if (command.kind === 'bridge_ping') return null

    // 协议枚举暂时保留，便于旧客户端得到确定错误；Desktop 不得把它伪装成聊天项目会话。
    if (command.kind === 'start_workbench_session')
      return {
        code: 'UNSUPPORTED_PRODUCT',
        message:
          'VelarOS Desktop does not host Workbench sessions. Launch the independent VelarOS Workbench application.',
      }

    // list_sessions 是会话发现命令，无需 sessionId，也没有过滤参数（Desktop 只有一个会话面）。
    if (command.kind === 'list_sessions') return null

    if (command.kind === 'create_scheduled_task') {
      if (!this.isNonBlank(command.name))
        return { code: 'INVALID_NAME', message: 'name is required.' }
      if (!this.isNonBlank(command.prompt))
        return { code: 'INVALID_PROMPT', message: 'prompt is required.' }
      if (!isPlainObject(command.schedule))
        return { code: 'INVALID_SCHEDULE', message: 'schedule is required.' }
      return this.validateScheduledTaskSpace(command)
    }

    // capture_window 的 sessionId 是可选的：省略 = 拍当前界面（控制面自证的唯一路径，
    // 见协议注释）。这条豁免必须排在下面的通用 sessionId 必填闸之前。
    if (command.kind === 'capture_window') return null

    if (!this.isNonBlank(command.sessionId))
      return { code: 'INVALID_SESSION', message: 'sessionId is required.' }

    switch (command.kind) {
      case 'send_task':
      case 'provide_guidance':
        if (!this.isNonBlank(command.message))
          return { code: 'INVALID_MESSAGE', message: 'message is required.' }
        if (command.kind === 'send_task') return this.validateSendTaskExecutionTarget(command)
        return null
      case 'send_peer_message':
        if (!this.isNonBlank(command.toSessionId))
          return { code: 'INVALID_PEER', message: 'toSessionId is required.' }
        if (!this.isNonBlank(command.message))
          return { code: 'INVALID_MESSAGE', message: 'message is required.' }
        // 「投给自己」在这里就判掉：它不是寻址失败而是调用方搞错了自己是谁，
        // 而下游拿到的现场（目标存在、同组、投递成功）会让这个错误看起来像成功。
        if (command.toSessionId.trim() === command.sessionId.trim())
          return {
            code: 'INVALID_PEER',
            message: 'toSessionId must differ from sessionId: a session cannot message itself.',
          }
        return null
      case 'spawn_member':
        if (!this.isNonBlank(command.purpose))
          return {
            code: 'INVALID_PURPOSE',
            message:
              'purpose is required: it is what the approval dialog shows the user, so an empty ' +
              'one asks them to approve a session with no stated reason.',
          }
        if (!this.isNonBlank(command.initialTask))
          return { code: 'INVALID_TASK', message: 'initialTask is required.' }
        return null
      case 'list_peers':
        return null
      case 'provide_input':
        if (!this.isNonBlank(command.answer))
          return { code: 'INVALID_ANSWER', message: 'answer is required.' }
        return null
      case 'show_browser_preview':
        // browserScopeId 省略即观察 sessionId 本身那张页面，所以只在显式给了空串时报错。
        if (isPresent(command.browserScopeId) && !this.isNonBlank(command.browserScopeId))
          return { code: 'INVALID_SCOPE', message: 'browserScopeId must not be blank.' }
        if (isPresent(command.title) && !this.isNonBlank(command.title))
          return { code: 'INVALID_TITLE', message: 'title must not be blank.' }
        if (isPresent(command.locale) && command.locale !== 'zh-CN' && command.locale !== 'en-US')
          return { code: 'INVALID_LOCALE', message: 'locale must be zh-CN or en-US.' }
        return null
      case 'resolve_confirmation':
        if (!this.isNonBlank(command.confirmationId))
          return {
            code: 'INVALID_CONFIRMATION',
            message: 'confirmationId from runtime is required.',
          }
        if (!isBoolean(command.approved))
          return { code: 'INVALID_APPROVED', message: 'approved must be a boolean.' }
        return null
      case 'resolve_handoff':
        if (!isBoolean(command.approved))
          return { code: 'INVALID_APPROVED', message: 'approved must be a boolean.' }
        return null
      case 'abort_session':
      case 'focus_session':
      case 'get_status':
      case 'get_transcript':
      case 'get_debug':
      case 'get_runtime_status':
      case 'wait_for_idle':
      case 'arm_handoff':
        return null
      default:
        return { code: 'INVALID_COMMAND', message: 'unsupported hook command.' }
    }
  }

  /**
   * `create_scheduled_task` 的目标空间校验。
   *
   * 这条命令此前**一次都不过门**：不支持无人值守的空间也回 ok:true，到点触发时工具档
   * 是空表，整轮只有共享工具，**与运行门开没开无关**；`--space engine`
   * 更彻底——`ScheduledTask` 契约里没有 engineId 这一栏，跑的是 SoloExecution。也就是说这不是
   * 「门没挂上」，是这些空间对无人值守**结构性不支持**，所以判决是拒绝创建而不是补一道运行期门
   * （运行期门判的是"此刻"，而定时任务在未来才触发，用创建时刻的状态判它既误拦也漏放）。
   *
   * 服务层有同款硬拦（三条入口共用），这里多一层是为了让 headless 拿到带 code 的结构化拒绝。
   */
  private validateScheduledTaskSpace(
    command: Extract<VelarHookCommand, { kind: 'create_scheduled_task' }>
  ): Nullable<{ code: string; message: string }> {
    if (!isPresent(command.space)) return null
    const descriptor = spaceRegistry.resolve(command.space)
    if (!descriptor)
      return {
        code: 'INVALID_SPACE',
        message: `unknown space "${String(command.space)}". Known spaces: ${spaceRegistry
          .list()
          .map((entry) => entry.id)
          .join(', ')}.`,
      }
    if (!isUnattendedRunSupportedSpace(descriptor.id))
      return {
        code: 'SPACE_UNSUPPORTED',
        message:
          `space "${descriptor.id}" does not support unattended scheduled tasks: ` +
          "a scheduled run gets none of that space's tools (external engines have no execution " +
          'binding in the scheduled-task contract; interactive mod tools may require a live, user-approved runtime). ' +
          `Supported spaces: ${spaceRegistry
            .list()
            .filter((entry) => isUnattendedRunSupportedSpace(entry.id))
            .map((entry) => entry.id)
            .join(', ')}.`,
      }
    return null
  }

  /**
   * send_task 的「目标空间 + 绑定 + 执行体」校验。
   *
   * 三层判据，全部由 descriptor 驱动，网关里没有任何空间字面量：
   *
   * 1. **空间存在**：闭集来自注册表全表（gated 空间同样合法，可见性与合法性是两件事）。
   * 2. **绑定给全**：`binding='root'` 的空间缺 `workspaceRoot` / `binding='site'` 的空间缺
   *    `browserSiteUrl` 时判非法。缺根不是"稍后再绑"——执行根会回落到会话 scratch 目录并**当场
   *    建目录**，授权层又因 executionRoot 覆盖判 alreadyAuthorized 放行写入，净效果是模型以为在
   *    改项目文件、实际在改一个隐藏临时目录。**「假装干完了」比报错坏得多**（§2.4 失败方向）。
   * 3. **执行体给全**：Velar 工具注入为空集的空间（`isVelarToolFreeSpace`，当前唯一成员 engine）
   *    只能靠成员执行体绑定干活，缺 engineId 建出来的是零工具 + 无引擎的空壳。
   *
   * 只在**显式给了 `--space`** 时判：不给 `--space` 时空间由绑定参数反推（有根即 project、有站点
   * 即 browser、都没有即 system），推断出来的空间天然满足自己的绑定。已存在会话按自己的空间跑、
   * flag 被忽略，对它们显式传 `--space` 本来就是多余动作，被这道门拦下也只损失一次冗余调用。
   */
  private validateSendTaskExecutionTarget(
    command: Extract<VelarHookCommand, { kind: 'send_task' }>
  ): Nullable<{ code: string; message: string }> {
    const knownSpaces = spaceRegistry
      .list()
      .map((descriptor) => descriptor.id)
      .join(', ')
    const descriptor = isPresent(command.space) ? spaceRegistry.resolve(command.space) : null
    if (isPresent(command.space) && !descriptor)
      return {
        code: 'INVALID_SPACE',
        message: `unknown space "${String(command.space)}". Known spaces: ${knownSpaces}.`,
      }

    if (descriptor?.binding === 'root' && !this.isNonBlank(command.workspaceRoot))
      return {
        code: 'INVALID_WORKSPACE_ROOT',
        message:
          `space "${descriptor.id}" binds a project root, so workspaceRoot is required. ` +
          'Without it the session silently falls back to a hidden scratch directory: workspace tools ' +
          'still answer, but every edit lands somewhere the caller never asked for.',
      }
    if (descriptor?.binding === 'site' && !this.isNonBlank(command.browserSiteUrl))
      return {
        code: 'INVALID_BROWSER_SITE',
        message: `space "${descriptor.id}" binds a site, so browserSiteUrl is required.`,
      }

    const engineIds = ENGINE_DESCRIPTORS.map((engine) => engine.id)
    const requiresExternalEngine = !!descriptor && isVelarToolFreeSpace(descriptor.id)
    if (requiresExternalEngine) {
      if (!this.isNonBlank(command.engineId) || !engineIds.includes(command.engineId))
        return {
          code: 'INVALID_ENGINE',
          message:
            `space "${descriptor.id}" runs on a coding engine, so engineId is required ` +
            `(one of: ${engineIds.join(', ')}). Without it the new session gets zero tools and no engine.`,
        }
      // 绑定是 **folder 级且不可变**的，所以引擎成员不能塞进一个已存在的（Velar Solo）对话——
      // 那样建出来的成员同样是零工具空壳。UI 侧同款硬拦（不允许在普通 folder 里开引擎成员）。
      if (this.isNonBlank(command.folderId))
        return {
          code: 'INVALID_FOLDER',
          message: `space "${descriptor.id}" cannot join an existing folder: the engine binding is folder-level and immutable. Drop folderId and let it create its own conversation.`,
        }
      return null
    }

    if (isPresent(command.engineId)) {
      const engineBackedSpaces = spaceRegistry
        .list()
        .filter((entry) => isVelarToolFreeSpace(entry.id))
        .map((entry) => entry.id)
        .join(', ')
      return {
        code: 'INVALID_ENGINE',
        message: `engineId only applies to engine-backed spaces (${engineBackedSpaces}); pass that space too, or drop engineId.`,
      }
    }
    return null
  }

  private recordCommandEvent(
    kind: VelarHookEventKind,
    command: VelarHookCommand,
    commandId: string,
    payload: Record<string, unknown> = {}
  ): void {
    this.runtime.recordEvent({
      kind,
      source: this.normalizeText(command.source, 'external'),
      sessionId: command.sessionId,
      payload: {
        commandId,
        commandKind: command.kind,
        ...payload,
      },
    })
  }

  private normalizeCommandId(id: unknown): string {
    return this.isNonBlank(id) ? id.trim() : randomUUID()
  }

  private normalizeText(value: unknown, fallback: string): string {
    return this.isNonBlank(value) ? value.trim() : fallback
  }

  private normalizeError(error: unknown): { code: string; message: string } {
    return error instanceof AppError && error.code === 'AUTH'
      ? {
          code: 'LOGIN_REQUIRED',
          message: '请先登录 VelarOS 后再使用 Hooks。',
        }
      : {
          code: 'HOOK_COMMAND_FAILED',
          message: AppError.getMessage(error),
        }
  }

  private isNonBlank(value: unknown): value is string {
    return isNonBlankString(value)
  }
}

export { VelarHookCommandGateway }
export type { VelarHookCommandAdapters, VelarHookSendTargetInput }
