import { createHash } from 'node:crypto'
import {
  stableStringify,
  isBoolean,
  isNonBlankString,
  isPlainObject,
  isPresent,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { ReasoningLevels, type ChatProviderId } from '@velaros-ai/model/contracts'
import { isSettingsTabRouteId, SettingsTabRouteIds } from '@velaros/ipc'
import type { VelarHookCommand, VelarHookCommandKind, VelarHookSendTaskCommand } from '@velaros/ipc'
import { z } from 'zod'
import type { HookCommandError, HookCommandIdentity, HookCommandPolicy } from '../types/HooksTypes'

const Text = z.string()
const RequiredText = Text.refine(isNonBlankString, 'must not be blank')
const NumberValue = z.number().finite()
const RecordValue = z.record(z.string(), z.unknown())
/** provider 的可用性由执行时模型解析器核对；传输层接收内置或注入标识。 */
const Config = z.object({
  reasoningLevel: z.enum(ReasoningLevels).optional(),
  runProfile: z.enum(['auto', 'compact', 'balanced', 'expanded']).optional(),
  provider: RequiredText.transform((value) => value.trim() as ChatProviderId).optional(),
  model: Text.optional(),
  requireExactModel: z.boolean().optional(),
  promptFeatures: z.array(Text).optional(),
  executionModes: z.array(z.enum(['goal', 'plan'])).optional(),
  selectedSkillIds: z.array(Text).optional(),
})
const ImageAttachment = z.object({
  id: Text,
  kind: z.literal('image'),
  filename: RequiredText,
  mediaType: Text,
  data: Text,
  size: NumberValue.nonnegative(),
})
const Bubble = z.object({
  anchorId: Text.optional(),
  title: RequiredText,
  body: RequiredText,
  options: z
    .array(z.object({ id: RequiredText, label: RequiredText }))
    .max(6)
    .optional(),
  allowInput: z.boolean().optional(),
  inputPlaceholder: Text.optional(),
  showNext: z.boolean().optional(),
  placement: z.enum(['top', 'bottom', 'left', 'right', 'auto']).optional(),
})
const Schedule = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('interval'),
    everyMs: NumberValue.positive(),
    startAt: NumberValue.nullish(),
  }),
  z.object({ kind: z.literal('daily'), minuteOfDay: NumberValue.int().min(0).max(1439) }),
  z.object({
    kind: z.literal('rrule'),
    rrule: Text,
    timezone: Text,
    startAt: NumberValue,
    endAt: NumberValue.nullish(),
    description: Text.optional(),
  }),
])
const CardResult = z.object({
  cardId: Text,
  actionKind: Text.optional(),
  approved: z.boolean(),
  message: Text.optional(),
  values: z.record(Text, z.union([Text, NumberValue, z.boolean(), z.array(Text)])).optional(),
})

/** 命令的公共身份字段与专属载荷组成一次边界解析。 */
function commandSchema<Kind extends VelarHookCommandKind, Shape extends z.ZodRawShape>(
  kind: Kind,
  shape: Shape
) {
  return z
    .object({
      kind: z.literal(kind),
      id: Text.optional(),
      source: Text.optional(),
      sessionId: Text.optional(),
      metadata: RecordValue.optional(),
    })
    .extend(shape)
}

