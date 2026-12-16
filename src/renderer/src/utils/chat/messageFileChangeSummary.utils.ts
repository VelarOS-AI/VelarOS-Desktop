import {
  buildFileDiffSummaryFromUnifiedPatch,
  type FileChangeSummaryListEntry,
  type FileDiffSummary,
} from '@velaros-ai/ui/conversation'
import { isEmpty, isPresent, optionalWhen, sum } from '@velaros-ai/velaros/core'

import {
  type ConversationRunFileChange,
  type RunFileChanges,
} from '@shared/conversation/ConversationRunChanges'

/** 展开时才去取的补丁：定位信息随条目一起带出，取回后直接成表。 */
export interface DeferredFileDiff {
  key: string
  ref: string
  root: string
  path: string
  additions: number
  deletions: number
  binary: boolean
}

/** 回答末尾的改动卡：清单里一个文件一行；合计按列出的文件算，文件数带上没列出的。 */
export interface MessageFileChangeSummaryModel {
  entries: FileChangeSummaryListEntry[]
  fileCount: number
  omittedFiles: number
  totalAdded: number
  totalRemoved: number
  statsOmitted: boolean
  /** 补丁已存到盘上、等展开再读的文件。 */
  deferred: DeferredFileDiff[]
}

/** 补丁没带或还没取回时那一行说明，宿主按界面语言给。 */
interface RunFileDiffLabels {
  patchOmitted: string
  patchLoading: string
}

/**
 * 一次运行的本轮改动画成改动卡的模型。条目携带所属项目根，打开及审核不依赖当前活动项目。
 * 补丁已另存到盘上的文件先给一行占位，展开那一行时再按引用读取。
 */
export function buildMessageFileChangeSummaryModel(
  changes: Nullable<RunFileChanges>,
  labels: RunFileDiffLabels
): MessageFileChangeSummaryModel {
  const deferred: DeferredFileDiff[] = []
  const entries = (changes?.files ?? []).map((file): FileChangeSummaryListEntry => {
    const statsOmitted = file.statsOmitted
    const key = JSON.stringify([file.root, file.path])
    const ref = file.patchRef
    const stored = isPresent(ref) && isEmpty(file.patches)
    if (stored)
      deferred.push({
        key,
        ref,
        root: file.root,
        path: file.path,
        additions: file.additions,
        deletions: file.deletions,
        binary: file.binary,
      })
    return {
      key,
      rootPath: file.root,
      path: file.path,
      added: file.additions,
      removed: file.deletions,
      addedLabel: optionalWhen(statsOmitted, '+?'),
      removedLabel: optionalWhen(statsOmitted, '-?'),
      diffSummaries: stored
        ? [placeholderFileDiff(labels.patchLoading)]
        : !isEmpty(file.patches)
          ? file.patches.map((patch) => buildRunFileDiffSummary(file, patch, labels))
          : [buildRunFileDiffSummary(file, '', labels)],
    }
  })
  const omittedFiles = changes?.omittedFiles ?? 0
  return {
    entries,
    deferred,
    fileCount: entries.length + omittedFiles,
    omittedFiles,
    totalAdded: sum(entries, (entry) => entry.added),
    totalRemoved: sum(entries, (entry) => entry.removed),
    statsOmitted: entries.some((entry) => entry.addedLabel === '+?'),
  }
}

/** 补丁还没取回时的占位，避免展开后是一片空白。 */
export function placeholderFileDiff(text: string): FileDiffSummary {
  return {
    added: 0,
    removed: 0,
    rows: [{ kind: 'context', oldLineNumber: null, newLineNumber: null, text }],
  }
}

/** 按引用取回的补丁合成逐行差异；统计仍用投影里的数，不重新数补丁。 */
export function buildDeferredFileDiffSummaries(
  file: DeferredFileDiff,
  patches: readonly string[]
): FileDiffSummary[] {
  return patches.map((patch) =>
    buildFileDiffSummaryFromUnifiedPatch(patch, {
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binary,
    })
  )
}

function buildRunFileDiffSummary(
  file: ConversationRunFileChange,
  patch: string,
  labels: RunFileDiffLabels
): FileDiffSummary {
  if (file.patchOmitted && !patch) return placeholderFileDiff(labels.patchOmitted)
  return buildFileDiffSummaryFromUnifiedPatch(patch, {
    additions: file.additions,
    deletions: file.deletions,
    binary: file.binary,
  })
}
