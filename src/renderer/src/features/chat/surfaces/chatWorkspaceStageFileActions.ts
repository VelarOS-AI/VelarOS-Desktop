import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'

export interface ChatWorkspaceStageFileActions {
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

export const EmptyChatWorkspaceStageFileActions: ChatWorkspaceStageFileActions = {}
