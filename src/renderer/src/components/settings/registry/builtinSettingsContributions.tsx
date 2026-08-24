import { DesktopModSettingsSections } from '@mods/rendererCatalog'
import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { ModelSettingsSection } from '../model/ModelSettingsSection'
import { AppResourcePluginMarketplacePanel } from '../sections/AppResourcePluginMarketplacePanel'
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
  // 由 `SettingsTabRouteRedirects` 把旧深链折到通用「扩展」——不能只删这一条而不加重定向，
  // 那会让 `?tab=mods` 落进一个没有任何分区的领域，`buildSettingsContributionIndex` 当场抛错，
  // 而 `App.tsx` 的 RenderErrorBoundary 不覆盖 `useSettingsPageModel` 的 memo：白屏的是整个应用。
]
