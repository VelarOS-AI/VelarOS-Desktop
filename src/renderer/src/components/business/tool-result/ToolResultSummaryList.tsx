import { memo, type ReactElement, type ReactNode } from 'react'
import { FileCodeIcon, GlobeIcon, ListChecksIcon, TerminalIcon, WrenchIcon } from 'lucide-react'
import { CompactToolRow, List, Stack } from '@/components/ui'

export type ToolResultSummaryKind = 'command' | 'file-change' | 'plan' | 'web' | 'generic'
export type ToolResultSummaryTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

export interface ToolResultSummaryItem {
  id: string
  kind: ToolResultSummaryKind
  label: ReactNode
  detail?: ReactNode
  detailTitle?: string
  title?: string
  statusLabel?: ReactNode
  statusTitle?: string
  tone?: ToolResultSummaryTone
  action?: ReactNode
  actionLayout?: 'inline' | 'overlay'
}

export interface ToolResultSummaryListProps {
  items: ToolResultSummaryItem[]
  className?: string
  emptyLabel?: ReactNode
  'aria-label'?: string
}

const TOOL_RESULT_ICON_SIZE = 12

function getToolResultIcon(kind: ToolResultSummaryKind): ReactElement {
  switch (kind) {
    case 'command':
      return <TerminalIcon size={TOOL_RESULT_ICON_SIZE} />
    case 'file-change':
      return <FileCodeIcon size={TOOL_RESULT_ICON_SIZE} />
    case 'plan':
      return <ListChecksIcon size={TOOL_RESULT_ICON_SIZE} />
    case 'web':
      return <GlobeIcon size={TOOL_RESULT_ICON_SIZE} />
    case 'generic':
    default:
      return <WrenchIcon size={TOOL_RESULT_ICON_SIZE} />
  }
}

function ToolResultSummaryListImpl({
  items,
  className,
  emptyLabel = 'No tool results',
  'aria-label': ariaLabel = 'Tool result summary',
}: ToolResultSummaryListProps): ReactElement {
  return (
    <Stack
      data-business-tool-result-summary-list
      className={className}
      gap="xs"
      role="list"
      aria-label={ariaLabel}
    >
      {items.length ? (
        <List
          items={items}
          keyExtractor={(item) => item.id}
          wrapper="fragment"
          renderItem={(item) => (
            <CompactToolRow
              data-business-tool-result-row
              data-kind={item.kind}
              data-tone={item.tone ?? 'neutral'}
              role="listitem"
              title={item.title}
              tone={item.tone ?? 'neutral'}
              icon={getToolResultIcon(item.kind)}
              label={item.label}
              detail={item.detail}
              detailTitle={item.detailTitle}
              count={item.statusLabel}
              countTitle={item.statusTitle}
              action={item.action}
              actionLayout={item.actionLayout}
            />
          )}
        />
      ) : (
        <CompactToolRow
          data-business-tool-result-empty
          role="listitem"
          tone="neutral"
          icon={getToolResultIcon('generic')}
          label={emptyLabel}
        />
      )}
    </Stack>
  )
}

export const ToolResultSummaryList = memo(ToolResultSummaryListImpl)
ToolResultSummaryList.displayName = 'ToolResultSummaryList'
