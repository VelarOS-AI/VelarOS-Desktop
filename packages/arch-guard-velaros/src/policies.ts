/**
 * VelarOS 项目特有策略表。
 *
 * 这里只描述"配置型"策略；真正的扫描逻辑由 @velaros-ai/arch-guard 的内置规则承担。
 * 项目专属逻辑（IPC 绑定、Renderer Registries 等）以单独 check 形式存在于 ./checks/。
 */

const VelarosForbiddenImports: Readonly<Record<string, string>> = {
  '@radix-ui/react-popover':
    'Use `@velaros-ai/ui` Popover primitives. Radix Popover is intentionally banned.',
}

const VelarosNoTailwindMarker = '@velaros-no-tailwind'

const VelarosBarrelImports: Readonly<Record<string, string>> = {
  '@/i18n/core/I18nContext': '@/i18n',
  '@/i18n/core/I18nProvider': '@/i18n/provider',
  '@/i18n/core/i18n.shared': '@/i18n',
  '@/i18n/messages': '@/i18n',
}

/** App-only `@shared/*` import paths that must not be replaced with `@velaros-ai/core/*`. */
const VelarosAppSharedImportAllowlist: ReadonlySet<string> = new Set([
  '@shared/constants/appResourcePlugins',
  '@shared/constants/brandIcon',
  '@shared/constants/config',
  '@shared/constants/storage',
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
          ? '@velaros-ai/agent/protocol'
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
  'capabilities/DesktopPromptFeatures.ts',
  'capabilities/DesktopResidentTools.ts',
  // 空间「此刻能不能干活」的运行期门判定：判据是 Desktop 空间 descriptor 的 runtimeGate
  // 声明 + 宿主产品服务（mod 装载报告 / 系统设置开关），全是 app 私有语义，core 无对应物。
  'capabilities/DesktopSpaceRuntimeGates.ts',
  'capabilities/DesktopToolCategoryOverrides.ts',
  'capabilities/DesktopToolSpacePolicy.ts',
  // 「这个工作区归哪个外部 agent 执行」的解析规则：主进程路由与 renderer 显示必须逐字一致，
  // 所以住 shared。语义是 Desktop 私有的（folder/成员/执行体绑定三者的关系），core 无对应物。
  'chat/folderExecutionBinding.ts',
  // 产品会话搜索的词项、高亮与摘要规则；复用 Core 的 Unicode 边界。
  'chat/searchText.ts',
  // Desktop 的会话快照与打字投影共同使用的保存游标，含半条文本偏移；不是 Platform 通用流协议。
  'conversation/ChatStreamRecoveryCheckpoint.ts',
  'conversation/DesktopChatPersistenceAdapter.ts',
  'conversation/ProductConversation.ts',
  // Desktop 将 ScriptAct 预览投影到已有聊天流的私有 notice，不属于 Platform 执行契约。
  'conversation/ConversationText.ts',
  // Desktop 可靠流的执行卡片 notice 信封；摘要数据直接引用 Platform，shared 只存产品协议。
  'conversation/ConversationExecution.ts',
  // 主进程与调试面共用的封存请求 notice，正文投影来自 Platform。
  'conversation/ConversationRequest.ts',
  'constants/appResourcePlugins.ts',
  'constants/brandIcon.ts',
  'constants/config.ts',
  'constants/storage.ts',
  'constants/team.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  // 官网市场与正式域名是 Desktop 主进程和 renderer 共用的产品路由，不属于 Platform core。
  'VelarOSOfficialWebsite.ts',
  // 正式版可选官方 Mod 闭集同时约束主进程装配与渲染层展示，属于 Desktop 发布策略。
  'mods/DesktopModReleaseProfile.ts',
  'constants/windows.ts',
  // 主进程错误的「用户可见文案」通道：约定 `AppError.context.userMessage` 承载 i18n key，
  // 主进程挂 key、渲染层翻译，两侧必须共用同一个约定与读取口，所以住 shared。
  // 语义是 Desktop 私有的（key 指向 app 自己的 i18n 目录），core 无对应物。
  'errors/UserFacingError.ts',
  'extensions.ts',
  'model/DesktopModelCatalog.ts',
  'types/globals.d.ts',
  'src/types/velaros-globals.d.ts',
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
  'main-storage': ['src/main/kernel/storage/**'],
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
  {
    prefix: '@business-styles',
    target: 'src/renderer/src/styles/components/business',
  },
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
    scopes: ['src/main/agent/', 'src/main/legacy/execution/'],
    stalePatterns: [
      /AgentRunner\s*(?:是|作为).{0,24}(?:LLM\s*\+\s*tool\s*loop|Agent\s*Loop|while\s*主循环).{0,24}执行引擎/,
      /真正运行\s*LLM\s*\+\s*tool\s*loop\s*的执行引擎/,
      /从这里开始真正的\s*LLM\s*\+\s*tool\s*loop/,
      /AgentRunner\s+—\s+Agent\s+Loop\s*执行引擎/,
      /AgentRunner.{0,24}ToolExecutor.{0,24}工具并发编排/,
    ],
    guidance:
      'AgentRunner 只做 main 宿主装配入口；通用 loop、tool executor、history 写回在 @velaros-ai/agent。',
  },
] as const