const Session = { sessionId: RequiredText }
const CommandSchemas = {
  send_task: commandSchema('send_task', {
    ...Session,
    message: RequiredText,
    workspaceRoot: Text.optional(),
    space: z.enum(['system', 'project', 'browser', 'engine']).optional(),
    folderId: Text.optional(),
    browserSiteUrl: Text.optional(),
    engineId: z.enum(['claude-code', 'codex']).optional(),
    config: Config.optional(),
    imageAttachments: z.array(ImageAttachment).optional(),
  }),
  abort_session: commandSchema('abort_session', { ...Session, reason: Text.optional() }),
  provide_guidance: commandSchema('provide_guidance', { ...Session, message: RequiredText }),
  provide_input: commandSchema('provide_input', { ...Session, answer: RequiredText }),
  focus_session: commandSchema('focus_session', Session),
  capture_window: commandSchema('capture_window', { outputDir: Text.optional() }),
  show_browser_preview: commandSchema('show_browser_preview', {
    ...Session,
    browserScopeId: RequiredText.optional(),
    title: RequiredText.optional(),
    locale: z.enum(['zh-CN', 'en-US']).optional(),
  }),
  get_status: commandSchema('get_status', Session),
  get_transcript: commandSchema('get_transcript', { ...Session, limit: NumberValue.optional() }),
  get_debug: commandSchema('get_debug', {
    ...Session,
    limit: NumberValue.optional(),
    full: z.boolean().optional(),
  }),
  resolve_confirmation: commandSchema('resolve_confirmation', {
    ...Session,
    confirmationId: Text.optional(),
    approved: z.boolean(),
    rejectionMessage: Text.optional(),
    cardResults: z.array(CardResult).optional(),
  }),
  get_runtime_status: commandSchema('get_runtime_status', Session),
  wait_for_idle: commandSchema('wait_for_idle', {
    ...Session,
    timeoutMs: NumberValue.optional(),
    startupGraceMs: NumberValue.optional(),
  }),
  list_sessions: commandSchema('list_sessions', {}),
  plugin_op: commandSchema('plugin_op', {
    op: z.enum(['list', 'install', 'set_enabled']),
    pluginId: Text.optional(),
    enabled: z.boolean().optional(),
  }),
  mod_op: commandSchema('mod_op', {
    op: z.enum(['list', 'set_enabled']),
    modId: Text.optional(),
    enabled: z.boolean().optional(),
  }),
  navigate_page: commandSchema('navigate_page', {
    page: z.enum(['chat', 'tasks', 'archive', 'profile', 'token-usage', 'mods', 'settings']),
    settingsTab: Text.optional(),
    settingsFocus: Text.optional(),
  }),
  config_op: commandSchema('config_op', {
    op: z.enum(['get', 'patch']),
    key: z.enum(['chat', 'system']),
    patch: RecordValue.optional(),
  }),
  guide_op: commandSchema('guide_op', {
    op: z.enum(['show', 'hide', 'wait_result']),
    bubble: Bubble.optional(),
    bubbleId: Text.optional(),
    timeoutMs: NumberValue.optional(),
  }),
  bridge_ping: commandSchema('bridge_ping', { timeoutMs: NumberValue.optional() }),
  list_peers: commandSchema('list_peers', Session),
  send_peer_message: commandSchema('send_peer_message', {
    ...Session,
    toSessionId: RequiredText,
    message: RequiredText,
  }),
  spawn_member: commandSchema('spawn_member', {
    ...Session,
    purpose: RequiredText,
    initialTask: RequiredText,
    timeoutMs: NumberValue.optional(),
  }),
} satisfies { [Kind in VelarHookCommandKind]: z.ZodType<Extract<VelarHookCommand, { kind: Kind }>> }

/** 只读取已登记命令的身份，用于账号准入与拒绝回执。 */
export function readHookCommandIdentity(input: unknown): HookCommandIdentity {
  if (
    !isPlainObject(input) ||
    !isNonBlankString(input.kind) ||
    !Object.hasOwn(CommandSchemas, input.kind)
  ) {
    throw new AppError('VALIDATION', 'Unsupported Hook command.')
  }
  return {
    kind: input.kind as VelarHookCommandKind,
    id: isNonBlankString(input.id) ? input.id.trim() : undefined,
    source: isNonBlankString(input.source) ? input.source.trim() : undefined,
    sessionId: isNonBlankString(input.sessionId) ? input.sessionId.trim() : undefined,
  }
}

/** HTTP 与 IPC 共用字段解析，递归固定通过校验的命令快照。 */
export function parseHookCommand(
  input: unknown,
  policy: HookCommandPolicy
): { ok: true; command: VelarHookCommand } | { ok: false; error: HookCommandError } {
  const identity = readHookCommandIdentity(input)
  const parsed = CommandSchemas[identity.kind].safeParse(input)
  if (!parsed.success)
    return {
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
      },
    }
  const command = structuredClone(parsed.data)
  const error = validateHookCommand(command, policy)
  return error ? { ok: false, error } : { ok: true, command }
}

