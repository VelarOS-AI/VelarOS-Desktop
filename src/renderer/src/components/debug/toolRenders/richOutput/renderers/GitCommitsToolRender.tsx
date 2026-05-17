import React, { memo, useMemo } from 'react'
import { GitCommitIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Text } from '@velaros/ui-foundation'

import type { ToolCallBlock } from '@shared/types'
import {
  RichOutputRunningPlaceholder,
  RichOutputToolErrorCard,
} from '@components/debug/toolRenders/richOutput/RichOutputErrorStates.section'
import {
  formatCount,
  formatDate,
  readGitCommits,
  readNumber,
  readRecord,
} from '@components/debug/toolRenders/richOutput/richOutputRenderModel'
import { RichOutputMutedText } from '@components/debug/toolRenders/richOutput/RichOutputTextBlocks.section'
import { RichToolOutputCard } from '@components/debug/toolRenders/richOutput/RichToolOutputCard.section'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/debug/toolRenders/richOutput/RichOutputToolRender.module.css'

export const GitCommitsToolRender = memo(function GitCommitsToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): React.ReactElement | null {
  const { locale, t } = useI18n()
  const result = readRecord(block.result)
  const count = readNumber(result?.count)
  const commits = useMemo(() => readGitCommits(result), [result])

  if (block.error) {
    return (
      <RichOutputToolErrorCard block={block} compact={compact} title={t('chat.richGitTitle')} />
    )
  }

  return (
    <RichToolOutputCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GitCommitIcon size={14} />
        )
      }
      title={t('chat.richGitTitle')}
      badge={formatCount(count, commits.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RichOutputRunningPlaceholder label={t('chat.richGitRunning')} />
      ) : commits.length ? (
        <div className={styles.commitList}>
          {commits.map((commit) => (
            <article key={commit.hash || commit.shortHash} className={styles.commitItem}>
              <code className={styles.commitHash}>{commit.shortHash}</code>
              <div className={styles.commitBody}>
                <Text className={styles.itemTitle}>{commit.subject || commit.hash}</Text>
                <Text className={styles.itemMeta}>
                  {[commit.authorName, formatDate(commit.date, locale), commit.refs]
                    .filter((value) => !!value)
                    .join(' · ')}
                </Text>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <RichOutputMutedText>{t('chat.richNoResults')}</RichOutputMutedText>
      )}
    </RichToolOutputCard>
  )
})
