import { memo, type ReactElement } from 'react'

import type { WorkspaceGitBranch, WorkspaceGitLogEntry } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { ChangesPanelBranchList } from '@/features/workbench/components/git/ChangesPanelBranchList'
import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import { formatWorkbenchGitCommitDate } from '@/features/workbench/models/git/changesPanel.model'
import type { WorkbenchCommitDiffPreview } from '@/features/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import type { I18nContextValue } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelLogViewProps {
  t: I18nContextValue['t']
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
            <div className={styles.gitCommitList}>
              {filteredCommits.map((commit) => (
                <Button
                  key={commit.sha}
                  variant="ghost"
                  size="block"
                  className={styles.gitCommitRow}
                  data-active={selectedCommit?.sha === commit.sha}
                  onClick={() => onSelectCommitSha(commit.sha)}
                >
                  <span className={styles.gitCommitGraphDot} />
                  <Text truncate className={styles.gitCommitSubject}>
                    {commit.subject}
                  </Text>
                  <Text truncate className={styles.gitCommitRefs}>
                    {commit.refs.slice(0, 2).join(', ')}
                  </Text>
                  <Text truncate className={styles.gitCommitAuthor}>
                    {commit.authorName}
                  </Text>
                  <Text truncate className={styles.gitCommitDate}>
                    {formatWorkbenchGitCommitDate(locale, commit)}
                  </Text>
                </Button>
              ))}
            </div>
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
              {!selectedCommit.refs.isEmpty && (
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
