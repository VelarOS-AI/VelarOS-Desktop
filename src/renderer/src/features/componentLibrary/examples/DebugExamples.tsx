import { CheckCircleIcon, ClockIcon, WrenchIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Stack } from '@velaros/ui-foundation'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'

import { type ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { ToolCallBlock } from '@components/debug'
import type { DisclosureItem } from '@components/debug/panel/ChatDebug.shared'
import { ChatDebugTimeline } from '@components/debug/panel/ChatDebugTimeline'
import { useI18n } from '@/i18n/core/I18nProvider'

const DebugTimestamp = new Date('2026-05-08T19:20:00+08:00').getTime()

const toolBlock: ToolCallBlockType = {
  type: 'tool-call',
  toolCallId: 'component-library-tool',
  toolName: 'run_command',
  args: {
    command: 'bun run typecheck:web',
  },
  result: {
    exitCode: 0,
    stdout: 'tsc --noEmit -p tsconfig.web.json --composite false',
  },
}

export function DebugTimelineExample(): ReactElement {
  const { t } = useI18n()
  const timelineItems: DisclosureItem[] = [
    {
      id: 'context-built',
      timestamp: DebugTimestamp,
      tone: 'success',
      title: t('componentLibrary.exampleDebugContextBuilt'),
      description: t('componentLibrary.exampleDebugContextDescription'),
      content: (
        <CompactToolRow
          icon={<CheckCircleIcon size={14} />}
          label={t('componentLibrary.exampleDebugSystemPrompt')}
          detail={t('componentLibrary.exampleDebugContextSize')}
        />
      ),
    },
    {
      id: 'tool-running',
      timestamp: DebugTimestamp + 18_000,
      tone: 'running',
      title: t('componentLibrary.exampleDebugToolRunning'),
      description: 'run_command · bun run typecheck:web',
      content: (
        <CompactToolRow
          icon={<ClockIcon size={14} />}
          label={t('componentLibrary.exampleDebugTypecheck')}
          detail={t('chat.workerThreadRunning')}
          tone="running"
        />
      ),
    },
  ]

  return (
    <Stack gap="sm">
      <ChatDebugTimeline items={timelineItems} />
    </Stack>
  )
}

export function ToolRendererExample(): ReactElement {
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <ToolCallBlock block={toolBlock} compact />
      <ToolDisclosureCard
        title={t('componentLibrary.exampleDebugPlanUpdate')}
        subtitle={t('componentLibrary.exampleDebugStepCount')}
        statusTone="success"
        leadingIcon={<WrenchIcon size={14} />}
        defaultOpen
      >
        <CompactToolRow
          icon={<CheckCircleIcon size={14} />}
          label={t('componentLibrary.exampleDebugExtractNavigation')}
          detail={t('chat.workerThreadCompleted')}
          tone="success"
        />
      </ToolDisclosureCard>
    </Stack>
  )
}
