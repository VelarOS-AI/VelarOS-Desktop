import {
  buildModOwnedSettingsTabId,
  type ModSettingsValuesByMod,
  type ModSettingValue,
  type SystemModOverview,
} from '@velaros/ipc'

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
 * **只收要上设置页的分区**：显式点名了功能领域的，或声明了 `ownTab` 要自己开一格的。
 * mod 设置的家仍在 Mods 页它自己名下，上设置页是作者主动要求的**额外**投影，不是默认落点
 * ——否则「一个 mod 的注册集中到一起」就不成立，每装一个 mod 都会有东西挤进「扩展」页。
 *
 * 免重启：输入是 `SystemModOverview` 快照，启停 mod 会刷新它，分区随之增删
 * （ModService 的 activatePack / deactivate 已是进程内即时生效，P3b 先例）。
 */
export function materializeModSettingsContributions(
  overview: Nullable<SystemModOverview>,
  values: ModSettingsValuesByMod,
  onChange: (modId: string, key: string, value: ModSettingValue) => void
): readonly SettingsContribution[] {
  return collectModSettingsGroupBindings(overview, 'settings-page').map(
    ({ modId, modName, group }) =>
      defineSettingsContribution({
        id: `mod.${modId}.${group.id}`,
        // 声明了 `ownTab` 就落自己的 tab；否则落它点名的功能领域。
        domain: group.ownTab ? buildModOwnedSettingsTabId(modId) : group.domain,
        order: group.order,
        source: { kind: 'mod', modId, name: modName },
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
