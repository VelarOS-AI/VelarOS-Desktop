/**
 * @test-meta
 * title: 工作台行号标记
 * summary: 渲染层 · 功能：验证 CodeMirror 行号点击使用断点式标记而不是整行选中。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EditorState } from '@codemirror/state'
import { test } from 'bun:test'

import {
  buildWorkbenchLineNumberMarkerSet,
  toggleWorkbenchLineNumberMarker,
  workbenchLineNumberMarkerField,
  workbenchLineNumberToDocumentPosition,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLineNumberSelection'

const testDirectory = dirname(fileURLToPath(import.meta.url))

test('workbench line number marker set resolves line numbers to document positions', () => {
  const state = EditorState.create({ doc: 'one\ntwo\nthree' })
  const markers = buildWorkbenchLineNumberMarkerSet(state, [3, 1, 3])

  assert.equal(markers.size, 2)
  assert.equal(workbenchLineNumberToDocumentPosition(state, 1), 0)
  assert.equal(workbenchLineNumberToDocumentPosition(state, 3), 8)
})

test('workbench line number marker toggle does not change editor selection', () => {
  const state = EditorState.create({
    doc: 'one\ntwo\nthree',
    extensions: [workbenchLineNumberMarkerField],
  })

  const nextState = state.update({ effects: toggleWorkbenchLineNumberMarker.of(2) }).state
  const clearedState = nextState.update({ effects: toggleWorkbenchLineNumberMarker.of(2) }).state

  assert.equal(nextState.selection.main.from, state.selection.main.from)
  assert.equal(nextState.selection.main.to, state.selection.main.to)
  assert.equal(nextState.field(workbenchLineNumberMarkerField).size, 1)
  assert.equal(clearedState.selection.main.from, state.selection.main.from)
  assert.equal(clearedState.selection.main.to, state.selection.main.to)
  assert.equal(clearedState.field(workbenchLineNumberMarkerField).size, 0)
})

test('workbench line number extension does not build EditorSelection ranges', () => {
  const source = readFileSync(
    resolve(
      testDirectory,
      '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLineNumberSelection.ts'
    ),
    'utf8'
  )

  assert.doesNotMatch(source, /EditorSelection/u)
  assert.match(source, /gutter\(\{/u)
  assert.match(source, /toggleWorkbenchLineNumberMarker/u)
})
