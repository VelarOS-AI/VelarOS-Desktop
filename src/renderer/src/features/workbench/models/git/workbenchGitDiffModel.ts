import { structuredPatch } from 'diff'

export type WorkbenchGitDiffLineKind = 'meta' | 'hunk' | 'addition' | 'deletion' | 'context'

export interface WorkbenchGitDiffLine {
  id: string
  kind: WorkbenchGitDiffLineKind
  text: string
}

export interface WorkbenchUnifiedDiffRow {
  id: string
  kind: WorkbenchGitDiffLineKind
  oldLine: Nullable<number>
  newLine: Nullable<number>
  marker: string
  text: string
}

const DefaultMaxDiffLines = 220

function getDiffLineKind(line: string): WorkbenchGitDiffLineKind {
  if (line.startsWith('@@')) return 'hunk'

  if (line.startsWith('+') && !line.startsWith('+++')) return 'addition'

  if (line.startsWith('-') && !line.startsWith('---')) return 'deletion'

  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('---') ||
    line.startsWith('+++') ||
    line.startsWith('new file mode') ||
    line.startsWith('deleted file mode') ||
    line.startsWith('similarity index') ||
    line.startsWith('rename from') ||
    line.startsWith('rename to')
  ) return 'meta'

  return 'context'
}

export function buildWorkbenchGitDiffLines(
  diff: string,
  maxLines = DefaultMaxDiffLines
): WorkbenchGitDiffLine[] {
  return diff
    .split(/\r?\n/)
    .slice(0, Math.max(1, maxLines))
    .map((line, index) => ({
      id: `${index}:${line.slice(0, 32)}`,
      kind: getDiffLineKind(line),
      text: line || ' ',
    }))
}

export function buildWorkbenchUnifiedDiffRows(
  diff: string,
  maxLines = DefaultMaxDiffLines
): WorkbenchUnifiedDiffRow[] {
  let oldLine = 0
  let newLine = 0

  return diff
    .split(/\r?\n/)
    .slice(0, Math.max(1, maxLines))
    .map((line, index) => {
      const kind = getDiffLineKind(line)
      const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)

      if (hunkMatch) {
        oldLine = +hunkMatch[1]
        newLine = +hunkMatch[2]
        return {
          id: `${index}:hunk:${line.slice(0, 24)}`,
          kind,
          oldLine: null,
          newLine: null,
          marker: '',
          text: line,
        }
      }

      switch (kind) {
        case 'addition': {
          return {
          id: `${index}:add:${newLine}`,
          kind,
          oldLine: null,
          newLine: newLine++,
          marker: '+',
          text: line.slice(1) || ' ',
        }
        }
        case 'deletion': {
          return {
          id: `${index}:del:${oldLine}`,
          kind,
          oldLine: oldLine++,
          newLine: null,
          marker: '-',
          text: line.slice(1) || ' ',
        }
        }
        case 'context': {
          return {
          id: `${index}:ctx:${oldLine}:${newLine}`,
          kind,
          oldLine: oldLine++,
          newLine: newLine++,
          marker: '',
          text: line.startsWith(' ') ? line.slice(1) || ' ' : line || ' ',
        }
        }
        default: {
          return {
        id: `${index}:meta:${line.slice(0, 24)}`,
        kind,
        oldLine: null,
        newLine: null,
        marker: '',
        text: line || ' ',
      }
        }
      }
    })
}

/**
 * 由两段内容（旧=历史快照，新=当前版本）生成统一 diff 行，复用与 Git 历史相同的渲染。
 * 采用 `diff` 包的 `structuredPatch`（真正的多 hunk Myers diff，与 `git diff` 行为一致）。
 */
export function buildWorkbenchContentDiffRows(
  path: string,
  oldContent: string,
  newContent: string,
  maxLines = DefaultMaxDiffLines
): WorkbenchUnifiedDiffRow[] {
  if (oldContent === newContent) return []

  const patch = structuredPatch(path, path, oldContent, newContent, '', '', { context: 3 })
  if (!patch.hunks.length) return []

  const lines: string[] = []
  for (const hunk of patch.hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`)
    for (const line of hunk.lines) lines.push(line)
  }

  return buildWorkbenchUnifiedDiffRows(lines.join('\n'), maxLines)
}

export function buildWorkbenchUntrackedPreviewDiff(content: string): string {
  if (!content) return '+'

  return content
    .split(/\r?\n/)
    .map((line) => `+${line}`)
    .join('\n')
}
