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
    return { ...incoming, focusLine: incoming.focusLine ?? current.focusLine }
  if (current.revision === incoming.revision) {
    if (!isPresent(current.externalRevision)) return current
    return { ...current, externalContent: undefined, externalRevision: undefined }
  }
  return { ...current, externalContent: incoming.content, externalRevision: incoming.revision }
}
