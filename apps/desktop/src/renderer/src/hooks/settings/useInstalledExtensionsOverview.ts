import { useMemo } from 'react'

import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'

import { useAppResourcePluginSettings } from './useAppResourcePluginSettings'
import { useCliConnectorSettings } from './useCliConnectorSettings'
import { useModSettings } from './useModSettings'
import { useSkillMarketplaceSettings } from './useSkillMarketplaceSettings'

/**
 * 「我装的一个东西」的四类来源。
 *
 * 它们在产品语义上是同一件事，只是安装机制不同：资源插件（自带运行时的重量级能力包）、
 * CLI 连接器（宿主机上已有的命令行工具）、Mods（声明式贡献点包）、技能（纯 markdown 行为知识）。
 * 启停权威此刻仍分居四处存储——本视图**只做展示层聚合**，每一项的开关照旧走它自己的通道。
 */
type InstalledExtensionSourceId = 'plugin' | 'connector' | 'mod' | 'skill'

export interface InstalledExtensionItemViewModel {
  key: string
  title: string
  /** 一行副标题：版本 / 状态 / 来源信任等，各来源自己拼。 */
  detail: string
  /** null = 这一类当前没有启停控件（CLI 连接器只有探针状态）。 */
  enabled: Nullable<boolean>
  onEnabledChange: Nullable<(enabled: boolean) => void>
}

export interface InstalledExtensionGroupViewModel {
  source: InstalledExtensionSourceId
  title: string
  hint: string
  /** 已装数量（不含市场里可装但未装的条目）。 */
  installedCount: number
  emptyLabel: string
  items: InstalledExtensionItemViewModel[]
}

interface InstalledExtensionsOverviewViewModel {
  loading: boolean
  groups: InstalledExtensionGroupViewModel[]
}

const GroupCopyKeys: Record<
  InstalledExtensionSourceId,
  { title: MessageKey; hint: MessageKey; empty: MessageKey }
> = {
  plugin: {
    title: 'settings.extensionsGroupPluginTitle',
    hint: 'settings.extensionsGroupPluginHint',
    empty: 'settings.extensionsGroupPluginEmpty',
  },
  connector: {
    title: 'settings.extensionsGroupConnectorTitle',
    hint: 'settings.extensionsGroupConnectorHint',
    empty: 'settings.extensionsGroupConnectorEmpty',
  },
  mod: {
    title: 'settings.extensionsGroupModTitle',
    hint: 'settings.extensionsGroupModHint',
    empty: 'settings.extensionsGroupModEmpty',
  },
  skill: {
    title: 'settings.extensionsGroupSkillTitle',
    hint: 'settings.extensionsGroupSkillHint',
    empty: 'settings.extensionsGroupSkillEmpty',
  },
}

/**
 * 「装了什么 / 开着没」的单一读视图。
 *
 * 四个来源各有自己的 hook（也各自被下面的详情分区复用），这里只把它们折成同一种行模型，
 * 让用户在一页里看完，不必先猜 X 属于哪一类才知道去哪个 tab 找它。
 */
export function useInstalledExtensionsOverview(): InstalledExtensionsOverviewViewModel {
  const { t } = useI18n()
  const plugins = useAppResourcePluginSettings()
  const connectors = useCliConnectorSettings()
  const mods = useModSettings()
  const skills = useSkillMarketplaceSettings()

  return useMemo((): InstalledExtensionsOverviewViewModel => {
    // 插件目录里未安装的条目属于「市场」，不算已装物。
    const installedPlugins = plugins.plugins.filter((plugin) => plugin.action.kind !== 'install')
    const modPacks = [...(mods.overview?.bundled ?? []), ...(mods.overview?.packs ?? [])]

    const groups: InstalledExtensionGroupViewModel[] = [
      {
        source: 'plugin',
        ...describeGroup('plugin', t),
        installedCount: installedPlugins.length,
        items: installedPlugins.map((plugin) => ({
          key: plugin.id,
          title: plugin.title,
          detail: [plugin.versionLabel, plugin.badgeLabel, plugin.errorLabel]
            .filter((part): part is string => !!part)
            .join(' · '),
          enabled: plugin.action.kind === 'toggle' ? plugin.action.enabled : null,
          onEnabledChange:
            plugin.action.kind === 'toggle'
              ? (enabled: boolean) => plugins.setEnabled(plugin.id, enabled)
              : null,
        })),
      },
      {
        source: 'connector',
        ...describeGroup('connector', t),
        installedCount: connectors.connectors.filter(
          (connector) => connector.statusTone !== 'missing'
        ).length,
        // CLI 连接器没有启停位（装了并鉴权过就是可用）——这里如实呈现探针状态，不假装有开关。
        items: connectors.connectors.map((connector) => ({
          key: connector.id,
          title: connector.title,
          detail: [connector.versionLabel, connector.statusLabel, connector.errorLabel]
            .filter((part): part is string => !!part)
            .join(' · '),
          enabled: null,
          onEnabledChange: null,
        })),
      },
      {
        source: 'mod',
        ...describeGroup('mod', t),
        installedCount: modPacks.length,
        items: modPacks.map((pack) => ({
          key: pack.id,
          title: pack.id,
          detail: [`v${pack.version || '—'}`, pack.status, ...pack.reasons].join(' · '),
          enabled: pack.enabled,
          // 随包 mod 与降级不可读时不给开关（与注册表高级视图同一判据）。
          onEnabledChange:
            pack.kind === 'system' || mods.busy
              ? null
              : (enabled: boolean) => mods.setEnabled(pack.id, enabled),
        })),
      },
      {
        source: 'skill',
        ...describeGroup('skill', t),
        installedCount: skills.installed.length,
        items: skills.installed.map((skill) => ({
          key: skill.id,
          title: skill.name,
          detail: [skill.versionLabel, skill.sourceLabel, skill.systemKindLabel]
            .filter((part): part is string => !!part)
            .join(' · '),
          enabled: skill.enabled,
          onEnabledChange: skill.toggleable
            ? (enabled: boolean) => skills.setSkillEnabled(skill.id, enabled)
            : null,
        })),
      },
    ]

    return {
      loading: plugins.loading || connectors.loading || skills.loading || mods.overview === null,
      groups,
    }
  }, [connectors, mods, plugins, skills, t])
}

function describeGroup(
  source: InstalledExtensionSourceId,
  t: (key: MessageKey) => string
): { title: string; hint: string; emptyLabel: string } {
  const keys = GroupCopyKeys[source]
  return { title: t(keys.title), hint: t(keys.hint), emptyLabel: t(keys.empty) }
}
