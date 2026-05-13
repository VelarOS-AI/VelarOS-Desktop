import type { I18nContextValue } from '@/i18n/core/i18n.shared'
import type { SystemWorkspaceGitDiffResult, WorkspaceGitLogEntry } from '@shared/types'
import {
  getWorkbenchGitChangeDisplayPath,
  type WorkbenchGitChangeGroupId,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'

export const WORKBENCH_GIT_CHANGE_GROUPS: WorkbenchGitChangeGroupId[] = [
  'staged',
  'unstaged',
  'untracked',
]

export function workbenchGitChangeGroupLabel(
  group: WorkbenchGitChangeGroupId,
  t: I18nContextValue['t']
): string {
  if (group === 'staged') {
    return t('workbench.gitGroupStaged')
  }

  if (group === 'untracked') {
    return t('workbench.gitGroupUntracked')
  }

  return t('workbench.gitGroupUnstaged')
}

export function workbenchGitChangeStatusTitle(item: WorkbenchGitChangeItem): string {
  return `${item.indexStatus}${item.workTreeStatus} ${getWorkbenchGitChangeDisplayPath(item)}`.trim()
}

export type WorkbenchGitDiffPreviewScope = SystemWorkspaceGitDiffResult['scope'] | 'untracked'

export function workbenchGitDiffScopeLabel(
  scope: WorkbenchGitDiffPreviewScope,
  t: I18nContextValue['t']
): string {
  if (scope === 'commit') {
    return t('workbench.gitDiffCommit')
  }

  if (scope === 'staged') {
    return t('workbench.gitDiffStaged')
  }

  if (scope === 'untracked') {
    return t('workbench.gitDiffUntracked')
  }

  return t('workbench.gitDiffWorking')
}

export function filterWorkbenchGitLogCommits(
  commits: WorkspaceGitLogEntry[],
  logSearch: string
): WorkspaceGitLogEntry[] {
  const query = logSearch.trim().toLowerCase()
  if (!query) {
    return commits
  }

  return commits.filter((commit) =>
    [
      commit.sha,
      commit.shortSha,
      commit.subject,
      commit.authorName,
      commit.authorEmail ?? '',
      commit.refs.join(' '),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  )
}

export function formatWorkbenchGitCommitDate(locale: string, commit: WorkspaceGitLogEntry): string {
  if (!commit.authoredAt) {
    return '-'
  }

  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(commit.authoredAt))
}
