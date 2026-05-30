import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ToolCategoryToolNames } from '../../main/tools/ToolCollections'
import { messages } from '../../renderer/src/i18n/messages'

test('registered tools have localized names and descriptions', () => {
  const toolNames = Object.values(ToolCategoryToolNames).flat().sort()

  for (const locale of Object.keys(messages) as Array<keyof typeof messages>) {
    const localizedNames = messages[locale].tools.toolNames
    const localizedDescriptions = messages[locale].tools.toolDescriptions

    assert.deepEqual(
      toolNames.filter((toolName) => !(toolName in localizedNames)),
      [],
      `${locale} is missing toolNames entries`
    )
    assert.deepEqual(
      toolNames.filter((toolName) => !(toolName in localizedDescriptions)),
      [],
      `${locale} is missing toolDescriptions entries`
    )
  }
})
