import {
  type ConversationScriptProjection,
  ConversationScriptSourceMaxChars,
  ConversationScriptPreviewLimits,
} from '@velaros-ai/host-runtime/ConversationContracts'
import {
  isArray,
  isBoolean,
  isFiniteNumber,
  isNull,
  isPlainObject,
  isString,
  isUndefined,
} from '@velaros-ai/velaros/core'

/** 程序与原文展示沿用可靠 notice 通道：每个 execute、observe 或 blobs 声明一张卡。 */
export const ConversationScriptNotice = 'conversation-script'

export type { ConversationScriptProjection }

const ScriptStatuses = [
  'writing',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'discarded',
]

const ScriptKinds = ['execute', 'observe', 'blobs']

const CallStatuses = ['pending', 'succeeded', 'failed', 'cancelled']

const CallEffects = ['none', 'committed', 'partial', 'unknown']

/** 只接受形状完整、正文有界的脚本卡投影，未知内容不能修改消息。 */
export function isConversationScriptProjection(
  value: unknown
): value is ConversationScriptProjection {
  if (
    !isPlainObject(value) ||
    (!isUndefined(value.language) &&
      value.language !== 'node' &&
      value.language !== 'python' &&
      value.language !== 'shell') ||
    !isString(value.id) ||
    !value.id.startsWith('conversation:script:') ||
    !isString(value.kind) ||
    !ScriptKinds.includes(value.kind) ||
    !(isUndefined(value.startedAt) || (isFiniteNumber(value.startedAt) && value.startedAt >= 0)) ||
    !(isNull(value.durationMs) || (isFiniteNumber(value.durationMs) && value.durationMs >= 0)) ||
    !isString(value.runId) ||
    !isString(value.turnId) ||
    !isString(value.status) ||
    !ScriptStatuses.includes(value.status) ||
    !isString(value.source) ||
    value.source.length > ConversationScriptSourceMaxChars ||
    !isBoolean(value.sourceTruncated) ||
    !(
      isUndefined(value.repairNote) ||
      (isString(value.repairNote) && value.repairNote.length <= 160)
    ) ||
    !(isUndefined(value.blobName) || isString(value.blobName)) ||
    !(
      isUndefined(value.processOutput) ||
      (isString(value.processOutput) &&
        value.processOutput.length <= ConversationScriptPreviewLimits.output)
    ) ||
    !(isUndefined(value.processOutputTruncated) || isBoolean(value.processOutputTruncated)) ||
    !(isNull(value.error) || isString(value.error)) ||
    !isArray(value.calls)
  )
    return false
  return value.calls.every(
    (call) =>
      isPlainObject(call) &&
      isString(call.moduleId) &&
      isString(call.operation) &&
      isString(call.status) &&
      CallStatuses.includes(call.status) &&
      isString(call.effect) &&
      CallEffects.includes(call.effect) &&
      isString(call.input) &&
      call.input.length <= ConversationScriptPreviewLimits.input &&
      isString(call.output) &&
      call.output.length <= ConversationScriptPreviewLimits.output &&
      isBoolean(call.inputTruncated) &&
      isBoolean(call.outputTruncated)
  )
}
