import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { ModelSettingsSection } from '../model/ModelSettingsSection'
import { AppResourcePluginMarketplacePanel } from '../sections/AppResourcePluginMarketplacePanel'
import { CliConnectorMarketplacePanel } from '../sections/CliConnectorMarketplacePanel'
import { CustomAgentSettingsPanel } from '../sections/CustomAgentSettingsPanel'
import { InstalledExtensionsOverviewSection } from '../sections/InstalledExtensionsOverviewSection'
import { MemorySettingsSection } from '../sections/MemorySettingsSection'
import { ModsSettingsSection } from '../sections/ModsSettingsSection'
import { PermissionsSettingsSection } from '../sections/PermissionsSettingsSection'
import { SkillSettingsPanel } from '../sections/SkillSettingsPanel'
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
  // 「扩展」页 = 总览 + 四类来源各自的详情分区，order 决定页内顺序。
  // 插件 / CLI / 技能三个旧 tab 因此变成零贡献（路由重定向到这里，见 SettingsTabRouteRedirects）。
  defineSettingsContribution({
    id: 'builtin.extensions.overview',
    domain: 'extensions',
    order: 10,
    render: () => <InstalledExtensionsOverviewSection />,
  }),
  defineSettingsContribution({
    id: 'builtin.skills',
    domain: 'extensions',
    order: 130,
    render: () => <SkillSettingsPanel />,
  }),
  defineSettingsContribution({
    id: 'builtin.agents',
    domain: 'agents',
    render: () => <CustomAgentSettingsPanel />,
  }),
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
    id: 'builtin.tools',
    domain: 'tools',
    // ToolSettingsPanel 不自带分区外壳，唯一一处需要包一层的内置分区。
    render: ({ t }) => (
      <SettingsSection title={t('settings.tabTools')}>
        <ToolSettingsPanel />
      </SettingsSection>
    ),
  }),
  defineSettingsContribution({
    id: 'builtin.mods',
    domain: 'mods',
    render: ({ openDomain }) => <ModsSettingsSection onOpenSettingsDomain={openDomain} />,
  }),
]
