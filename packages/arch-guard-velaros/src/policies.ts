/**
 * VelarOS 项目特有策略表。
 *
 * 这里只描述"配置型"策略；真正的扫描逻辑由 @velaros/arch-guard 的内置规则承担。
 * 项目专属逻辑（IPC 绑定、Renderer Registries 等）以单独 check 形式存在于 ./checks/。
 */

const VelarosForbiddenImports: Readonly<Record<string, string>> = {
  '@radix-ui/react-popover':
    'Use `@velaros/ui` Popover primitives. Radix Popover is intentionally banned.',
}

const VelarosNoTailwindMarker = '@velaros-no-tailwind'

const VelarosBarrelImports: Readonly<Record<string, string>> = {
  '@/i18n/core/I18nProvider': '@/i18n',
  '@/i18n/core/i18n.shared': '@/i18n',
  '@/i18n/messages': '@/i18n',
}

/** App-only `@shared/*` import paths that must not be replaced with `@velaros/core/*`. */
const VelarosAppSharedImportAllowlist: ReadonlySet<string> = new Set([
  '@shared/constants/brandIcon',
  '@shared/constants/defaultEditor',
  '@shared/constants/defaultEditorIcons',
  '@shared/constants/toolRendering',
  '@shared/constants/windows',
  '@shared/constants/workspaceAgentSignals',
  '@shared/extensions',
  '@shared/workbenchLanguageServices',
] as const)

function buildSharedCoreDirectImportMap(): Readonly<Record<string, string>> {
  const relativePaths = [
    'assert',
    'chat-stream',
    'constants/agentRoles',
    'constants/chat',
    'constants/config',
    'constants/modelCatalog',
    'constants/modelProviderManifest',
    'constants/promptFeatures',
    'constants/runProfiles',
    'constants/skills',
    'constants/steps',
    'constants/storage',
    'constants/team',
    'constants/teamModelScores',
    'constants/toolSurfaceProfiles',
    'constants/typedFieldAsserts',
    'constants/workspaceVisibility',
    'error',
    'logger',
    'memory/memoryMetadataContract',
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
        ? '@velaros/core/logger'
        : modulePath === 'types'
          ? '@velaros/core/types'
          : `@velaros/core/${modulePath}`

    entries[sharedSpecifier] = coreSpecifier
  }

  return entries
}

const VelarosCanonicalCoreDirectImports: Readonly<Record<string, string>> =
  buildSharedCoreDirectImportMap()

const VelarosAppSharedImplementationAllowlist: ReadonlySet<string> = new Set([
  'bun-test.d.ts',
  'constants/brandIcon.ts',
  'constants/defaultEditor.ts',
  'constants/defaultEditorIcons.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'constants/windows.ts',
  'extensions.ts',
  'types/globals.d.ts',
  'types/velaros-globals.d.ts',
  'workbenchLanguageServices.ts',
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
  shared: ['src/shared/**'],
  renderer: ['src/renderer/src/**'],
  preload: ['src/preload/**'],
  'main-domain': ['src/main/domain/**'],
  'main-services': ['src/main/services/**'],
  'main-tools': ['src/main/tools/**'],
  'main-storage': ['src/main/storage/**'],
  'main-agent': ['src/main/agent/**'],
  'main-interface': ['src/main/interface/**'],
  'main-infrastructure': ['src/main/infrastructure/**'],
  'main-other': ['src/main/**'],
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
  { prefix: '@', target: 'src/renderer/src' },
  { prefix: '@shared', target: 'src/shared' },
  { prefix: '@hooks', target: 'src/renderer/src/hooks' },
  { prefix: '@business', target: 'src/renderer/src/components/business' },
  { prefix: '@business-styles', target: 'src/renderer/src/styles/components/business' },
  { prefix: '@utils', target: 'src/renderer/src/utils' },
  { prefix: '@components', target: 'src/renderer/src/components' },
  { prefix: '@features', target: 'src/renderer/src/features' },
  { prefix: '@pages', target: 'src/renderer/src/pages' },
  { prefix: '@styles', target: 'src/renderer/src/styles' },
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
    scopes: ['src/main/agent/', 'src/main/execution/'],
    stalePatterns: [
      /AgentRunner\s*(?:是|作为).{0,24}(?:LLM\s*\+\s*tool\s*loop|Agent\s*Loop|while\s*主循环).{0,24}执行引擎/,
      /真正运行\s*LLM\s*\+\s*tool\s*loop\s*的执行引擎/,
      /从这里开始真正的\s*LLM\s*\+\s*tool\s*loop/,
      /AgentRunner\s+—\s+Agent\s+Loop\s*执行引擎/,
      /AgentRunner.{0,24}ToolExecutor.{0,24}工具并发编排/,
    ],
    guidance:
      'AgentRunner 只做 main 宿主装配入口；通用 loop、tool executor、history 写回在 @velaros/agent-runtime。',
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