/**
 * code-style 规则集在本仓的扫描面坐标。
 *
 * 规则本体住在公开包 `@velaros-ai/arch-guard/checks/code-style`（判据与仓库无关），
 * 「扫哪些目录、豁免哪些文件」这类仓库坐标一律在这里声明，经 plugin defaults 注入。
 */
const VelarosCodeStyleScanRoots: readonly string[] = ['src', 'packages']

/** monorepo 中"被视为运行时业务代码"的根，code-style 主要约束这部分。 */
const VelarosCodeStyleRuntimeRoots: readonly string[] = [
  'src/main/',
  'src/preload/',
  'src/renderer/src/',
  'src/shared/',
  'packages/agent-runtime/src/',
  'packages/browser-runtime/src/',
  'packages/browser-tools/src/',
  'packages/cli/src/',
  'packages/core/src/',
  'packages/model-runtime/src/',
  'packages/office/src/',
  'packages/system/src/',
  'packages/ui/src/',
  'packages/project/src/',
]

/** 前端渲染层根。某些约束（如显式强转风格）只在 frontend 生效。 */
const VelarosCodeStyleFrontendRoots: readonly string[] = [
  'src/renderer/src/',
  'packages/ui/src/',
]

/** 凡是 arch-guard 自身等工具包，统一豁免 VelarOS 项目风格规则。 */
const VelarosCodeStylePortablePrefixes: readonly string[] = ['packages/arch-guard-velaros/']

/**
 * 语义扩展实现本体等不参与扫描的文件（正则源串）。
 *
 * - **extensions**：装配入口，内部允许被业务禁止的底层写法。
 * - **logger**：`logRuntime` 在 extensions 完成 `globalThis` 注入前即被求值，实现层显式 import typeGuards。
 * - **typeGuards / optionalWhen / mapDefined**：守卫与缺席值 helper 本体，语义上不能套用自身 autofix。
 */
const VelarosCodeStyleSkipPatterns: readonly string[] = [
  '^packages/core/src/extensions\\.ts$',
  '^packages/core/src/utils/optionalWhen\\.ts$',
  '^packages/core/src/utils/mapDefined\\.ts$',
  '^src/shared/extensions\\.ts$',
  '^packages/core/src/logger/',
  '^packages/core/src/typeGuards\\.ts$',
]

/**
 * 单属性条件对象展开门的扫描面：全部产品源码根。
 *
 * 通用 runtime 根停在模块化改造前的布局（main / preload / renderer / shared），mods、plugins、
 * agent-engines 等后来的产品源码不进通用 code-style 族；这条门单独放宽到全部产品根——
 * 同一种写法在一处被禁、在另一处放行，等于没禁。
 */
const VelarosSinglePropertyConditionalSpreadRoots: readonly string[] = [
  ...VelarosCodeStyleRuntimeRoots,
  'src/agent-engines/',
  'src/composition/',
  'src/mods/',
  'src/plugins/',
  'packages/ipc/src/',
]

/** 单条规则的文件级豁免与扫描面（键为公开包的 check id）。 */
const VelarosCodeStylePerCheckOptions: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'code-style/forbid-console': {
    allowFiles: ['src/renderer/src/utils/debug/runtimeInspectionBuffer.ts'],
  },
  'code-style/forbid-raw-timers': {
    allowFiles: ['packages/core/src/utils/TimerScope.ts'],
  },
  'code-style/require-chinese-comments': {
    // 已显式产出的英文 i18n 字典不参与团队语言约束（公开 API JSDoc 由规则自身分档豁免）。
    skipPatterns: [...VelarosCodeStyleSkipPatterns, '/i18n/messages/en-US\\.ts$'],
  },
  'code-style/forbid-single-property-conditional-spread': {
    runtimeRoots: VelarosSinglePropertyConditionalSpreadRoots,
  },
}

export {
  VelarosAliases,
  VelarosAppSharedImplementationAllowlist,
  VelarosAppSharedImportAllowlist,
  VelarosBarrelImports,
  VelarosCanonicalCoreDirectImports,
  VelarosCodeStyleFrontendRoots,
  VelarosCodeStylePerCheckOptions,
  VelarosCodeStylePortablePrefixes,
  VelarosCodeStyleRuntimeRoots,
  VelarosCodeStyleScanRoots,
  VelarosCodeStyleSkipPatterns,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
  VelarosResponsibilityCommentDriftRules,
}
