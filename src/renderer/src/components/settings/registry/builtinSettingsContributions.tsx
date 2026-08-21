import { DesktopModSettingsSections } from '@mods/rendererCatalog'
import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { ModelSettingsSection } from '../model/ModelSettingsSection'
import { AppResourcePluginMarketplacePanel } from '../sections/AppResourcePluginMarketplacePanel'
import { CliConnectorMarketplacePanel } from '../sections/CliConnectorMarketplacePanel'
import { PermissionsSettingsSection } from '../sections/PermissionsSettingsSection'
import { PreferencesSettingsSection } from '../sections/PreferencesSettingsSection'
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
  ...DesktopModSettingsSections,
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
  /*
   * 资源插件保留独立页签：Computer Use、MarkItDown、CodeGraph、Whisper 都是需要单独下载、
   * 启停和查看运行态的外部项目，因此保留「插件」为可直接进入的安装页。Mod 仍是能力组合层，
   * 资源插件则只负责平台相关二进制/运行时的交付，两者不混成同一个生命周期。
   */
  defineSettingsContribution({
    id: 'builtin.plugins',
    domain: 'plugins',
    render: () => <AppResourcePluginMarketplacePanel />,
  }),
  /*
   * 「扩展」页 = 其余扩展来源的详情分区，order 决定页内顺序。
   * CLI / 技能 / Agents 等旧 tab 因此变成零贡献（路由重定向到这里，见 SettingsTabRouteRedirects）。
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
    id: 'builtin.connectors',
    domain: 'extensions',
    order: 120,
    render: () => <CliConnectorMarketplacePanel />,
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
  // 由 `SettingsTabRouteRedirects` 把旧深链折到「扩展」——不能只删这一条而不加重定向，
  // 那会让 `?tab=mods` 落进一个没有任何分区的领域，`buildSettingsContributionIndex` 当场抛错，
  // 而 `App.tsx` 的 RenderErrorBoundary 不覆盖 `useSettingsPageModel` 的 memo：白屏的是整个应用。
]
