import { memo, type ReactElement } from 'react'

import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { Disclosure } from '@velaros/ui/primitives/layout/Disclosure'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/tool/ToolCatalogPanel.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ToolCatalogItem {
  id: string
  name: string
  description: string
  meta?: string
  enabled: boolean
  disabled?: boolean
  overridden?: boolean
  onEnabledChange: (enabled: boolean) => void
}

export interface ToolCatalogCategory {
  id: string
  title: string
  description?: string
  meta?: string
  tools: ToolCatalogItem[]
  groups?: ToolCatalogGroup[]
}

export interface ToolCatalogGroup {
  id: string
  title: string
  description?: string
  meta?: string
  tools: ToolCatalogItem[]
}

export interface ToolCatalogPanelProps {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

function ToolCatalogPanelImpl({ categories, stateMessage }: ToolCatalogPanelProps): ReactElement {
  if (stateMessage || !categories.length) return <p className={styles.stateText}>{stateMessage}</p>

  return (
    <Stack data-business-tool-catalog-panel gap="md">
      {categories.map((category) => (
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
          {category.groups
            ? category.groups.map((group) => (
                <div key={group.id} className={styles.groupSection}>
                  <div className={styles.groupHeader}>
                    <p className={styles.groupTitle}>{group.title}</p>
                    {!!group.meta && <p className={styles.groupMeta}>{group.meta}</p>}
                  </div>
                  {!!group.description && (
                    <p className={styles.groupDescription}>{group.description}</p>
                  )}
                  {group.tools.map((tool) => (
                    <ToolCatalogRow key={tool.id} tool={tool} />
                  ))}
                </div>
              ))
            : category.tools.map((tool) => <ToolCatalogRow key={tool.id} tool={tool} />)}
        </Disclosure>
      ))}
    </Stack>
  )
}

function ToolCatalogRow({ tool }: { tool: ToolCatalogItem }): ReactElement {
  return (
    <div className={cx('toolRow', tool.overridden && 'toolRowOverridden')}>
      <Stack className={styles.toolCopy} gap="xs">
        <p className={styles.toolName}>{tool.name}</p>
        <p className={styles.toolDescription}>{tool.description}</p>
        {!!tool.meta && <p className={styles.toolMeta}>{tool.meta}</p>}
      </Stack>

      <Checkbox
        className={styles.toolCheckbox}
        checked={tool.enabled}
        size="sm"
        disabled={tool.disabled}
        onCheckedChange={tool.onEnabledChange}
      />
    </div>
  )
}

export const ToolCatalogPanel = memo(ToolCatalogPanelImpl)
ToolCatalogPanel.displayName = 'ToolCatalogPanel'
