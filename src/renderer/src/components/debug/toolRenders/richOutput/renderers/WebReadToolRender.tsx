import React, { memo } from 'react'
import {
  ArrowSquareOutIcon,
  FileTextIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import { isPresent, isTrue, optionalWhen } from '@velaros/core'
import type { ToolCallBlock } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'

import {
  RichOutputRunningPlaceholder,
  RichOutputToolErrorCard,
} from '@components/debug/toolRenders/richOutput/RichOutputErrorStates.section'
import {
  getUrlHost,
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

export const WebReadToolRender = memo(function WebReadToolRender({
  block,
  compact,
}: {
  block: ToolCallBlock
  compact?: boolean
}): Nullable<React.ReactElement> {
  const { t } = useI18n()
  const args = readRecord(block.args)
  const result = readRecord(block.result)
  const sourceId = readString(result?.source_id) ?? readString(args?.source_id)
  const title = readString(result?.title) ?? sourceId ?? t('chat.richWebReadTitle')
  const url = readString(result?.url)
  const content = readString(result?.content)
  const message = readString(result?.message)
  const hasToolError = isTrue(result?.error)
  const chunkIndex = readNumber(result?.chunk_index)
  const totalChunks = readNumber(result?.total_chunks)
  let badge: string | undefined
  if (chunkIndex && totalChunks) {
    badge = `${chunkIndex}/${totalChunks}`
  } else if (isPresent(sourceId)) {
    badge = sourceId
  }

  if (block.error) return (
      <RichOutputToolErrorCard block={block} compact={compact} title={t('chat.richWebReadTitle')} />
    )

  return (
    <RichToolOutputCard
      icon={
        block.isRunning ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : hasToolError ? (
          <WarningCircleIcon size={14} weight="fill" />
        ) : (
          <FileTextIcon size={14} />
        )
      }
      title={t('chat.richWebReadTitle')}
      subtitle={title}
      badge={badge}
      toolBlock={block}
      tone={block.isRunning ? 'running' : hasToolError ? 'error' : 'success'}
      compact={compact}
      actions={
        optionalWhen(url, ((
          <IconButton
            label={t('chat.richOpenSource')}
            size="icon-sm"
            variant="ghost"
            className={styles.actionButton}
            onClick={() => url && window.open(url, '_blank', 'noopener,noreferrer')}
          >
            <ArrowSquareOutIcon size={14} />
          </IconButton>
        )))
      }
    >
      {block.isRunning ? (
        <RichOutputRunningPlaceholder label={t('chat.richWebReadRunning')} />
      ) : hasToolError ? (
        <RichOutputMutedText>{message ?? t('chat.richWebReadFailed')}</RichOutputMutedText>
      ) : (
        <div className={styles.artifactPanel}>
          {!!url && <Text className={styles.searchMeta}>{getUrlHost(url) ?? url}</Text>}
          {content ? (
            <RichOutputAnswerText>{content}</RichOutputAnswerText>
          ) : (
            <RichOutputMutedText>{t('chat.richNoResults')}</RichOutputMutedText>
          )}
        </div>
      )}
    </RichToolOutputCard>
  )
})
