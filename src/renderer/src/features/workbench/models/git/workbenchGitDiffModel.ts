import { diffWordsWithSpace, structuredPatch } from 'diff'

export type WorkbenchGitDiffLineKind = 'meta' | 'hunk' | 'addition' | 'deletion' | 'context'

export interface WorkbenchGitDiffLine {
  id: string
  kind: WorkbenchGitDiffLineKind
  text: string
}

/** 行内词级片段：changed=true 的片段是本行相对配对行真正变化的部分（做强高亮）。 */
export interface WorkbenchDiffSegment {
  text: string
  changed: boolean
}

export interface WorkbenchUnifiedDiffRow {
  id: string
  kind: WorkbenchGitDiffLineKind
  oldLine: Nullable<number>
  newLine: Nullable<number>
  marker: string
  text: string
  /** 仅在与配对行做过词级 diff 的增/删行上出现，用于 JetBrains 式行内高亮。 */
  segments?: WorkbenchDiffSegment[]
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

/** 全文件 diff 一次最多渲染的行数（远大于普通 hunk diff，覆盖整份文件）。 */
const FullFileMaxDiffLines = 100_000

/** 对配对的旧/新行做词级 diff，返回该 side 的片段序列（changed 部分强高亮）。 */
function computeLineSegments(
  oldText: string,
  newText: string,
  side: 'old' | 'new'
): WorkbenchDiffSegment[] {
  const parts = diffWordsWithSpace(oldText, newText)
  const segments: WorkbenchDiffSegment[] = []
  for (const part of parts) {
    if (side === 'old') {
      if (part.added) continue
      segments.push({ text: part.value, changed: !!part.removed })
    } else {
      if (part.removed) continue
      segments.push({ text: part.value, changed: !!part.added })
    }
  }
  return segments
}

/**
 * 由两段内容（旧=历史快照，新=当前版本）生成统一 diff 行，复用与 Git 历史相同的渲染。
 * 采用 `diff` 包的 `structuredPatch`（真正的多 hunk Myers diff，与 `git diff` 行为一致），
 * 并对同一变更块里配对的删/增行做词级 diff（JetBrains 式行内高亮）。
 *
 * fullFile=true 时用超大 context，把整份文件都作为上下文展开（未改动的行也全部显示），
 * 而非只显示改动附近的若干行。
 */
export function buildWorkbenchContentDiffRows(
  path: string,
  oldContent: string,
  newContent: string,
  { fullFile = false }: { fullFile?: boolean } = {}
): WorkbenchUnifiedDiffRow[] {
  if (oldContent === newContent) return []

  const context = fullFile ? Number.MAX_SAFE_INTEGER : 3
  const patch = structuredPatch(path, path, oldContent, newContent, '', '', { context })
  if (!patch.hunks.length) return []

  const maxLines = fullFile ? FullFileMaxDiffLines : DefaultMaxDiffLines
  const rows: WorkbenchUnifiedDiffRow[] = []
  let id = 0

  for (let hunkIndex = 0; hunkIndex < patch.hunks.length; hunkIndex += 1) {
    const hunk = patch.hunks[hunkIndex]
    let oldLine = hunk.oldStart
    let newLine = hunk.newStart

    // 非全文件模式下多个 hunk 之间插一条分隔行；全文件只有一个 hunk，不需要噪音。
    if (!fullFile && hunkIndex > 0) {
      rows.push({
        id: `${id++}:hunk`,
        kind: 'hunk',
        oldLine: null,
        newLine: null,
        marker: '',
        text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      })
    }

    let pendingDeletions: string[] = []
    let pendingAdditions: string[] = []

    const flushChangeBlock = (): void => {
      const pairCount = Math.min(pendingDeletions.length, pendingAdditions.length)
      pendingDeletions.forEach((text, index) => {
        rows.push({
          id: `${id++}:del`,
          kind: 'deletion',
          oldLine: oldLine++,
          newLine: null,
          marker: '-',
          text,
          segments:
            index < pairCount
              ? computeLineSegments(text, pendingAdditions[index], 'old')
              : undefined,
        })
      })
      pendingAdditions.forEach((text, index) => {
        rows.push({
          id: `${id++}:add`,
          kind: 'addition',
          oldLine: null,
          newLine: newLine++,
          marker: '+',
          text,
          segments:
            index < pairCount
              ? computeLineSegments(pendingDeletions[index], text, 'new')
              : undefined,
        })
      })
      pendingDeletions = []
      pendingAdditions = []
    }

    for (const raw of hunk.lines) {
      if (rows.length >= maxLines) break

      const prefix = raw[0]
      const text = raw.slice(1)
      if (prefix === '-') {
        pendingDeletions.push(text)
      } else if (prefix === '+') {
        pendingAdditions.push(text)
      } else {
        flushChangeBlock()
        rows.push({
          id: `${id++}:ctx`,
          kind: 'context',
          oldLine: oldLine++,
          newLine: newLine++,
          marker: '',
          text,
        })
      }
    }
    flushChangeBlock()
    if (rows.length >= maxLines) break
  }

  return rows.slice(0, maxLines)
}

export function buildWorkbenchUntrackedPreviewDiff(content: string): string {
  if (!content) return '+'

  return content
    .split(/\r?\n/)
    .map((line) => `+${line}`)
    .join('\n')
}
