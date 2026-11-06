import {
  buildFileDiffSummaryFromUnifiedPatch,
  type FileChangeSummaryListEntry,
  type FileDiffSummary,
} from '@velaros-ai/ui/conversation'
import type { SystemFileChangePreviewResult } from '@velaros-ai/ui/conversation/contracts'
import { isEmpty, isNull, isUndefined, optionalWhen, sum } from '@velaros-ai/velaros/core'

import {
  type ConversationRunChanges,
  type ConversationRunFileChange,
  isReviewableRunFileChange,
} from '@shared/conversation/ConversationRunChanges'

/** 回答末尾的改动卡：清单里一个文件一行；合计按列出的文件算，文件数带上没列出的。 */
export interface MessageFileChangeSummaryModel {
  entries: FileChangeSummaryListEntry[]
  fileCount: number
  omittedFiles: number
  totalAdded: number
  totalRemoved: number
  statsOmitted: boolean
}

/** 补丁超出上限没带时那一行说明，宿主按界面语言给。 */
interface RunFileDiffLabels {
  patchOmitted: string
}

interface PatchLine {
  kind: ' ' | '+' | '-'
  text: string
}

interface PatchHunk {
  newStart: number
  newCount: number
  lines: PatchLine[]
}

/** 一段统一 diff 补丁读成的 hunk，外加两边末尾各有没有标「文件末尾没有换行」。 */
interface ParsedPatch {
  hunks: PatchHunk[]
  oldMissingNewline: boolean
  newMissingNewline: boolean
}

/** hunk 头：旧文件的行数（可省，省了是 1）、新文件的起始行号与行数。 */
const PatchHunkHeader = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u

/**
 * 一次运行的本轮改动画成改动卡的模型。条目携带所属项目根，打开及审核不依赖当前活动项目。
 * 补丁超出上限没带的文件只给计数与一行说明。
 */
export function buildMessageFileChangeSummaryModel(
  changes: Nullable<ConversationRunChanges>,
  labels: RunFileDiffLabels
): MessageFileChangeSummaryModel {
  const entries = (changes?.files ?? [])
    .filter(isReviewableRunFileChange)
    .map((file): FileChangeSummaryListEntry => {
      const statsOmitted =
        file.statsOmitted ?? (file.patchOmitted && file.additions === 0 && file.deletions === 0)
      return {
        key: JSON.stringify([file.root ?? changes?.root, file.path]),
        rootPath: file.root ?? changes?.root,
        path: file.path,
        added: file.additions,
        removed: file.deletions,
        addedLabel: optionalWhen(statsOmitted, '+?'),
        removedLabel: optionalWhen(statsOmitted, '-?'),
        diffSummaries: file.patches?.length
          ? file.patches.map((patch) =>
              buildRunFileDiffSummary({ ...file, patch, patchOmitted: false }, labels)
            )
          : [buildRunFileDiffSummary(file, labels)],
      }
    })
  const omittedFiles = changes?.omittedFiles ?? 0
  return {
    entries,
    fileCount: entries.length + omittedFiles,
    omittedFiles,
    totalAdded: sum(entries, (entry) => entry.added),
    totalRemoved: sum(entries, (entry) => entry.removed),
    statsOmitted: entries.some((entry) => entry.addedLabel === '+?'),
  }
}

/**
 * 「审核」给项目舞台开对比页签用的前后全文：新建的文件前面是空，删掉的后面是空，两边都整段在补丁里；改过的
 * 拿此刻的内容（`current`）按补丁倒推回改动之前，对不上（这之后又被改过、读不全）就不给，舞台只开能开的。
 * 二进制和没带补丁的文件不给。
 */
export function buildRunChangePreview(
  file: ConversationRunFileChange,
  current: Nullable<string>
): Nullable<SystemFileChangePreviewResult> {
  if (!isReviewableRunFileChange(file) || !file.patch) return null
  const patch = parseUnifiedPatch(file.patch)
  if (!patch) return null
  switch (file.status) {
    case 'added':
      return runChangePreview(file, '', joinLines(sideLines(patch, '+'), !patch.newMissingNewline))
    case 'deleted':
      return runChangePreview(file, joinLines(sideLines(patch, '-'), !patch.oldMissingNewline), '')
    case 'modified': {
      if (isNull(current)) return null
      const before = reverseApplyPatch(current, patch)
      return isNull(before) ? null : runChangePreview(file, before, current)
    }
  }
}

