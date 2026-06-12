import React, { memo, useMemo } from 'react'
import { BrainIcon, DatabaseIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import type { ToolCallBlock } from '@velaros/core/types'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Text } from '@velaros/ui/primitives/display/Text'

import {
  RichOutputRunningPlaceholder,
  RichOutputToolErrorCard,
} from '@components/debug/toolRenders/richOutput/RichOutputErrorStates.section'
import {
  compactText,
  formatCount,
  formatDate,
  getMemoryTitle,
  readMemoryItems,
  readNumber,
  readRecord,
  readString,
} from '@components/debug/toolRenders/richOutput/richOutputRenderModel'
import {
  RichOutputAnswerText,
  RichOutputItemDetailText,
  RichOutputMutedText,
} from '@components/debug/toolRenders/richOutput/RichOutputTextBlocks.section'
import { RichToolOutputCard } from '@components/debug/toolRenders/richOutput/RichToolOutputCard.section'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/richOutput/RichOutputToolRender.module.css'

export const MemoryRecallToolRender = memo(function MemoryRecallToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): Nullable<React.ReactElement> {
  const { locale, t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const memoryMode = readString(result?.mode) ?? readString(args?.mode)
  const headerTitle = getMemoryTitle(block.toolName, t, memoryMode)
  const subtitle =
    (readString(args?.query) ??
      readString(args?.name) ??
      readString(result?.entity) ??
      readString(args?.kind)) ||
    undefined
  const count = readNumber(result?.count)
  const memories = useMemo(() => readMemoryItems(result), [result])
  const profile = readString(result?.profile)

  if (block.error) return <RichOutputToolErrorCard block={block} compact={compact} title={headerTitle} />

  return (
    <RichToolOutputCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : memoryMode === 'browse' ? (
          <DatabaseIcon size={14} />
        ) : (
          <BrainIcon size={14} />
        )
      }
      title={headerTitle}
      subtitle={subtitle}
      badge={formatCount(count, memories.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RichOutputRunningPlaceholder label={t('chat.richMemoryRunning')} />
      ) : (
        <>
          {profile ? <RichOutputAnswerText>{profile}</RichOutputAnswerText> : null}
          {memories.length ? (
            <div className={styles.memoryList}>
              {memories.map((memory) => (
                <article
                  key={memory.id || `${memory.kind}-${memory.title}`}
                  className={styles.memoryItem}
                >
                  <div className={styles.itemHeader}>
                    <Text className={styles.itemTitle}>{memory.title}</Text>
                    <Badge variant="outline" className={styles.badge}>
                      {memory.kind}
                    </Badge>
                  </div>
                  <RichOutputItemDetailText>
                    {memory.snippet ?? memory.summary ?? compactText(memory.content ?? '', 220)}
                  </RichOutputItemDetailText>
                  <div className={styles.itemMeta}>
                    {memory.source ? <Text>{memory.source}</Text> : null}
                    {formatDate(memory.updatedAt ?? memory.createdAt, locale) ? (
                      <Text>{formatDate(memory.updatedAt ?? memory.createdAt, locale)}</Text>
                    ) : null}
                    {memory.tags?.slice(0, 4).map((tag) => (
                      <Text key={tag}>#{tag}</Text>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          ) : !profile ? (
            <RichOutputMutedText>{t('chat.richNoResults')}</RichOutputMutedText>
          ) : null}
        </>
      )}
    </RichToolOutputCard>
  )
})
