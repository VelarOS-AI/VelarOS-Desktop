import { resolveExternalModCommandEntry } from '@main/kernel/storage/ExternalModCommandEntry'
import type {
  AgentModBindings,
  AgentModHookContext,
  AgentModHookHandler,
  AgentModHookOutcomeMap,
} from '@velaros-ai/agent'
import type { AgentModHookEvent } from '@velaros-ai/agent/protocol'
import { parseAgentModManifest } from '@velaros-ai/agent/protocol'
import { isArray, isEmpty, isNumber, isPlainObject, isString, isUndefined } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { parseVelarosModEnvelope } from '@velaros-ai/kernel/contracts/protocol'

import {
  assertExternalModCommandPermissions,
  type ExternalModCommandPermissionPort,
  ExternalModCommandProtocolVersion,
  parseExternalModCommandJsonOutput,
  requestExternalModCommandPermissions,
  type ResolvedExternalModCommand,
  runExternalModCommand,
} from './ExternalModCommandRuntime'

const MandatoryExternalHookPermissions = ['agent:hooks', 'process:exec'] as const

type ExternalHookOutcome = AgentModHookOutcomeMap[AgentModHookEvent]

type ExternalModHookPermissionPort = ExternalModCommandPermissionPort

interface LoadExternalModHookBindingsInput {
  readonly packDirectory: string
  readonly envelope: unknown
  readonly permissions: ExternalModHookPermissionPort
}

interface ResolvedExternalHook extends ResolvedExternalModCommand {
  readonly hookId: string
  readonly event: AgentModHookEvent
}

function readOwn(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
}

function parseHookOutcome(event: AgentModHookEvent, stdout: string): ExternalHookOutcome {
  const value = parseExternalModCommandJsonOutput(stdout, { kind: 'hook', allowEmpty: true })
  if (isUndefined(value)) return undefined
  if (!isPlainObject(value)) {
    throw new AppError('VALIDATION', '外部 Mod Hook 结果必须是 JSON object 或空输出。')
  }
  if (event === 'tool-call:before') {
    const block = readOwn(value, 'block')
    const args = readOwn(value, 'args')
    const outcome: { block?: { reason: string }; args?: Record<string, unknown> } = {}
    if (isPlainObject(block) && isString(block.reason)) outcome.block = { reason: block.reason }
    if (isPlainObject(args)) outcome.args = args
    return outcome
  }
  if (event === 'tool-result:after') {
    const outcome: { result?: unknown; error?: string } = {}
    if (Object.prototype.hasOwnProperty.call(value, 'result')) outcome.result = value.result
    if (isString(value.error)) outcome.error = value.error
    return outcome
  }
  if (event === 'turn-context:assemble') {
    const append = readOwn(value, 'append')
    if (!isArray(append)) return {}
    const sanitized = append.flatMap((item) => {
      if (!isPlainObject(item) || !isString(item.id) || !isString(item.text)) return []
      const segment: { id: string; text: string; label?: string; priority?: number } = {
        id: item.id,
        text: item.text,
      }
      if (isString(item.label)) segment.label = item.label
      if (isNumber(item.priority) && Number.isInteger(item.priority)) {
        segment.priority = item.priority
      }
      return [segment]
    })
    return { append: sanitized }
  }
  // 纯通知事件没有结果面；即使 handler 输出 JSON 也不采信。
  return undefined
}

function createExternalHookBinding(
  hook: ResolvedExternalHook,
  permissions: ExternalModHookPermissionPort
): AgentModHookHandler {
  return async (event, context: AgentModHookContext) => {
    await requestExternalModCommandPermissions(hook, permissions)
    const result = await runExternalModCommand(
      hook,
      {
        protocolVersion: ExternalModCommandProtocolVersion,
        event,
        context: {
          modId: hook.modId,
          hookId: hook.hookId,
          event: hook.event,
        },
        source: { trust: hook.trust },
      },
      context.signal
    )
    return parseHookOutcome(hook.event, result.stdout)
  }
}

/**
 * 把外部 `.velarmod` 的 command handler 适配成通用 AgentModBindings。
 *
 * 从这里开始，外部包与编译期 Mod 都经过同一 Loader / matcher / dispatcher /
 * outcome 折叠管线；本文件只负责信任边界上的进程与权限适配。
 */
async function loadExternalModHookBindings(
  input: LoadExternalModHookBindingsInput
): Promise<AgentModBindings> {
  const envelope = parseVelarosModEnvelope(input.envelope, { origin: input.packDirectory })
  if (!envelope.ok || !envelope.envelope.agent) return {}
  const parsed = parseAgentModManifest(envelope.envelope.agent, { origin: input.packDirectory })
  if (!parsed.ok) return {}

  const declarations = parsed.manifest.contributes.hooks ?? []
  const bindings: Record<string, AgentModHookHandler> = {}
  for (const declaration of declarations) {
    if (!declaration.handler) continue
    const resolved = await resolveExternalModCommandEntry(
      input.packDirectory,
      declaration.handler.entry
    )
    const requiredPermissions = [
      ...MandatoryExternalHookPermissions,
      ...(declaration.handler.permissions ?? []),
    ].filter((permission, index, all) => all.indexOf(permission) === index)
    const hook: ResolvedExternalHook = {
      modId: parsed.manifest.id,
      contributionId: declaration.id,
      kind: 'hook',
      hookId: declaration.id,
      event: declaration.event,
      entryPath: resolved.entryPath,
      packDirectory: resolved.packDirectory,
      trust: parsed.manifest.trust,
      declaredPermissions: new Set(envelope.envelope.module.permissions),
      requiredPermissions,
      reason: `外部 Mod Hook「${declaration.id}」处理 ${declaration.event} 事件。`,
      details: { hookId: declaration.id, event: declaration.event },
    }
    assertExternalModCommandPermissions(hook)
    bindings[declaration.id] = createExternalHookBinding(hook, input.permissions)
  }
  return isEmpty(Object.keys(bindings)) ? {} : { hooks: bindings }
}

export { loadExternalModHookBindings }
