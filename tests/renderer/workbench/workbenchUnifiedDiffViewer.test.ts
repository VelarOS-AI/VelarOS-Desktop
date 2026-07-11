import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'
import { createTwoFilesPatch } from 'diff'

import {
  buildWorkbenchContentDiffRows,
  buildWorkbenchUnifiedDiffRows,
  resolveWorkbenchFullFileDiffContents,
} from '../../../src/renderer/src/features/workbench/models/git/workbenchGitDiffModel'

const WorkbenchRoot = resolve(import.meta.dir, '../../../src/renderer/src/features/workbench')
const CanonicalViewerPath = resolve(WorkbenchRoot, 'components/git/WorkbenchUnifiedDiffRows.tsx')
const CodeMirrorDiffPath = resolve(WorkbenchRoot, 'components/editor/ReadOnlyDiffCodeMirror.tsx')
const LocalHistoryPath = resolve(WorkbenchRoot, 'components/editor/FileHistoryView.tsx')
const GitDiffEditorPath = resolve(WorkbenchRoot, 'components/git/GitDiffEditorPanel.tsx')
const GitLogPath = resolve(WorkbenchRoot, 'components/git/ChangesPanelLogView.tsx')
const WorkingTreeDiffPath = resolve(WorkbenchRoot, 'components/git/ChangesPanelFileDiffPreview.tsx')
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('Workbench unified diff viewer', () => {
  test('routes local history and Git diff surfaces through the same CodeMirror viewer', () => {
    const canonicalViewer = readFileSync(CanonicalViewerPath, 'utf8')
    const codeMirrorDiff = readFileSync(CodeMirrorDiffPath, 'utf8')
    const localHistory = readFileSync(LocalHistoryPath, 'utf8')
    const gitDiffEditor = readFileSync(GitDiffEditorPath, 'utf8')
    const gitLog = readFileSync(GitLogPath, 'utf8')
    const workingTreeDiff = readFileSync(WorkingTreeDiffPath, 'utf8')
    const css = readFileSync(WorkbenchStylePath, 'utf8')

    expect(canonicalViewer).toContain('<ReadOnlyDiffCodeMirror')
    expect(localHistory).toContain('<WorkbenchUnifiedDiffRows')
    expect(localHistory).not.toContain('<ReadOnlyDiffCodeMirror')
    expect(gitDiffEditor).toContain('<WorkbenchUnifiedDiffRows')
    expect(gitLog).toContain('<WorkbenchUnifiedDiffRows')
    expect(workingTreeDiff).toContain('<WorkbenchUnifiedDiffRows')
    expect(css).toContain('.workbenchUnifiedDiffViewer')
    expect(css).not.toContain('.diffUnifiedRow {')
    expect(css).not.toContain('.gitDiffLine {')
    expect(codeMirrorDiff).not.toContain('cm-diffWordChange')
    expect(css).not.toContain('cm-diffWordChange')
    expect(gitDiffEditor).not.toContain('gitDiffHighlightWords')
    expect(gitDiffEditor).not.toContain('gitUnifiedViewer')
    expect(gitDiffEditor).not.toContain('gitDiffIgnoreWhitespace')
    expect(css).not.toContain('.diffViewerControls')
    expect(gitDiffEditor).toContain('ref={diffViewRef}')
    expect(gitDiffEditor).toContain('goToChange(-1)')
    expect(gitDiffEditor).toContain('goToChange(1)')
    expect(gitDiffEditor).toContain('<ArrowLeftIcon')
    expect(gitDiffEditor).toContain('<ArrowRightIcon')
    expect(gitDiffEditor).toContain('styles.diffViewerSummaryGroup')
    expect(css).not.toContain('min-width: 120px')
  })

  test('keeps paired Git deletion and addition lines at one background layer', () => {
    const rows = buildWorkbenchUnifiedDiffRows(
      [
        'diff --git a/channel.ts b/channel.ts',
        'index 1111111..2222222 100644',
        'old mode 100644',
        'new mode 100755',
        '--- a/channel.ts',
        '+++ b/channel.ts',
        '@@ -1,2 +1,2 @@',
        "-const channel = 'old-channel'",
        "+const channel = 'new-channel'",
        ' export default channel',
      ].join('\n')
    )
    const deletion = rows.find((row) => row.kind === 'deletion')
    const addition = rows.find((row) => row.kind === 'addition')

    expect(rows.every((row) => row.kind !== 'meta' && row.kind !== 'hunk')).toBe(true)
    expect(rows.some((row) => row.text.startsWith('diff --git') || row.text.startsWith('@@'))).toBe(
      false
    )
    expect(deletion?.text).toBe("const channel = 'old-channel'")
    expect(addition?.text).toBe("const channel = 'new-channel'")
    expect(deletion && 'segments' in deletion).toBe(false)
    expect(addition && 'segments' in addition).toBe(false)
  })

  test('reconstructs complete staged and working files from a partial-context patch', () => {
    const beforeContent = [
      'const untouchedTop = 1',
      'const before = true',
      "const channel = 'old-channel'",
      'const after = true',
      'const untouchedBottom = 2',
    ].join('\n')
    const afterContent = beforeContent.replace('old-channel', 'new-channel')
    const diff = createTwoFilesPatch(
      'a/channel.ts',
      'b/channel.ts',
      beforeContent,
      afterContent,
      '',
      '',
      {
        context: 1,
      }
    )

    expect(
      resolveWorkbenchFullFileDiffContents({
        diff,
        scope: 'staged',
        baseContent: beforeContent,
        currentContent: afterContent,
      })
    ).toEqual({ beforeContent, afterContent })
    expect(
      resolveWorkbenchFullFileDiffContents({
        diff,
        scope: 'working',
        baseContent: beforeContent,
        currentContent: afterContent,
      })
    ).toEqual({ beforeContent, afterContent })

    const rows = buildWorkbenchContentDiffRows('channel.ts', beforeContent, afterContent, {
      fullFile: true,
    })
    expect(rows[0]?.text).toBe('const untouchedTop = 1')
    expect(rows.findLast((row) => row.kind === 'context')?.text).toBe('const untouchedBottom = 2')
  })
})
