import { memo, type ReactElement, useMemo } from 'react'

import { isEmpty } from '@velaros/core'
import type { WorkspaceGitBranch, WorkspaceGitLogEntry } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'
import { formatWorkbenchGitCommitDate } from '@velaros/workbench/models/git/changesPanel.model'
import type { WorkbenchCommitDiffPreview } from '@velaros/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@velaros/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchThemeId } from '@velaros/workbench/models/settings/workbenchPreferences'

import {
  HistoryTimeline,
  type HistoryTimelineItem,
} from '@/features/workbench/components/editor/HistoryTimeline'
import { ChangesPanelBranchList } from '@/features/workbench/components/git/ChangesPanelBranchList'
import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelLogViewProps {
  t: WorkbenchI18nContextValue['t']
  locale: string
  branches: WorkspaceGitBranch[]
  logBranch: string
  onSelectLogBranch: (name: string) => void
  logSearch: string
  onLogSearchChange: (value: string) => void
  isLoadingLog: boolean
  gitLogError: Nullable<string>
  filteredCommits: WorkspaceGitLogEntry[]
  selectedCommit: Nullable<WorkspaceGitLogEntry>
  onSelectCommitSha: (sha: Nullable<string>) => void
  isLoadingCommitDiff: boolean
  commitDiffError: Nullable<string>
  commitDiffPreview: Nullable<WorkbenchCommitDiffPreview>
  commitDiffRows: WorkbenchUnifiedDiffRow[]
  workbenchTheme: WorkbenchThemeId
}

export const ChangesPanelLogView = memo(function ChangesPanelLogView({
  t,
  locale,
  branches,
  logBranch,
  onSelectLogBranch,
  logSearch,
  onLogSearchChange,
  isLoadingLog,
  gitLogError,
  filteredCommits,
  selectedCommit,
  onSelectCommitSha,
  isLoadingCommitDiff,
  commitDiffError,
  commitDiffPreview,
  commitDiffRows,
  workbenchTheme,
}: ChangesPanelLogViewProps): ReactElement {
  // 提交列表复用历史时间线组件(与文件历史同一套渲染):主题=标题、作者=次要、
  // 相对时间=尾部元信息、refs=徽标、带 HEAD 的提交渲染成靶心。
  const commitTimelineItems = useMemo<HistoryTimelineItem[]>(
    () =>
      filteredCommits.map((commit) => ({
        id: commit.sha,
        title: commit.subject,
        subtitle: commit.authorName,
        meta: formatWorkbenchGitCommitDate(locale, commit),
        timestamp: commit.authoredAt,
        special: commit.refs.some((ref) => ref.includes('HEAD')),
        badges: commit.refs.slice(0, 2),
      })),
    [filteredCommits, locale]
  )

  return (
    <div className={styles.gitLogView}>
      <aside className={styles.gitLogBranchPane}>
        <ChangesPanelBranchList
          t={t}
          branches={branches}
          logBranch={logBranch}
          onSelectLogBranch={onSelectLogBranch}
        />
      </aside>
      <section className={styles.gitLogListPane}>
        <div className={styles.gitLogSearchBar}>
          <Input
            size="sm"
            variant="ghost"
            value={logSearch}
            placeholder={t('workbench.gitLogSearchPlaceholder')}
            onChange={(event) => onLogSearchChange(event.target.value)}
          />
        </div>
        <ScrollArea className={styles.gitLogScroll}>
          {isLoadingLog ? (
            <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
              {t('workbench.gitLogLoading')}
            </Paragraph>
          ) : gitLogError ? (
            <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
              {gitLogError}
            </Paragraph>
          ) : !filteredCommits.length ? (
            <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
              {t('workbench.gitLogEmpty')}
            </Paragraph>
          ) : (
            <HistoryTimeline
              items={commitTimelineItems}
              selectedId={selectedCommit?.sha ?? null}
              onSelect={onSelectCommitSha}
            />
          )}
        </ScrollArea>
      </section>
      <aside className={styles.gitCommitDetailPane}>
        {selectedCommit ? (
          <div className={styles.gitCommitDetail}>
            <Title level={5} className={styles.gitCommitDetailTitle}>
              {selectedCommit.subject}
            </Title>
            <dl>
              <div>
                <dt>{t('workbench.gitCommitSha')}</dt>
                <dd>{selectedCommit.shortSha}</dd>
              </div>
              <div>
                <dt>{t('workbench.gitCommitAuthor')}</dt>
                <dd>{selectedCommit.authorName}</dd>
              </div>
              <div>
                <dt>{t('workbench.gitCommitDate')}</dt>
                <dd>{formatWorkbenchGitCommitDate(locale, selectedCommit)}</dd>
              </div>
              {!isEmpty(selectedCommit.refs) && (
                <div>
                  <dt>{t('workbench.gitCommitRefs')}</dt>
                  <dd>{selectedCommit.refs.join(', ')}</dd>
                </div>
              )}
            </dl>
            <section className={styles.gitCommitDiffPreview}>
              <Paragraph spacing="none" tone="muted" className={styles.gitPaneSectionTitle}>
                {t('workbench.gitDiffPreview')}
              </Paragraph>
              {isLoadingCommitDiff ? (
                <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                  {t('workbench.gitDiffLoading')}
                </Paragraph>
              ) : commitDiffError ? (
                <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                  {commitDiffError}
                </Paragraph>
              ) : !commitDiffPreview?.diff ? (
                <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                  {t('workbench.gitDiffEmpty')}
                </Paragraph>
              ) : (
                <div className={styles.gitDiffLines}>
                  <WorkbenchUnifiedDiffRows
                    rows={commitDiffRows}
                    path={null}
                    workbenchTheme={workbenchTheme}
                  />
                  {!!commitDiffPreview.truncated && (
                    <Paragraph spacing="none" tone="muted" className={styles.gitDiffTruncated}>
                      {t('workbench.gitDiffTruncated')}
                    </Paragraph>
                  )}
                </div>
              )}
            </section>
          </div>
        ) : (
          <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
            {t('workbench.gitCommitSelect')}
          </Paragraph>
        )}
      </aside>
    </div>
  )
})
