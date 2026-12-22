import {
  isArray,
  isBoolean,
  isFiniteNumber,
  isNull,
  isPlainObject,
  isString,
  isUndefined,
} from '@velaros-ai/velaros/core'

import type {
  ContentBlock,
  InteractionAnswer,
  InteractionField,
  InteractionOption,
  ScriptExecutionBlock,
} from './index'

type BlockValidator = (value: Record<string, unknown>) => boolean

/** 只核验已声明的展示字段；能力参数、结果及扩展元数据的内部内容由能力自己解释。 */
const ContentBlockValidators: Readonly<Record<string, BlockValidator>> = {
  text: (value) =>
    isString(value.text) &&
    optionalFields(value, ['segmentId', 'turnId'], isString) &&
    optionalFields(value, ['preview'], isBoolean) &&
    (isUndefined(value.tone) || oneOf(value.tone, ['default', 'error'])),
  thinking: (value) =>
    isString(value.text) &&
    optionalFields(value, ['streamId', 'translatedText'], isString) &&
    optionalFields(value, ['translationVisible'], isBoolean) &&
    (isUndefined(value.translatedLocale) || oneOf(value.translatedLocale, ['zh-CN', 'en-US'])),
  'script-execution': (value) =>
    isString(value.id) &&
    isString(value.turnId) &&
    oneOf(value.kind, ['execute', 'observe', 'blobs']) &&
    oneOf(value.status, ['writing', 'queued', 'running', 'succeeded', 'failed', 'cancelled']) &&
    isString(value.source) &&
    isBoolean(value.sourceTruncated) &&
    (isNull(value.error) || isString(value.error)) &&
    (isNull(value.durationMs) || isNonnegativeNumber(value.durationMs)) &&
    optionalFields(value, ['processOutput', 'blobName'], isString) &&
    optionalFields(value, ['repairNote'], isString) &&
    optionalFields(value, ['processOutputTruncated'], isBoolean) &&
    optionalFields(value, ['startedAt'], isFiniteNumber) &&
    isArray(value.calls) &&
    value.calls.every(isScriptCall),
  interaction: (value) =>
    isString(value.id) &&
    isString(value.message) &&
    oneOf(value.kind, ['choice', 'form', 'input', 'confirm', 'danger', 'login', 'capability']) &&
    oneOf(value.status, ['pending', 'answered', 'declined', 'expired']) &&
    (isUndefined(value.options) || isInteractionOptions(value.options)) &&
    (isUndefined(value.fields) ||
      (isArray(value.fields) && value.fields.every(isInteractionField))) &&
    optionalFields(value, ['multiple', 'allowText'], isBoolean) &&
    (isUndefined(value.operation) ||
      (isPlainObject(value.operation) &&
        isString(value.operation.label) &&
        optionalFields(value.operation, ['target'], isString))) &&
    (isUndefined(value.answer) || isInteractionAnswer(value.answer)),
  widget: (value) =>
    isString(value.id) &&
    isString(value.title) &&
    isString(value.code) &&
    isFiniteNumber(value.height),
  'tool-call': (value) =>
    isString(value.toolCallId) &&
    isString(value.toolName) &&
    isPlainObject(value.args) &&
    optionalFields(
      value,
      ['categoryId', 'serializedResult', 'error', 'progress', 'title'],
      isString
    ) &&
    optionalFields(value, ['isRunning'], isBoolean) &&
    optionalFields(value, ['startedAt', 'finishedAt'], isFiniteNumber) &&
    optionalFields(value, ['metadata'], isPlainObject) &&
    (isUndefined(value.effects) ||
      (isPlainObject(value.effects) &&
        optionalFields(value.effects, ['contextInvalidated', 'resourceChanged'], isBoolean) &&
        optionalFields(value.effects, ['changedResourceId'], isString) &&
        optionalFields(value.effects, ['metadata'], isPlainObject))) &&
    (isUndefined(value.modelImage) ||
      (isPlainObject(value.modelImage) &&
        isString(value.modelImage.data) &&
        oneOf(value.modelImage.mediaType, ['image/png', 'image/jpeg']))),
  'media-generation': (value) =>
    isString(value.id) &&
    oneOf(value.kind, ['image', 'video', 'audio']) &&
    (isUndefined(value.origin) ||
      (value.origin === 'tool' &&
        value.kind === 'image' &&
        value.status === 'ready' &&
        isString(value.src) &&
        /\.(?:png|jpe?g|webp|gif)$/u.test(value.src))) &&
    (oneOf(value.status, ['generating', 'failed', 'cancelled']) ||
      (value.status === 'ready' &&
        isString(value.src) &&
        /^velaros-media:\/\/generated\/[a-f0-9]{32}\/[a-f0-9-]{36}\.(?:png|jpe?g|webp|gif|mp4|mp3)$/u.test(
          value.src
        ))),
  'assistant-generated-file': (value) =>
    isString(value.id) &&
    isString(value.mediaType) &&
    isNonnegativeNumber(value.size) &&
    optionalFields(value, ['data', 'filename'], isString),
  'assistant-source': (value) =>
    isString(value.id) &&
    value.sourceType === 'url' &&
    isString(value.url) &&
    optionalFields(value, ['title'], isString),
} satisfies Record<ContentBlock['type'], BlockValidator>

