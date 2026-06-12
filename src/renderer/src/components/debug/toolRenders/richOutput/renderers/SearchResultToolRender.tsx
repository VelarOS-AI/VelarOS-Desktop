import React, { memo, useMemo } from 'react'
import { GlobeIcon, MagnifyingGlassIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import type { ToolCallBlock } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'

import {
  RichOutputRunningPlaceholder,
  RichOutputToolErrorCard,
} from '@components/debug/toolRenders/richOutput/RichOutputErrorStates.section'
import {
  formatCount,
  getUrlHost,
  normalizeSearchResultItems,
  readNumber,
  readRecord,
  readString,
} from '@components/debug/toolRenders/richOutput/richOutputRenderModel'
import {
  RichOutputAnswerText,
  RichOutputMutedText,
} from '@components/debug/toolRenders/richOutput/RichOutputTextBlocks.section'
import { RichToolOutputCard } from '@components/debug/toolRenders/richOutput/RichToolOutputCard.section'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/richOutput/RichOutputToolRender.module.css'

export const SearchResultToolRender = memo(function SearchResultToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): Nullable<React.ReactElement> {
  const { t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const query = readString(args?.query) ?? t('chat.richSearchTitle')
  const answer = readString(result?.answer)
  const message = readString(result?.message)
  const count = readNumber(result?.count)
  const results = useMemo(
    () => normalizeSearchResultItems(result?.results, t('chat.richUntitled')),
    [result?.results, t]
  )

  if (block.error) return (
      <RichOutputToolErrorCard block={block} compact={compact} title={t('chat.richSearchTitle')} />
    )

  return (
    <RichToolOutputCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GlobeIcon size={14} />
        )
      }
      title={t('chat.richSearchTitle')}
      subtitle={query}
      badge={formatCount(count, results.length)}
      toolBlock={block}
      tone={block.isRunning ? 'running' : 'neutral'}
      compact={compact}
    >
      {block.isRunning ? (
        <RichOutputRunningPlaceholder label={t('chat.richSearchRunning')} />
      ) : (
        <>
          {answer ? <RichOutputAnswerText>{answer}</RichOutputAnswerText> : null}
          {message ? <RichOutputMutedText>{message}</RichOutputMutedText> : null}
          {results.length ? (
            <div className={styles.resultList}>
              {results.map((item, index) => (
                <Button
                  key={`${item.url || item.title}-${index}`}
                  variant="ghost"
                  size="block"
                  className={styles.searchItem}
                  onClick={() => {
                    if (item.url) {
                      window.open(item.url, '_blank', 'noopener,noreferrer')
                    }
                  }}
                >
                  <span className={styles.searchMeta}>
                    <MagnifyingGlassIcon size={12} />
                    <Text>{getUrlHost(item.url) ?? t('chat.richSearchSource')}</Text>
                    {item.sourceId ? (
                      <code className={styles.inlineCode}>{item.sourceId}</code>
                    ) : null}
                  </span>
                  <Text className={styles.itemTitle}>{item.title}</Text>
                  {item.content ? (
                    <Text className={styles.itemDescription}>{item.content}</Text>
                  ) : null}
                </Button>
              ))}
            </div>
          ) : !answer && !message ? (
            <RichOutputMutedText>{t('chat.richNoResults')}</RichOutputMutedText>
          ) : null}
        </>
      )}
    </RichToolOutputCard>
  )
})