function buildRunFileDiffSummary(
  file: ConversationRunFileChange,
  labels: RunFileDiffLabels
): FileDiffSummary {
  if (file.patchOmitted)
    return {
      added: file.additions,
      removed: file.deletions,
      rows: [
        { kind: 'context', oldLineNumber: null, newLineNumber: null, text: labels.patchOmitted },
      ],
    }
  return buildFileDiffSummaryFromUnifiedPatch(file.patch, {
    additions: file.additions,
    deletions: file.deletions,
    binary: false,
  })
}

function runChangePreview(
  file: ConversationRunFileChange,
  beforeContent: string,
  afterContent: string
): SystemFileChangePreviewResult {
  return {
    changeId: file.path,
    path: file.path,
    created: file.status === 'added',
    deleted: file.status === 'deleted',
    rolledBack: false,
    revertAvailable: false,
    beforeContent,
    afterContent,
  }
}

/**
 * 读 git 给的单文件补丁：hunk 体按头里的行数读完为止，之间的文件头不算；`\` 行标注上一行「文件末尾没有换行」。
 * 行里的 `\r` 原样留着，与按 `\n` 切开的文件内容同一口径。形状不对（hunk 里出现认不出的行）为 null。
 */
function parseUnifiedPatch(patch: string): Nullable<ParsedPatch> {
  const parsed: ParsedPatch = { hunks: [], oldMissingNewline: false, newMissingNewline: false }
  let hunk: Nullable<PatchHunk> = null
  let remainingOld = 0
  let remainingNew = 0
  let lastKind: Nullable<PatchLine['kind']> = null
  const lines = patch.split('\n')
  // 补丁以换行结尾时切出来的最后一段空串不是一行。
  if (patch.endsWith('\n')) lines.pop()
  for (const line of lines) {
    const header = PatchHunkHeader.exec(line)
    if (header) {
      hunk = { newStart: +header[2]!, newCount: readHunkCount(header[3]), lines: [] }
      parsed.hunks.push(hunk)
      remainingOld = readHunkCount(header[1])
      remainingNew = hunk.newCount
      lastKind = null
      continue
    }
    if (line.startsWith('\\')) {
      if (lastKind !== '+') parsed.oldMissingNewline = true
      if (lastKind !== '-') parsed.newMissingNewline = true
      continue
    }
    if (!hunk || (remainingOld <= 0 && remainingNew <= 0)) continue
    const kind = isEmpty(line) ? ' ' : line[0]
    if (kind !== ' ' && kind !== '+' && kind !== '-') return null
    if (kind !== '+') remainingOld -= 1
    if (kind !== '-') remainingNew -= 1
    hunk.lines.push({ kind, text: line.slice(1) })
    lastKind = kind
  }
  return parsed
}

function readHunkCount(value?: string): number {
  return isUndefined(value) ? 1 : +value
}

function sideLines(patch: ParsedPatch, kind: '+' | '-'): string[] {
  return patch.hunks.flatMap((hunk) =>
    hunk.lines.filter((line) => line.kind === kind).map((line) => line.text)
  )
}

/**
 * 把补丁倒着套在改动之后的内容上：每个 hunk 在新文件里的那几行（上下文与新增）必须逐行对得上，换成上下文与
 * 删掉的那几行；hunk 之间原样保留。对不上为 null。
 */
function reverseApplyPatch(after: string, patch: ParsedPatch): Nullable<string> {
  const trailingNewline = after.endsWith('\n')
  const lines = isEmpty(after) ? [] : (trailingNewline ? after.slice(0, -1) : after).split('\n')
  const before: string[] = []
  let cursor = 0
  for (const hunk of patch.hunks) {
    // 新文件这一侧行数为零时，起始行号指的是插入点之前那一行。
    const start = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1
    if (start < cursor || start > lines.length) return null
    before.push(...lines.slice(cursor, start))
    let position = start
    for (const line of hunk.lines) {
      if (line.kind === '-') {
        before.push(line.text)
        continue
      }
      if (lines[position] !== line.text) return null
      if (line.kind === ' ') before.push(line.text)
      position += 1
    }
    cursor = position
  }
  before.push(...lines.slice(cursor))
  const beforeTrailingNewline = patch.oldMissingNewline
    ? false
    : patch.newMissingNewline || trailingNewline || isEmpty(lines)
  return joinLines(before, beforeTrailingNewline)
}

function joinLines(lines: readonly string[], trailingNewline: boolean): string {
  if (isEmpty(lines)) return ''
  return trailingNewline ? `${lines.join('\n')}\n` : lines.join('\n')
}
