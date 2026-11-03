import type {
  InteractionAnswer,
  InteractionBlock,
  InteractionField,
  InteractionOption,
  InteractionValue,
  TextBlock,
} from '@velaros/ipc/protocol'

import {
  isArray,
  isBoolean,
  isNonBlankString,
  isNumber,
  isRecord,
  isString,
  isTrue,
  optionalWhen,
} from '@velaros-ai/velaros/core'

import type { ProductConversationContentBlock } from './ProductConversation'

/** 这一版认得的块类型，按块联合穷举：新增块忘了登记会编译不过，而不是在读入时被当成认不出来的块去掉。 */
const ProductConversationBlockTypes = new Set(
  Object.keys({
    text: true,
    thinking: true,
    'tool-call': true,
    'script-execution': true,
    interaction: true,
    widget: true,
    'assistant-generated-file': true,
    'assistant-source': true,
  } satisfies Record<ProductConversationContentBlock['type'], true>)
)

export function isProductConversationContentBlock(
  value: unknown
): value is ProductConversationContentBlock {
  return isRecord(value) && isString(value.type) && ProductConversationBlockTypes.has(value.type)
}

/**
 * 读入旧会话时换掉已经退役的块，认不出来的块不再让整段会话读不进来：流式 HTML 制品转成一段 ```html 代码的
 * 正文，内容不丢、不再渲染；旧运行时的动作卡与提问卡转成回看用的交互卡；其余认不出来的块（没有来源的产品卡、
 * 别的版本写下的块）去掉。块都认得的消息原样返回，同一个对象，下游按引用做的缓存不受影响。
 */
export function replaceRetiredConversationBlocks<Message extends { blocks: readonly unknown[] }>(
  message: Message
): Message {
  if (message.blocks.every(isProductConversationContentBlock)) return message
  return { ...message, blocks: message.blocks.flatMap(replaceRetiredBlock) } as Message
}

function replaceRetiredBlock(block: unknown): unknown[] {
  if (isProductConversationContentBlock(block)) return [block]
  if (!isRecord(block)) return []
  switch (block.type) {
    case 'html-artifact':
      return [htmlArtifactText(block)]
    case 'user-action-card':
      return actionCardInteraction(block)
    default:
      return []
  }
}

/** 标题一行，下面是 HTML 源码的代码块；源码里有三个反引号时围栏多用一个。 */
function htmlArtifactText(block: Record<string, unknown>): TextBlock {
  const html = isString(block.html) ? block.html : ''
  const fence = html.includes('```') ? '````' : '```'
  const code = `${fence}html\n${html}\n${fence}`
  return {
    type: 'text',
    text: isNonBlankString(block.title) ? `${block.title.trim()}\n\n${code}` : code,
  }
}

/**
 * 旧的动作卡：带表单的（旧提问卡）是表单卡，其余是确认卡。当时作答的结果随块存着，批准或提交了算已回答，
 * 否则算拒绝；没有结果的已经不会再有人回答，算失效。
 */
function actionCardInteraction(block: Record<string, unknown>): InteractionBlock[] {
  const card = block.card
  if (!isRecord(card) || !isString(card.id)) return []
  const fields =
    isRecord(card.form) && isArray(card.form.fields) ? card.form.fields.flatMap(formField) : []
  const resolution = optionalWhen(isRecord, block.resolution)
  const interaction: InteractionBlock = {
    type: 'interaction',
    id: card.id,
    kind: fields.length > 0 ? 'form' : 'confirm',
    message: [card.title, card.description, artifactLine(card.artifact)]
      .filter(isNonBlankString)
      .map((text) => text.trim())
      .join('\n'),
    status: resolution ? (isTrue(resolution.approved) ? 'answered' : 'declined') : 'expired',
  }
  if (fields.length > 0) interaction.fields = fields
  if (resolution) interaction.answer = resolutionAnswer(resolution, fields.length > 0)
  return [interaction]
}

/** 卡上附的文档（旧方案卡的完整方案）写成一行路径，回看时还找得到。 */
function artifactLine(artifact: unknown): string | undefined {
  if (!isRecord(artifact) || !isNonBlankString(artifact.path)) return undefined
  return isNonBlankString(artifact.label) ? `${artifact.label}：${artifact.path}` : artifact.path
}

function resolutionAnswer(resolution: Record<string, unknown>, form: boolean): InteractionAnswer {
  if (!isTrue(resolution.approved)) {
    const declined: InteractionAnswer = { declined: true }
    if (isNonBlankString(resolution.message)) declined.reason = resolution.message
    return declined
  }
  if (!form) return { approved: true }
  const values: Record<string, InteractionValue> = {}
  if (isRecord(resolution.values))
    for (const [id, value] of Object.entries(resolution.values))
      if (isInteractionValue(value)) values[id] = value
  return { values }
}

function formField(field: unknown): InteractionField[] {
  if (!isRecord(field) || !isString(field.id)) return []
  const base = { id: field.id, label: isString(field.label) ? field.label : '' }
  switch (field.type) {
    case 'radio':
    case 'select':
    case 'checkboxes': {
      const choice: InteractionField = {
        ...base,
        kind: 'choice',
        options: formOptions(field.options),
      }
      if (field.type === 'checkboxes') choice.multiple = true
      return [choice]
    }
    case 'checkbox':
      return [{ ...base, kind: 'boolean' }]
    case 'number':
      return [{ ...base, kind: 'number' }]
    default:
      return [{ ...base, kind: 'text' }]
  }
}

function formOptions(options: unknown): InteractionOption[] {
  if (!isArray(options)) return []
  return options.flatMap((option) => {
    if (!isRecord(option) || !isString(option.value)) return []
    const view: InteractionOption = {
      id: option.value,
      label: isString(option.label) ? option.label : option.value,
    }
    if (isNonBlankString(option.description)) view.description = option.description
    if (isTrue(option.recommended)) view.recommended = true
    return [view]
  })
}

function isInteractionValue(value: unknown): value is InteractionValue {
  return (
    isString(value) ||
    isNumber(value) ||
    isBoolean(value) ||
    (isArray(value) && value.every(isString))
  )
}
