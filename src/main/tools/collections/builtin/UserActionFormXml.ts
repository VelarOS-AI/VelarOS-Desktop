import { getLanguageService, type Node as HtmlNode } from 'vscode-html-languageservice'
import { TextDocument } from 'vscode-languageserver-textdocument'

import type {
  UserActionForm,
  UserActionFormField,
  UserActionFormFieldType,
  UserActionFormOption,
  UserActionFormValue,
} from '@shared/types'

type ParseUserActionFormXmlResult =
  | {
      ok: true
      form: UserActionForm
    }
  | {
      ok: false
      reason: string
      details: string[]
    }

const FormFieldTypes = new Set<UserActionFormFieldType>([
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'checkbox',
  'checkboxes',
])
const OptionFieldTypes = new Set<UserActionFormFieldType>(['select', 'radio', 'checkboxes'])
const MaxFormXmlLength = 8000
const MaxFields = 12
const MaxOptions = 12
const FormIdPattern = /^[A-Za-z][\w-]{0,63}$/

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

function readAttribute(node: HtmlNode, name: string): Nullable<string> {
  const raw = node.attributes?.[name]
  if (!isPresent(raw)) {
    return null
  }

  const unquoted = raw.replace(/^["']|["']$/g, '')
  const decoded = decodeXmlEntities(unquoted).trim()
  return decoded.isBlank ? null : decoded
}

function readBooleanAttribute(node: HtmlNode, name: string, defaultValue = false): boolean {
  const raw = readAttribute(node, name)
  if (!raw) {
    return defaultValue
  }

  return ['true', '1', 'yes', 'required'].includes(raw.toLowerCase())
}

function readNumberAttribute(
  node: HtmlNode,
  name: string,
  details: string[],
  context: string
): Nullable<number> {
  const raw = readAttribute(node, name)
  if (!raw) {
    return null
  }

  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    details.push(`${context}.${name} 必须是数字。`)
    return null
  }

  return parsed
}

function nodeIsClosed(node: HtmlNode): boolean {
  return !isFalse((node as { closed?: boolean }).closed)
}

function directChildren(node: HtmlNode, tag: string): HtmlNode[] {
  return node.children.filter((child) => child.tag === tag)
}

function readOptions(
  fieldNode: HtmlNode,
  details: string[],
  fieldId: string
): UserActionFormOption[] {
  const seen = new Set<string>()

  return directChildren(fieldNode, 'option').flatMap(
    (optionNode, index): UserActionFormOption[] => {
      const context = `field[${fieldId}].option[${index + 1}]`
      const value = readAttribute(optionNode, 'value')
      const label = readAttribute(optionNode, 'label')

      if (!nodeIsClosed(optionNode)) {
        details.push(`${context} 未闭合。`)
      }
      if (!value) {
        details.push(`${context}.value 必填。`)
        return []
      }
      if (!label) {
        details.push(`${context}.label 必填。`)
        return []
      }
      if (seen.has(value)) {
        details.push(`${context}.value 重复：${value}。`)
        return []
      }
      if (value.length > 120 || label.length > 120) {
        details.push(`${context}.value 和 label 最多 120 个字符。`)
        return []
      }

      seen.add(value)
      return [
        {
          value,
          label,
          description: toOptional(readAttribute(optionNode, 'description')),
        },
      ]
    }
  )
}

function readDefaultValue(
  fieldNode: HtmlNode,
  fieldType: UserActionFormFieldType,
  details: string[],
  context: string
): UserActionFormValue | undefined {
  const raw = readAttribute(fieldNode, 'default')
  if (!raw) {
    return undefined
  }

  switch (fieldType) {
    case 'checkbox': {
      return ['true', '1', 'yes', 'checked'].includes(raw.toLowerCase())
    }
    case 'checkboxes': {
      return raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => !item.isBlank)
    }
  }
  if (fieldType === 'number') {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) {
      details.push(`${context}.default 必须是数字。`)
      return undefined
    }
    return parsed
  }

  return raw
}

