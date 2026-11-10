import type { AppLocale } from '@velaros/ipc/protocol'

import { isBlank, isEmpty } from '@velaros-ai/velaros/core'

import { translateMessage } from '@/i18n/core/i18n.shared'

export interface ChatVirtualPasteReference {
  id: string
  marker: string
  title: string
  charCount: number
  lineCount: number
  createdAt: number
}

function formatVirtualPasteReference(
  reference: ChatVirtualPasteReference,
  locale: AppLocale
): string {
  return translateMessage(locale, 'chat.virtualPasteReference', { ...reference })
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
