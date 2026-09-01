import { memo, type ReactElement, useMemo, useState } from 'react'
import { isEmpty } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Checkbox } from '@velaros-ai/ui/primitives/forms/Checkbox'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Disclosure } from '@velaros-ai/ui/primitives/layout/Disclosure'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'

import { useI18n } from '@/i18n'

import styles from '@/styles/components/business/tool/ToolCatalogPanel.module.css'

const cx = StyleUtils.bindCx(styles)

/** 常驻标注：每轮都带真实 schema 进模型请求的工具；按需换入的工具没有这个字段。 */
export interface ToolCatalogResidency {
  /** 常驻档：全空间 or 只在部分空间。 */
  scope: 'global' | 'space'
  /** 徽标文案，已含空间名（如「常驻 · 项目开发」）。 */
  label: string
}

export interface ToolCatalogItem {
  id: string
  name: string
  description: string
  meta?: string
  enabled: boolean
  disabled?: boolean
  overridden?: boolean
  residency: LooseOptional<ToolCatalogResidency>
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

interface ToolCatalogPanelProps {
  categories: ToolCatalogCategory[]
  stateMessage?: string
  /** 详细工具说明只属于调试视图；工具身份、注册数和启停控制始终可见。 */
  showToolDescriptions: boolean
}

/** 视图口径：`all` 看全量工具面，`resident` 只看每轮常驻的那一小撮。 */
type ToolCatalogScope = 'all' | 'resident'

/**
 * 只保留常驻工具的目录视图。
 *
 * 分类和分组过滤后空掉就整条丢弃（免得留一排只有标题的空壳）；分类头部的计数**不重算**，
 * 那是全量口径的事实，跟着视图变会让「常驻 6」这种数字失去参照。
 */
function filterResidentCategories(categories: ToolCatalogCategory[]): ToolCatalogCategory[] {
  return categories
    .map((category) => ({
      ...category,
      tools: category.tools.filter((tool) => !!tool.residency),
      groups: category.groups
        ?.map((group) => ({ ...group, tools: group.tools.filter((tool) => !!tool.residency) }))
        .filter((group) => !isEmpty(group.tools)),
    }))
    .filter((category) => !isEmpty(category.tools))
}

function ToolCatalogPanelImpl({
  categories,
  stateMessage,
  showToolDescriptions,
}: ToolCatalogPanelProps): ReactElement {
  const { t } = useI18n()
  const [scope, setScope] = useState<ToolCatalogScope>('all')
  const residentCount = useMemo(
    () =>
      categories.reduce(
        (count, category) => count + category.tools.filter((tool) => !!tool.residency).length,
        0
      ),
    [categories]
  )
  const visibleCategories = useMemo(
    () => (scope === 'resident' ? filterResidentCategories(categories) : categories),
    [categories, scope]
  )

  if (stateMessage || isEmpty(categories)) return <p className={styles.stateText}>{stateMessage}</p>

  return (
    <Stack data-business-tool-catalog-panel gap="md">
      <div className={styles.scopeBar}>
        <p className={styles.scopeHint}>{t('tools.residentHint')}</p>
        <SegmentedControl
          ariaLabel={t('tools.scopeFilterLabel')}
          value={scope}
          variant="subtle"
          options={[
            {
              value: 'all',
              label: t('tools.scopeAll', {
                count: categories.reduce((count, category) => count + category.tools.length, 0),
              }),
            },
            { value: 'resident', label: t('tools.scopeResident', { count: residentCount }) },
          ]}
          onChange={setScope}
        />
      </div>

      {isEmpty(visibleCategories) ? (
        <p className={styles.stateText}>{t('tools.noResidentTools')}</p>
      ) : (
        visibleCategories.map((category) => (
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
                      <ToolCatalogRow
                        key={tool.id}
                        tool={tool}
                        showDescription={showToolDescriptions}
                      />
                    ))}
                  </div>
                ))
              : category.tools.map((tool) => (
                  <ToolCatalogRow
                    key={tool.id}
                    tool={tool}
                    showDescription={showToolDescriptions}
                  />
                ))}
          </Disclosure>
        ))
      )}
    </Stack>
  )
}

function ToolCatalogRow({
  tool,
  showDescription,
}: {
  tool: ToolCatalogItem
  showDescription: boolean
}): ReactElement {
  return (
    <div className={cx('toolRow', tool.overridden && 'toolRowOverridden')}>
      <Stack className={styles.toolCopy} gap="xs">
        <div className={styles.toolHeading}>
          <p className={styles.toolName}>{tool.name}</p>
          {!!tool.residency && (
            <span
              className={cx(
                'residencyBadge',
                tool.residency.scope === 'global' && 'residencyBadgeGlobal'
              )}
            >
              {tool.residency.label}
            </span>
          )}
        </div>
        {showDescription && <p className={styles.toolDescription}>{tool.description}</p>}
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
