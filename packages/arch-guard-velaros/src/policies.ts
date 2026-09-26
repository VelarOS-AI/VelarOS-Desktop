/**
 * VelarOS 项目策略表。
 *
 * 这里只放数据：经 plugin defaults 注入各条检查，或由 `./project` 下的项目检查直接导入。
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

const VelarosAppSharedImplementationAllowlist: ReadonlySet<string> = new Set([
  // 浏览器 webview 分区登记与视口设备语义：主进程装权限基线、渲染层挂 webview 共用同一份。
  'browser/browserViewport.ts',
  'browser/browserWebviewPartition.ts',
  'capabilities/DesktopCapabilityScopeDescriptors.ts',
  'capabilities/DesktopCapabilityScopes.ts',
  // 产品会话搜索的词项、高亮与摘要规则；复用 Core 的 Unicode 边界。
  'chat/searchText.ts',
  // Desktop 的会话快照与打字投影共同使用的保存游标，含半条文本偏移；不是 Platform 通用流协议。
  'conversation/ChatStreamRecoveryCheckpoint.ts',
  'conversation/DesktopChatPersistenceAdapter.ts',
  'conversation/ProductConversation.ts',
  // Desktop 将 ScriptAct 预览投影到已有聊天流的私有 notice，不属于 Platform 执行契约。
  'conversation/ConversationText.ts',
  // Desktop 可靠流的脚本执行卡 notice 信封；调用摘要直接引用 Platform，shared 只存产品协议。
  'conversation/ConversationScript.ts',
  // 子任务卡的 notice 信封；子任务摘要来自 Platform 的回合追踪，shared 只存产品协议。
  'conversation/ConversationAgent.ts',
  // 小部件的 notice 信封；小部件由 Platform velaros:widget 交给宿主，shared 只存产品协议。
  'conversation/ConversationWidget.ts',
  // 交互卡的 notice 信封；请求来自 Platform 的交互事件，shared 只存产品协议。
  'conversation/ConversationInteraction.ts',
  // 脚本卡运行中输出的 notice 信封；输出来自 Platform shell 的运行中回调，shared 只存产品协议。
  'conversation/ConversationCommandOutput.ts',
  // 本轮改动卡的 notice 信封与校验；改动由主进程拿工作区检查点比出，随运行消息落盘，渲染层读回时再校验。
  'conversation/ConversationRunChanges.ts',
  // 旧会话读入时换掉退役块（HTML 制品、旧动作卡、没有来源的产品卡）；主进程与渲染层共用同一套换法。
  'conversation/RetiredConversationBlocks.ts',
  // 主进程与调试面共用的封存请求 notice，正文投影来自 Platform。
  'conversation/ConversationRequest.ts',
  // 模型思考摘要按回合投影到已有聊天流的私有 notice，思考本身来自 Platform 的 reasoning 事件。
  'conversation/ConversationThinking.ts',
  'constants/config.ts',
  'constants/storage.ts',
  'constants/toolRendering.ts',
  // 官网市场与正式域名是 Desktop 主进程和 renderer 共用的产品路由，不属于 Platform core。
  'VelarOSOfficialWebsite.ts',
  'constants/windows.ts',
  // 主进程错误的「用户可见文案」通道：约定 `AppError.context.userMessage` 承载 i18n key，
  // 主进程挂 key、渲染层翻译，两侧必须共用同一个约定与读取口，所以住 shared。
  // 语义是 Desktop 私有的（key 指向 app 自己的 i18n 目录），core 无对应物。
  'errors/UserFacingError.ts',
  'model/DesktopModelCatalog.ts',
  'types/globals.d.ts',
] as const)

const VelarosPackageReadmeRequiredSections: readonly string[] = [
  '## Responsibility',
  '## Public Imports',
  '## Boundary',
]

/**
 * 进程分层（`imports/layer-boundaries` 读取）：shared、renderer、preload、main 之间只准单向依赖。
 * 主进程内部各层的依赖方向归 scripts/checks/mainRuntimeBoundary.mjs，这里不再细分。
 */
const VelarosLayers: Readonly<Record<string, readonly string[]>> = {
  shared: ['src/shared/**'],
  renderer: ['src/renderer/src/**'],
  preload: ['src/preload/**'],
  main: ['src/main/**'],
}

const VelarosLayerRules: Readonly<Record<string, { cannotImport: readonly string[] }>> = {
  shared: { cannotImport: ['renderer', 'preload', 'main'] },
  renderer: { cannotImport: ['preload', 'main'] },
  preload: { cannotImport: ['renderer', 'main'] },
  main: { cannotImport: ['renderer', 'preload'] },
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
 * code-style 规则集在本仓的扫描面坐标。
 *
 * 规则本体住在公开包 `@velaros-ai/arch-guard/checks/code-style`（判据与仓库无关），
 * 「扫哪些目录、豁免哪些文件」这类仓库坐标一律在这里声明，经 plugin defaults 注入。
 */
const VelarosCodeStyleScanRoots: readonly string[] = ['src', 'packages']

/** 被视为运行时业务代码的根，code-style 主要约束这部分。 */
const VelarosCodeStyleRuntimeRoots: readonly string[] = [
  'src/main/',
  'src/preload/',
  'src/renderer/src/',
  'src/shared/',
]

/** 前端渲染层根。某些约束（如显式强转风格）只在 frontend 生效。 */
const VelarosCodeStyleFrontendRoots: readonly string[] = ['src/renderer/src/']

/** 凡是 arch-guard 自身等工具包，统一豁免 VelarOS 项目风格规则。 */
const VelarosCodeStylePortablePrefixes: readonly string[] = ['packages/arch-guard-velaros/']

/** 单属性条件对象展开门的扫描面：全部产品源码根（runtime 根之外再加 IPC 契约包）。 */
const VelarosSinglePropertyConditionalSpreadRoots: readonly string[] = [
  ...VelarosCodeStyleRuntimeRoots,
  'packages/ipc/src/',
]

/** 单条规则的文件级豁免与扫描面（键为公开包的 check id）。 */
const VelarosCodeStylePerCheckOptions: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'code-style/forbid-console': {
    allowFiles: ['src/renderer/src/utils/debug/runtimeInspectionBuffer.ts'],
  },
  'code-style/require-chinese-comments': {
    // 已显式产出的英文 i18n 字典不参与团队语言约束（公开 API JSDoc 由规则自身分档豁免）。
    skipPatterns: ['/i18n/messages/en-US\\.ts$'],
  },
  'code-style/forbid-single-property-conditional-spread': {
    runtimeRoots: VelarosSinglePropertyConditionalSpreadRoots,
  },
}

export {
  VelarosAliases,
  VelarosAppSharedImplementationAllowlist,
  VelarosBarrelImports,
  VelarosCodeStyleFrontendRoots,
  VelarosCodeStylePerCheckOptions,
  VelarosCodeStylePortablePrefixes,
  VelarosCodeStyleRuntimeRoots,
  VelarosCodeStyleScanRoots,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
}
