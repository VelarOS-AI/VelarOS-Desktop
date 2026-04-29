import React, { memo, useMemo, useState } from 'react'
import { XIcon } from '@phosphor-icons/react'
import { IconButton, ScrollArea, SegmentedControl, Stack } from '@/components/ui'
import type { StreamExecutionGraphPayload } from '@shared/types'
import type { ChatTraceEvent, ChatTurnContextSnapshot } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import styles from '@/styles/ChatDebugPanel.module.css'
import { ChatDebugPromptSection } from './ChatDebugPromptSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import {
  buildContextItems,
  buildExecutionItems,
  buildToolItems,
} from '../builders/ChatDebugBuilders'
import { getDebugTabOptions, type DebugTab, type DisclosureItem } from './ChatDebug.shared'

interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showCloseButton?: boolean
  headerAction?: React.ReactNode
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph?: StreamExecutionGraphPayload
}

export const ChatDebugPanel = memo(
  ({
    open = false,
    onOpenChange,
    showCloseButton = true,
    headerAction,
    trace,
    turnContexts,
    executionGraph,
  }: ChatDebugPanelProps): React.ReactElement => {
    const { t, locale } = useI18n()
    const [activeTab, setActiveTab] = useState<DebugTab>('context')

    const contextItems = useMemo<DisclosureItem[]>(
      () => buildContextItems(turnContexts, locale),
      [locale, turnContexts]
    )
    const latestTurnContext = useMemo<ChatTurnContextSnapshot | null>(() => {
      if (!turnContexts.length) {
        return null
      }

      return (
        [...turnContexts].sort((left, right) => left.timestamp - right.timestamp).at(-1) ?? null
      )
    }, [turnContexts])

    const toolItems = useMemo<DisclosureItem[]>(
      () => buildToolItems(trace, locale),
      [trace, locale]
    )

    const executionItems = useMemo<DisclosureItem[]>(
      () => buildExecutionItems(executionGraph, locale),
      [executionGraph, locale]
    )

    const tabOptions = useMemo(() => getDebugTabOptions(locale), [locale])

    const currentItems =
      activeTab === 'context'
        ? contextItems
        : activeTab === 'execution'
          ? executionItems
          : activeTab === 'tools'
            ? toolItems
            : []

    return (
      <aside className={`${styles.root} ${open ? styles.rootOpen : styles.rootClosed}`}>
        <div className={styles.header}>
          <p className={styles.title}>{t('debug.panelTitle')}</p>
          {headerAction}
          {!headerAction && showCloseButton && (
            <IconButton
              label={t('debug.closePanel')}
              size="icon-sm"
              className={styles.closeButton}
              onClick={() => onOpenChange?.(false)}
            >
              <XIcon size={14} />
            </IconButton>
          )}
        </div>

        <div className={styles.tabs}>
          <SegmentedControl value={activeTab} options={tabOptions} onChange={setActiveTab} />
        </div>

        <ScrollArea className={styles.scroll}>
          <Stack className={styles.list} gap="sm">
            {activeTab === 'prompt' ? (
              <ChatDebugPromptSection snapshot={latestTurnContext} />
            ) : (
              <ChatDebugTimeline items={currentItems} />
            )}
          </Stack>
        </ScrollArea>
      </aside>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
