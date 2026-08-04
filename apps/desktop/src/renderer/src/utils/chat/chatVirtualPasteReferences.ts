import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty } from '@velaros-ai/core'

export const ChatComposerVirtualPasteMinChars = 8_000

const VirtualPasteMarkerPrefix = '{{paste:'
const VirtualPasteMarkerSuffix = '}}'

export interface ChatVirtualPasteReference {
  id: string
  marker: string
  title: string
  charCount: number
  lineCount: number
  createdAt: number
}

export function createVirtualPasteMarker(id: string): string {
  return `${VirtualPasteMarkerPrefix}${id}${VirtualPasteMarkerSuffix}`
}

export function formatVirtualPasteReference(
  reference: ChatVirtualPasteReference,
  locale: AppLocale
): string {
  const charUnit = locale === 'zh-CN' ? '字符' : 'chars'
  const lineUnit = locale === 'zh-CN' ? '行' : 'lines'

  return `粘贴索引 ${reference.id}: ${reference.title} (${reference.charCount} ${charUnit}, ${reference.lineCount} ${lineUnit})`
}

export function formatVirtualPasteReferencesForMessage(input: {
  text: string
  references: readonly ChatVirtualPasteReference[]
  locale: AppLocale
}): string {
  let nextText = input.text.trim()
  const appendedReferences: ChatVirtualPasteReference[] = []

  for (const reference of input.references) {
    const formatted = formatVirtualPasteReference(reference, input.locale)

    if (nextText.includes(reference.marker)) {
      nextText = nextText.split(reference.marker).join(formatted)
    } else {
      appendedReferences.push(reference)
    }
  }

  if (isEmpty(appendedReferences)) return nextText

  const appendedText = appendedReferences
    .map((reference) => formatVirtualPasteReference(reference, input.locale))
    .join('\n')

  return [nextText, appendedText].filter((part) => !isBlank(part)).join('\n\n')
}
