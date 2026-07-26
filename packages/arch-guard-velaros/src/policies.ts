/**
 * VelarOS 项目特有策略表。
 *
 * 这里只描述"配置型"策略；真正的扫描逻辑由 @velaros/arch-guard 的内置规则承担。
 * 项目专属逻辑（IPC 绑定、Renderer Registries 等）以单独 check 形式存在于 ./checks/。
 */

const VelarosForbiddenImports: Readonly<Record<string, string>> = {
  '@radix-ui/react-popover':
    'Use `@velaros-ai/ui` Popover primitives. Radix Popover is intentionally banned.',
}

const VelarosNoTailwindMarker = '@velaros-no-tailwind'

const VelarosBarrelImports: Readonly<Record<string, string>> = {
  '@/i18n/core/I18nProvider': '@/i18n',
  '@/i18n/core/i18n.shared': '@/i18n',
  '@/i18n/messages': '@/i18n',
}

/** App-only `@shared/*` import paths that must not be replaced with `@velaros-ai/core/*`. */
const VelarosAppSharedImportAllowlist: ReadonlySet<string> = new Set([
  '@shared/constants/appResourcePlugins',
  '@shared/constants/brandIcon',
  '@shared/constants/config',
  '@shared/constants/defaultEditor',
  '@shared/constants/defaultEditorIcons',
  '@shared/constants/storage',
  '@shared/constants/team',
  '@shared/constants/toolRendering',
  '@shared/constants/windows',
  '@shared/constants/workspaceAgentSignals',
  '@shared/extensions',
] as const)

function buildSharedCoreDirectImportMap(): Readonly<Record<string, string>> {
  const relativePaths = [
    'assert',
    'chat-stream',
    'constants/agentRoles',
    'constants/chat',
    'constants/modelCatalog',
    'constants/modelProviderManifest',
    'constants/promptFeatures',
    'constants/runProfiles',
    'constants/skills',
    'constants/steps',
    'constants/teamModelScores',
    'constants/toolSurfaceProfiles',
    'constants/typedFieldAsserts',
    'constants/workspaceVisibility',
    'error',
    'logger',
    'result',
    'types',
    'types/agent',
    'types/chatRuntime',
    'types/devWorkbench',
    'types/execution',
    'types/knowledge',
    'types/skill',
    'types/storage',
    'types/system',
    'types/systemTool',
    'types/team',
    'types/tool',
    'types/workbench',
    'types/workspace',
    'utils/CommandParsingHelper',
    'utils/PathContainmentHelper',
    'utils/PlatformCompatibilityHelper',
    'utils/contextUsage',
    'utils/sessionSearchText',
    'utils/toolResultSerialization',
  ] as const

  const entries: Record<string, string> = {}
  for (const relativePath of relativePaths) {
    const sharedSpecifier = `@shared/${relativePath}`
    if (VelarosAppSharedImportAllowlist.has(sharedSpecifier)) continue

    const modulePath = relativePath.replace(/\/index$/, '')
    const coreSpecifier =
      modulePath === 'logger'
        ? '@velaros-ai/core/logger'
        : modulePath === 'types'
          ? '@velaros-ai/core/types'
          : `@velaros-ai/core/${modulePath}`

    entries[sharedSpecifier] = coreSpecifier
  }

  return entries
}

const VelarosCanonicalCoreDirectImports: Readonly<Record<string, string>> =
  buildSharedCoreDirectImportMap()

const VelarosAppSharedImplementationAllowlist: ReadonlySet<string> = new Set([
  'bun-test.d.ts',
  'capabilities/DesktopCapabilityScopeDescriptors.ts',
  'capabilities/DesktopCapabilityScopes.ts',
  'capabilities/DesktopHajimiTaskPolicy.ts',
  'capabilities/DesktopPromptFeatures.ts',
  'capabilities/DesktopResidentTools.ts',
  'capabilities/DesktopToolCategoryOverrides.ts',
  'capabilities/DesktopToolSpacePolicy.ts',
  'capabilities/DesktopTurnContextPolicy.ts',
  'conversation/DesktopChatPersistenceAdapter.ts',
  'conversation/ProductConversation.ts',
  'constants/appResourcePlugins.ts',
  'constants/brandIcon.ts',
  'constants/config.ts',
  'constants/defaultEditor.ts',
  'constants/defaultEditorIcons.ts',
  'constants/storage.ts',
  'constants/team.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'constants/windows.ts',
  'extensions.ts',
  'model/DesktopModelCatalog.ts',
  'types/globals.d.ts',
  'types/velaros-globals.d.ts',
] as const)

const VelarosPackageReadmeRequiredSections: readonly string[] = [
  '## Responsibility',
  '## Public Imports',
  '## Boundary',
]

