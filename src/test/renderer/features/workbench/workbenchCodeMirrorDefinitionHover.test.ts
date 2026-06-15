/**
 * @test-meta
 * title: CodeMirror 定义 hover 下划线
 * summary: 渲染层 · 功能：验证 Cmd/Ctrl 悬停可跳转符号时显示下划线提示。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EditorState } from '@codemirror/state'
import { test } from 'bun:test'

import {
  setWorkbenchDefinitionHoverRange,
  workbenchDefinitionHoverField,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorDefinitionHover'

const testDirectory = dirname(fileURLToPath(import.meta.url))

test('workbench definition hover decoration toggles and clears an identifier range', () => {
  const state = EditorState.create({
    doc: 'const answer = value',
    extensions: [workbenchDefinitionHoverField],
  })

  const hoveredState = state.update({
    effects: setWorkbenchDefinitionHoverRange.of({ from: 6, to: 12 }),
  }).state
  const clearedState = hoveredState.update({
    effects: setWorkbenchDefinitionHoverRange.of(null),
  }).state

  assert.equal(hoveredState.field(workbenchDefinitionHoverField).size, 1)
  assert.equal(clearedState.field(workbenchDefinitionHoverField).size, 0)
})

test('CodeMirrorEditor wires modifier hover to definition underline styling', () => {
  const editor = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/components/editor/CodeMirrorEditor.tsx'
    ),
    'utf8'
  )
  const styles = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/styles/features/workbench/WorkbenchPage.module.css'
    ),
    'utf8'
  )

  assert.match(editor, /setWorkbenchDefinitionHoverRange\.of/u)
  assert.match(editor, /mousemove:/u)
  assert.match(editor, /keydown:/u)
  assert.match(editor, /keyup:/u)
  assert.match(editor, /blur:/u)
  assert.match(editor, /mouseleave:/u)
  assert.match(styles, /\.cm-workbenchDefinitionHoverLink/u)
})