/** 当前消息块的完整展示合同；坏数据整块拒绝，不转换旧形状或裁剪扩展内容。 */
export function isContentBlock(value: unknown): value is ContentBlock {
  if (!isPlainObject(value) || !isString(value.type)) return false
  return (
    Object.hasOwn(ContentBlockValidators, value.type) && ContentBlockValidators[value.type]!(value)
  )
}

function optionalFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  validate: (field: unknown) => boolean
): boolean {
  return fields.every((field) => isUndefined(value[field]) || validate(value[field]))
}

function oneOf(value: unknown, choices: readonly string[]): value is string {
  return isString(value) && choices.includes(value)
}

function isNonnegativeNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0
}

function isScriptCall(value: unknown): value is ScriptExecutionBlock['calls'][number] {
  return (
    isPlainObject(value) &&
    ['module', 'operation', 'input', 'output'].every((field) => isString(value[field])) &&
    oneOf(value.status, ['pending', 'succeeded', 'failed', 'cancelled']) &&
    oneOf(value.effect, ['none', 'committed', 'partial', 'unknown']) &&
    isBoolean(value.inputTruncated) &&
    isBoolean(value.outputTruncated)
  )
}

function isInteractionOptions(value: unknown): value is InteractionOption[] {
  return (
    isArray(value) &&
    value.every(
      (option) =>
        isPlainObject(option) &&
        isString(option.id) &&
        isString(option.label) &&
        optionalFields(option, ['description'], isString) &&
        optionalFields(option, ['recommended'], isBoolean)
    )
  )
}

function isInteractionField(value: unknown): value is InteractionField {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.label) &&
    oneOf(value.kind, ['text', 'number', 'boolean', 'choice']) &&
    (isUndefined(value.options) || isInteractionOptions(value.options)) &&
    optionalFields(value, ['multiple', 'required'], isBoolean) &&
    optionalFields(value, ['placeholder'], isString)
  )
}

function isInteractionAnswer(value: unknown): value is InteractionAnswer {
  return (
    isPlainObject(value) &&
    optionalFields(value, ['text', 'reason'], isString) &&
    optionalFields(value, ['approved', 'declined'], isBoolean) &&
    (isUndefined(value.choices) || (isArray(value.choices) && value.choices.every(isString))) &&
    (isUndefined(value.values) ||
      (isPlainObject(value.values) &&
        Object.values(value.values).every(
          (field) =>
            isString(field) ||
            isFiniteNumber(field) ||
            isBoolean(field) ||
            (isArray(field) && field.every(isString))
        )))
  )
}