/**
 * VelarOS 分层定义（用于通用 layer-boundaries 规则）。
 *
 * 把现有 detectLayer + isForbiddenImport 的硬编码逻辑改写成数据驱动版本。
 */
const VelarosLayers: Readonly<Record<string, readonly string[]>> = {
  shared: ['apps/desktop/src/shared/**'],
  renderer: ['apps/desktop/src/renderer/src/**'],
  preload: ['apps/desktop/src/preload/**'],
  'main-domain': ['apps/desktop/src/main/domain/**'],
  'main-services': ['apps/desktop/src/main/services/**'],
  'main-tools': ['apps/desktop/src/main/tools/**'],
  'main-storage': ['apps/desktop/src/main/storage/**'],
  'main-agent': ['apps/desktop/src/main/agent/**'],
  'main-interface': ['apps/desktop/src/main/interface/**'],
  'main-infrastructure': ['apps/desktop/src/main/infrastructure/**'],
  'main-other': ['apps/desktop/src/main/**'],
}

const VelarosLayerRules: Readonly<Record<string, { cannotImport: readonly string[] }>> = {
  shared: {
    cannotImport: [
      'renderer',
      'preload',
      'main-domain',
      'main-services',
      'main-tools',
      'main-storage',
      'main-agent',
      'main-interface',
      'main-infrastructure',
      'main-other',
    ],
  },
  renderer: {
    cannotImport: [
      'preload',
      'main-domain',
      'main-services',
      'main-tools',
      'main-storage',
      'main-agent',
      'main-interface',
      'main-infrastructure',
      'main-other',
    ],
  },
  preload: {
    cannotImport: [
      'renderer',
      'main-domain',
      'main-services',
      'main-tools',
      'main-storage',
      'main-agent',
      'main-interface',
      'main-infrastructure',
      'main-other',
    ],
  },
  'main-domain': {
    cannotImport: ['renderer', 'preload', 'main-services', 'main-tools'],
  },
  'main-tools': { cannotImport: ['renderer', 'preload', 'main-storage'] },
  'main-storage': { cannotImport: ['renderer', 'preload', 'main-services', 'main-tools'] },
}

/**
 * VelarOS 项目用到的 path alias 表，供 layer-boundaries 解析 @xxx 类 specifier。
 */
const VelarosAliases: ReadonlyArray<{ prefix: string; target: string }> = [
  { prefix: '@', target: 'apps/desktop/src/renderer/src' },
  { prefix: '@shared', target: 'apps/desktop/src/shared' },
  { prefix: '@hooks', target: 'apps/desktop/src/renderer/src/hooks' },
  { prefix: '@business', target: 'apps/desktop/src/renderer/src/components/business' },
  {
    prefix: '@business-styles',
    target: 'apps/desktop/src/renderer/src/styles/components/business',
  },
  { prefix: '@utils', target: 'apps/desktop/src/renderer/src/utils' },
  { prefix: '@components', target: 'apps/desktop/src/renderer/src/components' },
  { prefix: '@features', target: 'apps/desktop/src/renderer/src/features' },
  { prefix: '@pages', target: 'apps/desktop/src/renderer/src/pages' },
  { prefix: '@styles', target: 'apps/desktop/src/renderer/src/styles' },
]

/**
 * VelarOS 注释漂移规则集（迁自历史 scripts/checks/architectureCommentDriftChecks.mjs，原文件已删除）。
 *
 * 这是注入到通用 `comments/responsibility-comment-drift` 规则的数据；
 * 项目内有新的"已迁移走的旧职责"需要禁止时，在这里追加即可。
 */
const VelarosResponsibilityCommentDriftRules = [
  {
    id: 'main-agent-runner-host-assembly',
    scopes: ['apps/desktop/src/main/agent/', 'apps/desktop/src/main/execution/'],
    stalePatterns: [
      /AgentRunner\s*(?:是|作为).{0,24}(?:LLM\s*\+\s*tool\s*loop|Agent\s*Loop|while\s*主循环).{0,24}执行引擎/,
      /真正运行\s*LLM\s*\+\s*tool\s*loop\s*的执行引擎/,
      /从这里开始真正的\s*LLM\s*\+\s*tool\s*loop/,
      /AgentRunner\s+—\s+Agent\s+Loop\s*执行引擎/,
      /AgentRunner.{0,24}ToolExecutor.{0,24}工具并发编排/,
    ],
    guidance:
      'AgentRunner 只做 main 宿主装配入口；通用 loop、tool executor、history 写回在 @velaros-ai/agent-runtime。',
  },
] as const

export {
  VelarosAliases,
  VelarosAppSharedImplementationAllowlist,
  VelarosAppSharedImportAllowlist,
  VelarosBarrelImports,
  VelarosCanonicalCoreDirectImports,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
  VelarosResponsibilityCommentDriftRules,
}