/** 网关失败回执保留账号失效的专属错误码。 */
export function normalizeHookError(error: unknown): HookCommandError {
  return error instanceof AppError && error.code === 'AUTH'
    ? { code: 'LOGIN_REQUIRED', message: '请先登录 VelarOS 后再使用 Hooks。' }
    : { code: 'HOOK_COMMAND_FAILED', message: AppError.getMessage(error) }
}
/** 字段间的产品约束；成员创建约束在完成寻址后校验。 */
function validateHookCommand(
  command: VelarHookCommand,
  policy: HookCommandPolicy
): Nullable<HookCommandError> {
  switch (command.kind) {
    case 'plugin_op':
      if (command.op !== 'list' && !isNonBlankString(command.pluginId))
        return {
          code: 'INVALID_PLUGIN_ID',
          message: 'pluginId is required for install/set_enabled.',
        }
      if (command.op === 'set_enabled' && !isBoolean(command.enabled))
        return { code: 'INVALID_ENABLED', message: 'enabled must be a boolean.' }
      return null
    case 'mod_op':
      if (command.op === 'set_enabled' && !isNonBlankString(command.modId))
        return { code: 'INVALID_MOD_ID', message: 'modId is required for set_enabled.' }
      if (command.op === 'set_enabled' && !isBoolean(command.enabled))
        return { code: 'INVALID_ENABLED', message: 'enabled must be a boolean.' }
      return null
    case 'navigate_page':
      if (isPresent(command.settingsTab) && command.page !== 'settings')
        return { code: 'INVALID_TAB', message: 'settingsTab is only valid with page=settings.' }
      if (isPresent(command.settingsTab) && !isSettingsTabRouteId(command.settingsTab))
        return {
          code: 'INVALID_TAB',
          message: `Unknown settingsTab. Known tabs: ${SettingsTabRouteIds.join(', ')}.`,
        }
      return null
    case 'config_op':
      return command.op === 'patch' && !command.patch
        ? { code: 'INVALID_PATCH', message: 'patch object is required for op=patch.' }
        : null
    case 'guide_op':
      return command.op === 'show' && !command.bubble
        ? { code: 'INVALID_BUBBLE', message: 'bubble is required for op=show.' }
        : null
    case 'send_peer_message':
      return command.sessionId.trim() === command.toSessionId.trim()
        ? { code: 'INVALID_PEER', message: 'toSessionId must differ from sessionId.' }
        : null
    case 'resolve_confirmation':
      return isNonBlankString(command.confirmationId)
        ? null
        : { code: 'INVALID_CONFIRMATION', message: 'confirmationId from runtime is required.' }
    default:
      return null
  }
}

/** 新成员需要完整的空间及执行体绑定；既有成员继续使用自己的权威绑定。 */
export function validateHookExecutionTarget(
  command: VelarHookCommand,
  policy: HookCommandPolicy
): Nullable<HookCommandError> {
  if (command.kind !== 'send_task') return null
  const descriptor = policy.spaces.find((entry) => entry.id === command.space)
  if (command.space && !descriptor)
    return { code: 'INVALID_SPACE', message: `unknown space "${command.space}".` }
  if (descriptor?.binding === 'root' && !isNonBlankString(command.workspaceRoot))
    return {
      code: 'INVALID_WORKSPACE_ROOT',
      message: `space "${descriptor.id}" requires workspaceRoot.`,
    }
  if (descriptor?.binding === 'site' && !isNonBlankString(command.browserSiteUrl))
    return {
      code: 'INVALID_BROWSER_SITE',
      message: `space "${descriptor.id}" requires browserSiteUrl.`,
    }
  if (descriptor?.externalEngine) {
    if (!command.engineId || !policy.engineIds.includes(command.engineId))
      return {
        code: 'INVALID_ENGINE',
        message: `space "${descriptor.id}" requires engineId (${policy.engineIds.join(', ')}).`,
      }
  } else if (command.engineId) {
    return { code: 'INVALID_ENGINE', message: 'engineId requires an engine-backed space.' }
  }
  return null
}

/** 任务内容指纹使用 Core 稳定序列化；附件 UI 标识不影响内容去重。 */
export function fingerprintHookTask(
  task: Record<string, unknown>,
  images: NonNullable<VelarHookSendTaskCommand['imageAttachments']>
): string {
  return createHash('sha256')
    .update(
      stableStringify(
        {
          ...task,
          imageAttachments: images.map(({ kind, filename, mediaType, data, size }) => ({
            kind,
            filename,
            mediaType,
            data,
            size,
          })),
        },
        { rejectCircular: true }
      )
    )
    .digest('hex')
}
