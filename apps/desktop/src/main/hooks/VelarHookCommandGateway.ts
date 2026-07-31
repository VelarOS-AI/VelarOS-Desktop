import { randomUUID } from 'node:crypto'

import { isBoolean, isNonBlankString, isPlainObject, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { VelarHookCommand } from '@velaros/ipc'
import { type VelarHookCommandResult, type VelarHookEventKind } from '@velaros/ipc'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

import type { CloudSessionAccess, CloudSessionLease } from '../account/CloudSessionAccess'
import { cloudSessionAccess } from '../account/CloudSessionAccess'

import type { VelarHookRuntime } from './VelarHookRuntime'

type VelarHookCommandAdapter<Kind extends VelarHookCommand['kind']> = (
  command: Extract<VelarHookCommand, { kind: Kind }>,
  authorization: CloudSessionLease
) => Promise<Record<string, unknown>>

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
  compactSession: VelarHookCommandAdapter<'compact_session'>
  governanceOp: VelarHookCommandAdapter<'governance_op'>
  armHandoff: VelarHookCommandAdapter<'arm_handoff'>
  resolveHandoff: VelarHookCommandAdapter<'resolve_handoff'>
  createScheduledTask: VelarHookCommandAdapter<'create_scheduled_task'>
  pluginOp: VelarHookCommandAdapter<'plugin_op'>
  modOp: VelarHookCommandAdapter<'mod_op'>
  navigatePage: VelarHookCommandAdapter<'navigate_page'>
  configOp: VelarHookCommandAdapter<'config_op'>
  guideOp: VelarHookCommandAdapter<'guide_op'>
  petOp: VelarHookCommandAdapter<'pet_op'>
  bridgePing: VelarHookCommandAdapter<'bridge_ping'>
  /** 把传入 id（可能是 folder 或成员 id）解析到「成员（工作区）会话 id」，统一 send/读/控的寻址。 */
  resolveSessionId: (rawSessionId: string) => Promise<{ sessionId: string; found: boolean }>
}

class VelarHookCommandGateway {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly adapters: VelarHookCommandAdapters,
    private readonly sessionAccess: Pick<CloudSessionAccess, 'createLease'> = cloudSessionAccess
  ) {}

  public async execute(
    command: VelarHookCommand,
    authorization: CloudSessionLease = this.sessionAccess.createLease()
  ): Promise<VelarHookCommandResult> {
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
      sessionId: resolved.sessionId,
    } as VelarHookCommand

    this.recordCommandEvent('command.received', resolvedCommand, commandId)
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
      command.kind === 'pet_op' ||
      command.kind === 'bridge_ping' ||
      !this.isNonBlank(command.sessionId)
    )
      return { sessionId: (command.sessionId ?? '').trim(), found: true }
    return this.adapters.resolveSessionId(command.sessionId.trim())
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
      case 'compact_session':
        return this.adapters.compactSession(command, authorization)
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
      case 'pet_op':
        return this.adapters.petOp(command, authorization)
      case 'bridge_ping':
        return this.adapters.bridgePing(command, authorization)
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
      const validPages = ['chat', 'tasks', 'archive', 'profile', 'token-usage', 'settings']
      if (!validPages.includes(command.page))
        return { code: 'INVALID_PAGE', message: `page must be one of: ${validPages.join(', ')}.` }
      if (isPresent(command.settingsTab) && command.page !== 'settings')
        return { code: 'INVALID_TAB', message: 'settingsTab is only valid with page=settings.' }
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

    if (command.kind === 'pet_op') {
      if (command.op !== 'open' && command.op !== 'close' && command.op !== 'say')
        return { code: 'INVALID_OP', message: 'op must be open, close or say.' }
      if (isPresent(command.locale) && command.locale !== 'zh-CN' && command.locale !== 'en-US')
        return { code: 'INVALID_LOCALE', message: 'locale must be zh-CN or en-US.' }
      if (isPresent(command.onboarding) && !isBoolean(command.onboarding))
        return { code: 'INVALID_ONBOARDING', message: 'onboarding must be a boolean.' }
      if (
        command.op === 'say' &&
        (!this.isNonBlank(command.message) || command.message.trim().length > 2_000)
      )
        return {
          code: 'INVALID_MESSAGE',
          message: 'message is required for op=say and must not exceed 2000 characters.',
        }
      if (isPresent(command.repeat) && !isBoolean(command.repeat))
        return { code: 'INVALID_REPEAT', message: 'repeat must be a boolean.' }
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

    // list_sessions 是会话发现命令，无需 sessionId，但过滤值仍需在边界校验。
    if (command.kind === 'list_sessions') {
      if (
        isPresent(command.surface) &&
        command.surface !== 'chat' &&
        command.surface !== 'workbench'
      )
        return { code: 'INVALID_SURFACE', message: 'surface must be chat or workbench.' }
      if (isPresent(command.projectRoot) && !this.isNonBlank(command.projectRoot))
        return { code: 'INVALID_PROJECT_ROOT', message: 'projectRoot must not be blank.' }
      return null
    }

    if (command.kind === 'create_scheduled_task') {
      if (!this.isNonBlank(command.name))
        return { code: 'INVALID_NAME', message: 'name is required.' }
      if (!this.isNonBlank(command.prompt))
        return { code: 'INVALID_PROMPT', message: 'prompt is required.' }
      if (!isPlainObject(command.schedule))
        return { code: 'INVALID_SCHEDULE', message: 'schedule is required.' }
      return null
    }

    if (!this.isNonBlank(command.sessionId))
      return { code: 'INVALID_SESSION', message: 'sessionId is required.' }

    switch (command.kind) {
      case 'send_task':
      case 'provide_guidance':
        if (!this.isNonBlank(command.message))
          return { code: 'INVALID_MESSAGE', message: 'message is required.' }
        if (
          command.kind === 'send_task' &&
          isPresent(command.space) &&
          spaceRegistry.resolve(command.space) === null
        )
          return {
            code: 'INVALID_SPACE',
            message: 'space is not a known Desktop capability scope.',
          }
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
      case 'resolve_handoff':
        if (!isBoolean(command.approved))
          return { code: 'INVALID_APPROVED', message: 'approved must be a boolean.' }
        return null
      case 'abort_session':
      case 'focus_session':
      case 'capture_window':
      case 'get_status':
      case 'get_transcript':
      case 'get_debug':
      case 'resolve_confirmation':
      case 'get_runtime_status':
      case 'wait_for_idle':
      case 'compact_session':
      case 'arm_handoff':
        return null
      default:
        return { code: 'INVALID_COMMAND', message: 'unsupported hook command.' }
    }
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
export type { VelarHookCommandAdapters }
