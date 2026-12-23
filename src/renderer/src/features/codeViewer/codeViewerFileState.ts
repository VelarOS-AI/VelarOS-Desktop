import { isPresent } from '@velaros-ai/velaros/core'

import type { CodeViewerFileTab } from './codeViewerTypes'

/** 草稿与最后保存的全文比较，撤销回原文时自动清除未保存状态。 */
export function isCodeViewerFileDirty(tab: CodeViewerFileTab): boolean {
  return isPresent(tab.diskContent) && tab.content !== tab.diskContent
}

/** 外部刷新只替换干净缓冲；脏缓冲保留用户输入并记录新的磁盘版本。 */
export function mergeCodeViewerFile(
  current: CodeViewerFileTab,
  incoming: CodeViewerFileTab
): CodeViewerFileTab {
  if (!isCodeViewerFileDirty(current))
    return { ...incoming, lineTarget: incoming.lineTarget ?? current.lineTarget }
  const draft = incoming.lineTarget ? { ...current, lineTarget: incoming.lineTarget } : current
  if (current.revision === incoming.revision) {
    if (!isPresent(current.externalRevision)) return draft
    return { ...draft, externalContent: undefined, externalRevision: undefined }
  }
  return { ...draft, externalContent: incoming.content, externalRevision: incoming.revision }
}
