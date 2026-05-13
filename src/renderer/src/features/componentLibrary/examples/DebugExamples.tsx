import type { ReactElement } from 'react'
import { CheckCircleIcon, ClockIcon, WrenchIcon } from '@phosphor-icons/react'
import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { ToolCallBlock } from '@components/debug'
import { ChatDebugTimeline } from '@components/debug/panel/ChatDebugTimeline'
import { Stack } from '@velaros/ui-foundation'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'
import type { DisclosureItem } from '@components/debug/panel/ChatDebug.shared'

const DebugTimestamp = new Date('2026-05-08T19:20:00+08:00').getTime()

const timelineItems: DisclosureItem[] = [
  {
    id: 'context-built',
    timestamp: DebugTimestamp,
    tone: 'success',
    title: '上下文已构建',
    description: '包含 3 个工作区提示段',
    content: <CompactToolRow icon={<CheckCircleIcon size={14} />} label="System prompt" detail="12.4k chars" />,
  },
  {
    id: 'tool-running',
    timestamp: DebugTimestamp + 18_000,
    tone: 'running',
    title: '工具执行中',
    description: 'run_command · bun run typecheck:web',
    content: <CompactToolRow icon={<ClockIcon size={14} />} label="Typecheck" detail="running" tone="running" />,
  },
]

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

function DebugTimelineExample(): ReactElement {
  return (
    <Stack gap="sm">
      <ChatDebugTimeline items={timelineItems} />
    </Stack>
  )
}

function ToolRendererExample(): ReactElement {
  return (
    <Stack gap="sm">
      <ToolCallBlock block={toolBlock} compact />
      <ToolDisclosureCard
        title="计划更新"
        subtitle="3 个步骤"
        statusTone="success"
        leadingIcon={<WrenchIcon size={14} />}
        defaultOpen
      >
        <CompactToolRow
          icon={<CheckCircleIcon size={14} />}
          label="抽取组件库导航"
          detail="completed"
          tone="success"
        />
      </ToolDisclosureCard>
    </Stack>
  )
}

export const debugComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'debug-timeline',
    name: 'Debug Timeline',
    layer: 'Feature',
    status: 'ready',
    domain: 'Debug',
    source: '@components/debug/panel/ChatDebugTimeline',
    origin: 'components/debug/panel',
    exampleMode: 'fixture',
    usage: 'Use to show ordered execution, context and tool trace events with expandable detail.',
    avoid: 'Do not rebuild timeline rails in individual debug tabs.',
    examples: [
      {
        id: 'debug-timeline-fixture',
        label: 'Fixture: timeline events',
        node: <DebugTimelineExample />,
      },
    ],
  },
  {
    id: 'tool-renderers',
    name: 'Tool Renderers',
    layer: 'Feature',
    status: 'ready',
    domain: 'Debug / Tool output',
    source: '@components/debug',
    origin: 'components/debug/toolRenders',
    exampleMode: 'fixture',
    usage: 'Use shared compact rows and disclosure cards for command, file, plan and rich tool output.',
    avoid: 'Do not create one-off tool result cards when ToolDisclosureCard or CompactToolRow fits.',
    examples: [
      {
        id: 'tool-renderers-fixture',
        label: 'Fixture: compact and expanded tool output',
        node: <ToolRendererExample />,
      },
    ],
  },
]
