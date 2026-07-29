import type { ModSettingsValuesByMod, ModSettingValue, SystemModOverview } from '@velaros/ipc'

import { ModSettingsGroupSection } from './ModSettingsGroupSection'
import { collectModSettingsGroupBindings } from './modSettingsModel'
import {
  defineSettingsContribution,
  type SettingsContribution,
} from './settingsContributionRegistry'

/**
 * 把激活 mod 的 `ui.settings` 声明**物化**成设置分区贡献。
 *
 * 与 builtin 分区走同一个 `defineSettingsContribution` 出口——两类分区在注册表里没有
 * 任何结构差别，只有 `source` 字段（来源标注）不同。这就是「一套注册机制两类分区」。
 *
 * 免重启：输入是 `SystemModOverview` 快照，启停 mod 会刷新它，分区随之增删
 * （ModService 的 activatePack / deactivate 已是进程内即时生效，P3b 先例）。
 */
export function materializeModSettingsContributions(
  overview: Nullable<SystemModOverview>,
  values: ModSettingsValuesByMod,
  onChange: (modId: string, key: string, value: ModSettingValue) => void
): readonly SettingsContribution[] {
  return collectModSettingsGroupBindings(overview).map(({ modId, modName, group }) =>
    defineSettingsContribution({
      id: `mod.${modId}.${group.id}`,
      domain: group.domain,
      order: group.order,
      source: { modId, modName },
      render: ({ t }) => (
        <ModSettingsGroupSection
          modId={modId}
          modName={modName}
          group={group}
          values={values[modId] ?? {}}
          onChange={onChange}
          t={t}
        />
      ),
    })
  )
}
