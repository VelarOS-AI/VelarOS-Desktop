import { isEmpty } from '@velaros-ai/core'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import type {
  InstalledExtensionGroupViewModel,
  InstalledExtensionItemViewModel,
} from '@hooks/settings/useInstalledExtensionsOverview'
import { useInstalledExtensionsOverview } from '@hooks/settings/useInstalledExtensionsOverview'
import { useI18n } from '@/i18n'

function ExtensionRow({ item }: { item: InstalledExtensionItemViewModel }): ReactElement {
  return (
    <SettingsRow title={item.title} description={item.detail}>
      {item.enabled !== null && (
        <Switch
          size="sm"
          checked={item.enabled}
          disabled={!item.onEnabledChange}
          aria-label={item.title}
          onCheckedChange={(enabled) => item.onEnabledChange?.(enabled)}
        />
      )}
    </SettingsRow>
  )
}

function ExtensionGroupCard({
  group,
  countLabel,
}: {
  group: InstalledExtensionGroupViewModel
  countLabel: string
}): ReactElement {
  return (
    <SettingsCard>
      <SettingsRow title={group.title} description={group.hint}>
        <span>{countLabel}</span>
      </SettingsRow>
      {isEmpty(group.items) && <SettingsRow title={group.emptyLabel} />}
      {group.items.map((item) => (
        <ExtensionRow key={`${group.source}:${item.key}`} item={item} />
      ))}
    </SettingsCard>
  )
}

/**
 * 「扩展」聚合页的总览分区 —— 装了什么 / 开着没，按来源分组，一页看完。
 *
 * 为什么先有总览再有各来源的详情分区：四类东西（资源插件 / CLI 连接器 / Mods / 技能）在产品
 * 语义上都是「我装的一个东西」，但安装与启停机制完全不同，此前各占一个 tab——用户问「我怎么
 * 关掉 X」有四个不同答案，且得先知道 X 属于哪一类。本分区只做**展示层聚合**：每一项的开关照旧
 * 走它自己既有的通道（插件走 settings.json 的停用数组、mod 走 pack store、技能走技能库），
 * 启停权威的单注册表收敛是另一批的事。
 */
export function InstalledExtensionsOverviewSection(): ReactElement {
  const { t } = useI18n()
  const model = useInstalledExtensionsOverview()

  return (
    <SettingsSection
      title={t('settings.extensionsOverviewTitle')}
      description={t('settings.extensionsOverviewDescription')}
    >
      {model.groups.map((group) => (
        <ExtensionGroupCard
          key={group.source}
          group={group}
          countLabel={t('settings.extensionsInstalledCount', {
            count: String(group.installedCount),
          })}
        />
      ))}
    </SettingsSection>
  )
}
