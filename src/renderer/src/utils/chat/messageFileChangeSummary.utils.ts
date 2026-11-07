import {
  buildFileDiffSummaryFromUnifiedPatch,
  type FileChangeSummaryListEntry,
  type FileDiffSummary,
} from '@velaros-ai/ui/conversation'
import { isEmpty, optionalWhen, sum } from '@velaros-ai/velaros/core'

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
      const statsOmitted = file.statsOmitted
      return {
        key: JSON.stringify([file.root, file.path]),
        rootPath: file.root,
        path: file.path,
        added: file.additions,
        removed: file.deletions,
        addedLabel: optionalWhen(statsOmitted, '+?'),
        removedLabel: optionalWhen(statsOmitted, '-?'),
        diffSummaries: !isEmpty(file.patches)
          ? file.patches.map((patch) => buildRunFileDiffSummary(file, patch, labels))
          : [buildRunFileDiffSummary(file, '', labels)],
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

function buildRunFileDiffSummary(
  file: ConversationRunFileChange,
  patch: string,
  labels: RunFileDiffLabels
): FileDiffSummary {
  if (file.patchOmitted && !patch)
    return {
      added: file.additions,
      removed: file.deletions,
      rows: [
        { kind: 'context', oldLineNumber: null, newLineNumber: null, text: labels.patchOmitted },
      ],
    }
  return buildFileDiffSummaryFromUnifiedPatch(patch, {
    additions: file.additions,
    deletions: file.deletions,
    binary: false,
  })
}
