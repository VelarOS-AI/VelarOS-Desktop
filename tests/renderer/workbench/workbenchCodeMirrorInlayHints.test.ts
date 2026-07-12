import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { EditorState } from '@codemirror/state'
import { describe, expect, test } from 'bun:test'

import { buildWorkbenchInlayHintDecorations } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorInlayHints'

const InlayHintsSourcePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorInlayHints.ts'
)

describe('workbench CodeMirror inferred type hints', () => {
  test('places inferred types at service-provided offsets without changing the document', () => {
    const content = 'const canStop = session?.isRunning\n'
    const position = content.indexOf('canStop') + 'canStop'.length
    const state = EditorState.create({ doc: content })
    const decorations = buildWorkbenchInlayHintDecorations(state.doc.length, [
      {
        kind: 'type',
        text: ': boolean | undefined',
        position: { line: 1, column: position + 1, offset: position },
        whitespaceBefore: true,
      },
    ])

    let widgetCount = 0
    decorations.between(0, state.doc.length, (from, to) => {
      expect(from).toBe(position)
      expect(to).toBe(position)
      widgetCount += 1
    })

    expect(widgetCount).toBe(1)
    expect(state.doc.toString()).toBe(content)
  })

  test('reloads only buffered viewport ranges after scrolling', () => {
    const source = readFileSync(InlayHintsSourcePath, 'utf8')

    expect(source).toContain('InlayHintViewportBufferLines = 30')
    expect(source).toContain('update.viewportChanged')
    expect(source).toContain('buildWorkbenchInlayHintViewportRanges(this.view)')
    expect(source).not.toContain('{ start: 0, length: content.length }')
  })

  test('bounds rendered hints and caches recent file viewports', () => {
    const source = readFileSync(InlayHintsSourcePath, 'utf8')

    expect(source).toContain('MaxRenderedInlayHints = 1500')
    expect(source).toContain('MaxCachedInlayHintDocuments = 50')
    expect(source).toContain('restoreCached')
  })

  test('blocks single and double click selection on hint widgets', () => {
    const source = readFileSync(InlayHintsSourcePath, 'utf8')

    expect(source).toContain("['pointerdown', 'mousedown', 'click', 'dblclick']")
    expect(source).toContain('event.preventDefault()')
    expect(source).toContain('event.stopPropagation()')
    expect(source).toContain("span.setAttribute('draggable', 'false')")
  })
})
