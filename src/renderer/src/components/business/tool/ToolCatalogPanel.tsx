import { memo, type ReactElement } from 'react'

import { Checkbox, Disclosure, Stack } from '@velaros/ui-foundation'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/tool/ToolCatalogPanel.module.css'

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
}

export interface ToolCatalogPanelProps {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

function ToolCatalogPanelImpl({ categories, stateMessage }: ToolCatalogPanelProps): ReactElement {
  if (stateMessage || !categories.length) {
    return <p className={styles.stateText}>{stateMessage}</p>
  }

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
          {category.tools.map((tool) => (
            <div
              key={tool.id}
              className={StyleUtils.cn(styles.toolRow, tool.overridden && styles.toolRowOverridden)}
            >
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
          ))}
        </Disclosure>
      ))}
    </Stack>
  )
}

export const ToolCatalogPanel = memo(ToolCatalogPanelImpl)
ToolCatalogPanel.displayName = 'ToolCatalogPanel'
