import { useState, type ReactElement } from 'react'
import { WrenchIcon } from '@phosphor-icons/react'
import type { VelarSailMarkMotion, VelarSailMarkSize } from '@components/brand'
import { VelarSailMark } from '@components/brand'
import {
  Center,
  Checkbox,
  CollapsibleBlockFrame,
  Disclosure,
  Inline,
  Panel,
  Stack,
  Text,
} from '@velaros/ui-foundation'
import { CheckIcon, TerminalIcon } from 'lucide-react'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'
import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'

export function DisclosureExamples(): ReactElement {
  const [frameOpen, setFrameOpen] = useState(true)
  const [catalogToolOn, setCatalogToolOn] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="lg" className="min-w-0">
      <Stack gap="xs" className="min-w-0">
        <Text tone="caption">
          {isZh
            ? 'Disclosure：ToolCatalogPanel 使用 surface="muted" 分组工具。'
            : 'Disclosure: ToolCatalogPanel uses surface="muted" for grouped tools.'}
        </Text>
        <Disclosure
          surface="muted"
          defaultOpen
          showDot={false}
          title={isZh ? '文件系统' : 'Filesystem'}
          description={isZh ? '绑定工作区的工具' : 'Workspace-bound tools'}
          meta="12"
        >
          <Stack gap="xs" className="py-2">
            <Inline className="min-w-0" align="center" justify="between" gap="sm">
              <Text>read_file</Text>
              <Checkbox
                checked={catalogToolOn}
                size="sm"
                aria-label={isZh ? '启用工具' : 'Enable tool'}
                onCheckedChange={setCatalogToolOn}
              />
            </Inline>
          </Stack>
        </Disclosure>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <Text tone="caption">
          {isZh
            ? 'Disclosure + CompactToolRow：轻量折叠行（成功态示例）。'
            : 'Disclosure + CompactToolRow: lightweight fold (success tone demo).'}
        </Text>
        <Disclosure
          tone="success"
          title={isZh ? '计划已更新' : 'Plan updated'}
          meta="3"
          description={isZh ? '适合轻量折叠信息。' : 'Good for lightweight collapsible detail.'}
          defaultOpen
        >
          <CompactToolRow
            icon={<CheckIcon size={14} />}
            label={isZh ? '完成组件库检查' : 'Checked component library'}
            detail={isZh ? '无阻塞问题' : 'No blocking issue'}
            tone="success"
          />
        </Disclosure>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <Text tone="caption">
          {isZh
            ? 'ToolDisclosureCard：对话内工具块（ToolCallBlock 默认渲染）。'
            : 'ToolDisclosureCard: chat tool blocks (ToolCallBlock default render).'}
        </Text>
        <ToolDisclosureCard
          title={isZh ? '工具调用' : 'Tool call'}
          subtitle={isZh ? '参数与结果折叠展示' : 'Args and results fold away'}
          statusTone="running"
          statusIcon={
            <span aria-hidden className="inline-block size-2 rounded-full bg-[var(--status-blue)]" />
          }
          leadingIcon={<WrenchIcon size={14} />}
          meta="12s"
          defaultOpen
        >
          <CompactToolRow
            icon={<TerminalIcon size={14} />}
            label="tsc --noEmit"
            detail={isZh ? '运行中' : 'Running'}
            tone="running"
          />
        </ToolDisclosureCard>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <Text tone="caption">
          {isZh
            ? 'CollapsibleBlockFrame：Widget 工具等调试块（可带 actions）。'
            : 'CollapsibleBlockFrame: debug blocks such as widget tools (optional actions).'}
        </Text>
        <CollapsibleBlockFrame
          open={frameOpen}
          title={isZh ? '调试片段' : 'Debug section'}
          meta="trace"
          expandLabel={isZh ? '展开调试片段' : 'Expand debug section'}
          collapseLabel={isZh ? '折叠调试片段' : 'Collapse debug section'}
          onOpenChange={setFrameOpen}
        >
          <Text tone="secondary">{isZh ? '适合代码、Widget 或 Debug 详情。' : 'Useful for code, widget or debug detail.'}</Text>
        </CollapsibleBlockFrame>
      </Stack>
    </Stack>
  )
}

export const disclosureRecommendations = [
  {
    id: 'tool-catalog-category',
    title: 'Tool catalog categories',
    description: 'ToolCatalogPanel stacks Disclosure with surface="muted", meta counts, and tool rows with trailing Checkbox.',
    preview: (
      <Disclosure surface="muted" defaultOpen showDot={false} title="Filesystem" description="Scoped tools" meta="8">
        <Stack className="py-2">
          <Text tone="caption" className="text-muted-foreground">
            read_file · list_dir …
          </Text>
        </Stack>
      </Disclosure>
    ),
    code: `// components/business/tool/ToolCatalogPanel.tsx
<Disclosure
  key={category.id}
  className={styles.categorySection}
  surface="muted"
  defaultOpen={false}
  description={category.description}
  meta={category.meta}
  showDot={false}
  title={category.title}
>
  {category.tools.map((tool) => (
    <div key={tool.id} className={styles.toolRow}>
      ...
      <Checkbox checked={tool.enabled} size="sm" onCheckedChange={tool.onEnabledChange} />
    </div>
  ))}
</Disclosure>`,
  },
  {
    id: 'tool-call-card',
    title: 'Chat tool disclosure',
    description:
      'ToolCallBlock renders ToolDisclosureCard with status tone/icon, wrench leading icon, args/result stacks, or CompactToolRow when compact.',
    preview: (
      <div className="max-w-[360px]">
        <ToolDisclosureCard
          title="memory_search"
          subtitle="Query workspace knowledge"
          statusTone="success"
          statusIcon={<CheckIcon size={13} />}
          leadingIcon={<WrenchIcon size={12} />}
          defaultOpen={false}
        >
          <Text tone="caption" className="text-muted-foreground">
            Args / result …
          </Text>
        </ToolDisclosureCard>
      </div>
    ),
    code: `// components/debug/toolRenders/ToolCallBlock.tsx
<ToolDisclosureCard
  statusTone={tone}
  statusIcon={...}
  leadingIcon={<WrenchIcon size={12} className={styles.toolIcon} />}
  title={displayName}
  meta={...}
  subtitle={description}
  defaultOpen={false}
>
  <Stack className={styles.sections} gap="sm">...</Stack>
</ToolDisclosureCard>`,
  },
  {
    id: 'widget-debug-frame',
    title: 'Widget debug frame',
    description: 'WidgetToolRender wraps the iframe/code toggle in CollapsibleBlockFrame with expand labels and header actions.',
    preview: (
      <CollapsibleBlockFrame
        open
        title="Widget"
        meta="preview"
        expandLabel="Expand"
        collapseLabel="Collapse"
        onOpenChange={() => undefined}
      >
        <Text tone="caption">WidgetFrame / SyntaxHighlighter …</Text>
      </CollapsibleBlockFrame>
    ),
    code: `// components/debug/toolRenders/widget/WidgetToolRender.tsx
<CollapsibleBlockFrame
  className={styles.root}
  open={isExpanded}
  title={title}
  meta={headerMeta}
  expandLabel={t('chat.widgetExpand')}
  collapseLabel={t('chat.widgetCollapse')}
  onOpenChange={setIsExpanded}
  actions={hasRenderableWidget ? <>...</> : undefined}
>
  ...
</CollapsibleBlockFrame>`,
  },
]
