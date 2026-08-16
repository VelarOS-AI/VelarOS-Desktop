import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import type { ModSettingsValuesByMod, ModSettingValue, SystemModOverview } from '@velaros/ipc'

import { PetModId } from '@shared/pet/PetMod'

import { ModelSettingsSection } from '../model/ModelSettingsSection'
import { AppResourcePluginMarketplacePanel } from '../sections/AppResourcePluginMarketplacePanel'
import { CliConnectorMarketplacePanel } from '../sections/CliConnectorMarketplacePanel'
import { MemorySettingsSection } from '../sections/MemorySettingsSection'
import { PermissionsSettingsSection } from '../sections/PermissionsSettingsSection'
import { PetSettingsSection } from '../sections/PetSettingsSection'
import { PreferencesSettingsSection } from '../sections/PreferencesSettingsSection'
import { RemoteHostSettingsSection } from '../sections/RemoteHostSettingsSection'
import { SystemSettingsSection } from '../sections/SystemSettingsSection'
import { ToolSettingsPanel } from '../sections/ToolSettingsPanel'

import {
  defineSettingsContribution,
  type SettingsContribution,
} from './settingsContributionRegistry'

type ModelSettingsProviderCardRef = Parameters<typeof ModelSettingsSection>[0]['providerCardRef']

/**
 * 产品内置设置分区 —— **经与 mod 分区完全相同的注册出口注册**。
 *
 * 这是裁决 6「官方功能自食狗粮」在设置轴上的验收线（§3.5 修订第 3 条 / §10.6 同构）：
 * 旧的 `SettingsTabRenderers`（`Record<SettingsTab, Renderer>` 穷举 map）**已物理删除**，
 * 不留双脑——内置分区没有专有代码路径，它只是先注册的那一批。
 *
 * 领域一栏此刻恰好与 tab 一一对应，那是**当下的事实**而不是结构约束：一个领域可以有多条
 * 分区（mod 贡献进来就会有），拆分某个内置巨型分区也不需要动注册机制。
 */
export const BuiltinSettingsContributions: readonly SettingsContribution[] = [
  defineSettingsContribution({
    id: 'builtin.preferences',
    domain: 'preferences',
    render: () => <PreferencesSettingsSection />,
  }),
  defineSettingsContribution({
    id: 'builtin.system',
    domain: 'system',
    render: () => <SystemSettingsSection />,
  }),
  defineSettingsContribution({
    id: 'builtin.permissions',
    domain: 'permissions',
    render: () => <PermissionsSettingsSection />,
  }),
  defineSettingsContribution({
    id: 'builtin.model',
    domain: 'model',
    render: ({ providerCardRef }) => (
      <ModelSettingsSection providerCardRef={providerCardRef as ModelSettingsProviderCardRef} />
    ),
  }),
  defineSettingsContribution({
    id: 'builtin.memory',
    domain: 'memory',
    render: () => <MemorySettingsSection />,
  }),
  /*
   * 「扩展」页 = 各类来源各自的详情分区，order 决定页内顺序。
   * 插件 / CLI / 技能 / Agents 等旧 tab 因此变成零贡献（路由重定向到这里，见 SettingsTabRouteRedirects）。
   *
   * **总览分区已删**：它把已装的插件 / CLI 列一遍，紧接着下面几块又各列一遍同样的东西
   * ——同一页两份清单，且下面那份还带完整操作，总览只多出一个计数。Mods 那一组更是第三份，
   * 而注册表已经搬去独立页面了。聚合层没有第二个消费者时就不该存在。
   *
   * **技能与自定义 Agent 的独立分区已删**（§13 判决）：它们是 mod 的两根既有贡献轴
   * （`skills` / `subAgentTypes`），不再是独立扩展类别——注册面单源在 mod 轴，管理入口是
   * Mods 页的社区/用户 pack；本地文件档（storage/skills/*.md、agents 目录）保留为
   * local-dev 便利来源，只是不再有自己的设置面板。
   */
  defineSettingsContribution({
    id: 'builtin.plugins',
    domain: 'extensions',
    order: 110,
    render: () => <AppResourcePluginMarketplacePanel />,
  }),
  defineSettingsContribution({
    id: 'builtin.connectors',
    domain: 'extensions',
    order: 120,
    render: () => <CliConnectorMarketplacePanel />,
  }),
  defineSettingsContribution({
    id: 'builtin.remote-host',
    domain: 'tools',
    order: 90,
    render: () => <RemoteHostSettingsSection />,
  }),
  defineSettingsContribution({
    id: 'builtin.tools',
    domain: 'tools',
    // ToolSettingsPanel 不自带分区外壳，唯一一处需要包一层的内置分区。
    render: ({ t }) => (
      <SettingsSection title={t('settings.tabTools')}>
        <ToolSettingsPanel />
      </SettingsSection>
    ),
  }),
  // 注册表已整体搬出设置页（`/mods` 独立页面，左下角账户菜单进）。`mods` 领域因此零分区，
  // 由 `SettingsTabRouteRedirects` 把深链折到「扩展」——不能只删这一条而不加重定向，
  // 那会让 `?tab=mods` 落进一个没有任何分区的领域，`buildSettingsContributionIndex` 当场抛错，
  // 而 `App.tsx` 的 RenderErrorBoundary 不覆盖 `useSettingsPageModel` 的 memo：白屏的是整个应用。
]

/**
 * 桌宠 Mod 的产品级设置贡献 —— Mod 不在激活态就一条都不注册。
 *
 * 与上面那批的差别只有一个字：上面是「产品内置」，这里是「激活才有」。哈基米（桌宠）要
 * 保持随时可停用，所以它的 tab 不能无条件生效——`getVisibleSettingsTabDefinitions`
 * 按「该领域有没有分区」判可见性，因此不注册 = tab 从条上消失，不留空壳。
 *
 * 它与声明式第三方设置走相同的 `defineSettingsContribution` 出口，只是 Desktop 为官方原生
 * 能力提供专用渲染器。来源明确标成 `velaros.pet`，不再伪装成 builtin 分区。
 */
export function materializePetModSettingsContribution(
  overview: Nullable<SystemModOverview>,
  values: ModSettingsValuesByMod,
  onChange: (modId: string, key: string, value: ModSettingValue) => void
): readonly SettingsContribution[] {
  const active =
    overview?.packs.some(
      (pack) =>
        pack.id === PetModId &&
        pack.enabled &&
        (pack.status === 'active' || pack.status === 'partial')
    ) ?? false
  if (!active) return []
  return [
    defineSettingsContribution({
      id: `mod.${PetModId}.product-settings`,
      domain: 'pet',
      source: { modId: PetModId, modName: '桌面宠物' },
      render: () => <PetSettingsSection values={values[PetModId] ?? {}} onChange={onChange} />,
    }),
  ]
}
