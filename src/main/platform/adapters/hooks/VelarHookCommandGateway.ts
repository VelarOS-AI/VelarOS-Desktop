import { randomUUID } from 'node:crypto'
import { isNonBlankString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { isVelarHookLocalCommandKind } from '@velaros/ipc'
import type { VelarHookCommand, VelarHookCommandResult, VelarHookEventKind } from '@velaros/ipc'
import type { SpaceRuntimeAvailability } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import type { SessionLease } from '../../domain/types/AccountTypes'
import type { VelarHookRuntimeApi } from './VelarHookRuntime'
import type { HookCommandIdentity, HookCommandPolicy, VelarHookSendTargetInput } from '../../domain/types/HooksTypes'
import {
  parseHookCommand,
  readHookCommandIdentity,
  validateHookExecutionTarget,
  normalizeHookError,
} from '../../domain/rules/HooksCommands'

type VelarHookCommandAdapter<Kind extends VelarHookCommand['kind']> = (
  command: Extract<VelarHookCommand, { kind: Kind }>,
  authorization: SessionLease
) => Promise<Record<string, unknown>>

export interface VelarHookCommandAdapters {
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

/** 命令处理依赖在组合根装配，所有传输入口共用同一个网关。 */
export interface VelarHookCommandGatewayOptions {
  runtime: Pick<VelarHookRuntimeApi, 'recordEvent'>
  adapters: VelarHookCommandAdapters
  sessionAccess: Pick<SessionAccessApi, 'createLease'>
  policy: HookCommandPolicy
}

/** 外来命令经过字段校验、账号租约和能力门后才能进入领域适配器。 */
export interface VelarHookCommandGatewayApi {
  execute(input: unknown, explicitAuthorization?: SessionLease): Promise<VelarHookCommandResult>
}

export class VelarHookCommandGateway implements VelarHookCommandGatewayApi {
  constructor(private readonly options: VelarHookCommandGatewayOptions) {}

  private static readonly LocalLease: SessionLease = Object.freeze({
    assertCurrent: (): void => {},
  })

  public async execute(
    input: unknown,
    explicitAuthorization?: SessionLease
  ): Promise<VelarHookCommandResult> {
    const identity = readHookCommandIdentity(input)
    const authorization =
      explicitAuthorization ??
      (isVelarHookLocalCommandKind(identity.kind)
        ? VelarHookCommandGateway.LocalLease
        : this.options.sessionAccess.createLease())
    explicitAuthorization?.assertCurrent()
    const commandId = identity.id ?? randomUUID()
    const parsed = parseHookCommand(input, this.options.policy)
    if (!parsed.ok) {
      const validationError = parsed.error
      this.recordCommandEvent('command.received', identity, commandId)
      this.recordCommandEvent('command.rejected', identity, commandId, { error: validationError })
      return {
        ok: false,
        commandId,
        kind: identity.kind,
        status: 'rejected',
        error: validationError,
      }
    }
    // 入站快照在任何 await 之前固定，调用者随后改写参数不会改变已接收命令。
    let command: VelarHookCommand = { ...parsed.command, source: identity.source }
    let received = false
    try {
      const resolved = await this.resolveCommandSession(command)
      authorization.assertCurrent()
      command = { ...command, id: commandId, sessionId: resolved.sessionId }
      this.recordCommandEvent('command.received', command, commandId)
      received = true
      const targetError = resolved.found
        ? null
        : validateHookExecutionTarget(command, this.options.policy)
      if (targetError) {
        this.recordCommandEvent('command.rejected', command, commandId, { error: targetError })
        return { ok: false, commandId, kind: command.kind, status: 'rejected', error: targetError }
      }
      const gateRejection =
        command.kind === 'send_task' ? await this.rejectClosedSpaceRuntimeGate(command) : null
      if (command.kind === 'send_task') authorization.assertCurrent()
      if (gateRejection) {
        this.recordCommandEvent('command.rejected', command, commandId, { error: gateRejection })
        return {
          ok: false,
          commandId,
          kind: command.kind,
          status: 'rejected',
          error: gateRejection.error,
          data: {
            spaceAvailability: gateRejection.availability,
            resolvedSessionId: resolved.sessionId,
            sessionFound: resolved.found,
          },
        }
      }
      this.recordCommandEvent('command.accepted', command, commandId)
      const data = await this.dispatch(command, authorization)
      authorization.assertCurrent()
      const enriched =
        command.kind === 'list_sessions' ||
        command.kind === 'plugin_op' ||
        command.kind === 'bridge_ping'
          ? data
          : { ...data, resolvedSessionId: resolved.sessionId, sessionFound: resolved.found }
      this.recordCommandEvent('command.completed', command, commandId, { result: enriched })
      return { ok: true, commandId, kind: command.kind, status: 'completed', data: enriched }
    } catch (error) {
      if (!received) this.recordCommandEvent('command.received', command, commandId)
      const normalized = normalizeHookError(error)
      this.recordCommandEvent('command.failed', command, commandId, { error: normalized })
      if (error instanceof AppError && error.code === 'AUTH') throw error
      return { ok: false, commandId, kind: command.kind, status: 'failed', error: normalized }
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
      !isNonBlankString(command.sessionId)
    )
      return { sessionId: (command.sessionId ?? '').trim(), found: true }
    return this.options.adapters.resolveSessionId(command.sessionId.trim())
  }

  /** 已寻址成员的运行门由宿主按当前配置和 Mod 状态查询。 */
  private async rejectClosedSpaceRuntimeGate(
    command: Extract<VelarHookCommand, { kind: 'send_task' }>
  ): Promise<
    Nullable<{ error: { code: string; message: string }; availability: SpaceRuntimeAvailability }>
  > {
    const availability = await this.options.adapters.resolveSendTargetSpaceAvailability({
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
    authorization: SessionLease
  ): Promise<Record<string, unknown>> {
    switch (command.kind) {
      case 'send_task':
        return this.options.adapters.sendTask(command, authorization)
      case 'abort_session':
        return this.options.adapters.abortSession(command, authorization)
      case 'provide_guidance':
        return this.options.adapters.provideGuidance(command, authorization)
      case 'provide_input':
        return this.options.adapters.provideInput(command, authorization)
      case 'focus_session':
        return this.options.adapters.focusSession(command, authorization)
      case 'capture_window':
        return this.options.adapters.captureWindow(command, authorization)
      case 'show_browser_preview':
        return this.options.adapters.showBrowserPreview(command, authorization)
      case 'get_status':
        return this.options.adapters.getStatus(command, authorization)
      case 'get_transcript':
        return this.options.adapters.getTranscript(command, authorization)
      case 'get_debug':
        return this.options.adapters.getDebug(command, authorization)
      case 'resolve_confirmation':
        return this.options.adapters.resolveConfirmation(command, authorization)
      case 'get_runtime_status':
        return this.options.adapters.getRuntimeStatus(command, authorization)
      case 'wait_for_idle':
        return this.options.adapters.waitForIdle(command, authorization)
      case 'list_sessions':
        return this.options.adapters.listSessions(command, authorization)
      case 'plugin_op':
        return this.options.adapters.pluginOp(command, authorization)
      case 'mod_op':
        return this.options.adapters.modOp(command, authorization)
      case 'navigate_page':
        return this.options.adapters.navigatePage(command, authorization)
      case 'config_op':
        return this.options.adapters.configOp(command, authorization)
      case 'guide_op':
        return this.options.adapters.guideOp(command, authorization)
      case 'bridge_ping':
        return this.options.adapters.bridgePing(command, authorization)
      case 'list_peers':
        return this.options.adapters.listPeers(command, authorization)
      case 'send_peer_message':
        return this.options.adapters.sendPeerMessage(command, authorization)
      case 'spawn_member':
        return this.options.adapters.spawnMember(command, authorization)
    }
  }

  private recordCommandEvent(
    kind: VelarHookEventKind,
    command: HookCommandIdentity,
    commandId: string,
    payload: Record<string, unknown> = {}
  ): void {
    this.options.runtime.recordEvent({
      kind,
      source: command.source ?? 'external',
      sessionId: command.sessionId,
      payload: {
        commandId,
        commandKind: command.kind,
        ...payload,
      },
    })
  }
}
