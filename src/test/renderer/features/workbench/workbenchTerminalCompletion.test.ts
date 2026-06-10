/**
 * @test-meta
 * title: 终端命令补全
 * summary: 渲染层 · 功能：验证终端 Tab 补全的去重与展示。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildWorkbenchTerminalCompletionSuggestions,
} from '../../../../renderer/src/features/workbench/models/commands/workbenchTerminalCompletion'

test('workbench terminal completion disambiguates duplicate file names', () => {
  const suggestions = buildWorkbenchTerminalCompletionSuggestions({
    commandHistory: [],
    runConfigurations: [],
    input: 'package',
    files: [
      { path: 'package.json', name: 'package.json', language: 'json' },
      { path: 'apps/web/package.json', name: 'package.json', language: 'json' },
      { path: 'packages/core/package.json', name: 'package.json', language: 'json' },
    ],
  })

  assert.equal(suggestions.length, 3)
  assert.deepEqual(
    suggestions.map((suggestion) => [suggestion.label, suggestion.detail]),
    [
      ['package.json', '.'],
      ['package.json', 'apps/web'],
      ['package.json', 'packages/core'],
    ]
  )
})

test('workbench terminal completion prefers exact file name matches', () => {
  const suggestions = buildWorkbenchTerminalCompletionSuggestions({
    commandHistory: [],
    runConfigurations: [],
    input: 'readme',
    files: [
      { path: 'docs/readme-notes.md', name: 'readme-notes.md', language: 'markdown' },
      { path: 'README.md', name: 'README.md', language: 'markdown' },
    ],
    limit: 2,
  })

  assert.equal(suggestions[0]?.label, 'README.md')
  assert.equal(suggestions[0]?.detail, '.')
})