function readField(
  node: HtmlNode,
  index: number,
  details: string[]
): Nullable<UserActionFormField> {
  const context = `field[${index + 1}]`
  const id = readAttribute(node, 'id')
  const type = readAttribute(node, 'type') as Nullable<UserActionFormFieldType>
  const label = readAttribute(node, 'label')

  if (!nodeIsClosed(node)) {
    details.push(`${context} 未闭合。`)
  }
  if (!id) {
    details.push(`${context}.id 必填。`)
  } else if (!FormIdPattern.test(id)) {
    details.push(`${context}.id 只能使用字母开头的字母、数字、下划线或短横线。`)
  }
  if (!type) {
    details.push(`${context}.type 必填。`)
  } else if (!FormFieldTypes.has(type)) {
    details.push(`${context}.type 不支持：${type}。`)
  }
  if (!label) {
    details.push(`${context}.label 必填。`)
  }

  if (!id || !type || !FormFieldTypes.has(type) || !label) {
    return null
  }

  const options = readOptions(node, details, id)
  if (OptionFieldTypes.has(type) && options.isEmpty) {
    details.push(`${context} 类型为 ${type} 时至少需要一个 option。`)
  }
  if (!OptionFieldTypes.has(type) && !options.isEmpty) {
    details.push(`${context} 类型为 ${type} 时不能包含 option。`)
  }
  if (options.length > MaxOptions) {
    details.push(`${context} 最多包含 ${MaxOptions} 个 option。`)
  }

  const maxLength = readNumberAttribute(node, 'maxLength', details, context)
  const field: UserActionFormField = {
    id,
    type,
    label,
    required: readBooleanAttribute(node, 'required'),
    placeholder: toOptional(readAttribute(node, 'placeholder')),
    help: toOptional(readAttribute(node, 'help')),
    options: optionalWhenLazy((OptionFieldTypes.has(type)), () => options.slice(0, MaxOptions)),
    min:
      optionalWhenLazy((type === 'number'), () => toOptional(readNumberAttribute(node, 'min', details, context))),
    max:
      optionalWhenLazy((type === 'number'), () => toOptional(readNumberAttribute(node, 'max', details, context))),
    step:
      optionalWhenLazy((type === 'number'), () => toOptional(readNumberAttribute(node, 'step', details, context))),
    maxLength:
      optionalWhenLazy(
        (type === 'text' || type === 'textarea') && isNumber(maxLength), () => Math.min(Math.max(Math.round(maxLength!), 1), 2000)
      ),
    defaultValue: readDefaultValue(node, type, details, context),
  }

  if (isNumber(field.min) && isNumber(field.max) && field.min > field.max) {
    details.push(`${context}.min 不能大于 max。`)
  }

  return field
}

export function parseUserActionFormXml(xml: string): ParseUserActionFormXmlResult {
  const trimmed = xml.trim()
  const details: string[] = []

  if (trimmed.isBlank) {
    return { ok: false, reason: 'formXml 不能为空。', details: [] }
  }
  if (trimmed.length > MaxFormXmlLength) {
    return {
      ok: false,
      reason: `formXml 过长，最多 ${MaxFormXmlLength} 个字符。`,
      details: [],
    }
  }

  const document = TextDocument.create('velaros://user-action-form.xml', 'html', 0, trimmed)
  const html = getLanguageService().parseHTMLDocument(document)
  const roots = html.roots.filter((node) => !!node.tag)
  if (roots.length !== 1 || roots[0]?.tag !== 'form') {
    return {
      ok: false,
      reason: 'formXml 必须只有一个 <form> 根节点。',
      details: roots.map((node) => `发现根节点：<${node.tag}>`),
    }
  }

  const root = roots[0]
  if (!nodeIsClosed(root)) {
    details.push('<form> 未闭合。')
  }

  const fields = directChildren(root, 'field').flatMap((node, index): UserActionFormField[] => {
    const field = readField(node, index, details)
    return field ? [field] : []
  })
  const seenFieldIds = new Set<string>()
  fields.forEach((field) => {
    if (seenFieldIds.has(field.id)) {
      details.push(`field.id 重复：${field.id}。`)
    }
    seenFieldIds.add(field.id)
  })
  root.children
    .filter((node) => node.tag && node.tag !== 'field')
    .forEach((node) => details.push(`<form> 只支持直接包含 <field>，不支持 <${node.tag}>。`))

  if (fields.isEmpty) {
    details.push('<form> 至少需要一个 <field>。')
  }
  if (fields.length > MaxFields) {
    details.push(`<form> 最多包含 ${MaxFields} 个 <field>。`)
  }

  if (!details.isEmpty) {
    return {
      ok: false,
      reason: '表单 XML 不符合规则。',
      details,
    }
  }

  const layout = readAttribute(root, 'layout')
  return {
    ok: true,
    form: {
      layout: layout === 'grid' ? 'grid' : 'stack',
      submitLabel: toOptional(readAttribute(root, 'submitLabel')),
      cancelLabel: toOptional(readAttribute(root, 'cancelLabel')),
      fields: fields.slice(0, MaxFields),
    },
  }
}
