import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  addWorkbenchComment,
  getWorkbenchComment,
  removeWorkbenchComment,
  updateWorkbenchCommentBody,
} from '../../../src/renderer/src/features/workbench/models/comments/workbenchCommentStore'

const CommentExtensionPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/editor/workbenchCommentExtension.ts'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench editor comment bubble', () => {
  test('keeps the bubble interactive across the marker gap and while editing', () => {
    const source = readFileSync(CommentExtensionPath, 'utf8')

    expect(source).toContain("'.cm-workbenchCommentMarkerBubble::after'")
    expect(source).toContain("height: '6px'")
    expect(source).toContain('.cm-workbenchCommentMarker:focus-within')
    expect(source).toContain("bubble.classList.add('is-editing')")
    expect(source).toContain(
      'bubble.addEventListener(eventName, (event) => event.stopPropagation())'
    )
    expect(source).toContain('public ignoreEvent(): boolean {')
    expect(source).toContain('return true')
    expect(source).toContain("backgroundColor: 'var(--workbench-editor-tooltip-bg, #ffffff)'")
    expect(source).toContain("borderColor: 'var(--workbench-editor-comment-marker-fg, #b45309)'")
    expect(source).toContain(
      "backgroundColor: 'var(--workbench-editor-comment-marker-bg, rgba(245, 158, 11, 0.18))'"
    )
  })

  test('uses the comment orange for both new and existing comment editors', () => {
    const source = readFileSync(WorkbenchStylePath, 'utf8')
    const focusBlock = source.match(/\.editorCommentInput:focus\s*\{[^}]+\}/u)?.[0] ?? ''
    const primaryBlock =
      source.match(/\.editorCommentActions button\[data-variant='primary'\]\s*\{[^}]+\}/u)?.[0] ??
      ''

    expect(focusBlock).toContain('--workbench-editor-comment-marker-fg')
    expect(primaryBlock).toContain('--workbench-editor-comment-marker-fg')
    expect(primaryBlock).toContain('--workbench-editor-comment-marker-bg')
    expect(focusBlock).not.toContain('--workbench-accent')
    expect(primaryBlock).not.toContain('--workbench-accent')
  })

  test('updates and trims an existing comment body without accepting an empty replacement', () => {
    const comment = addWorkbenchComment({
      projectRoot: '/tmp/comment-edit-test',
      path: 'src/index.ts',
      startLine: 1,
      endLine: 1,
      snippet: 'const value = 1',
      body: 'before',
      language: 'ts',
    })

    try {
      updateWorkbenchCommentBody(comment.id, '  after  ')
      expect(getWorkbenchComment(comment.id)?.body).toBe('after')

      updateWorkbenchCommentBody(comment.id, '   ')
      expect(getWorkbenchComment(comment.id)?.body).toBe('after')
    } finally {
      removeWorkbenchComment(comment.id)
    }
  })
})
