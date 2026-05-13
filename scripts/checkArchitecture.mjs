// 检查源码分层导入边界、IPC 注册边界、renderer 样式（重复文件名 / token / workbench 域）、docs harness；不强制 utils/styles/feature 等目录树形状。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

function findProjectRoot(startDir) {
  let currentDir = startDir

  while (true) {
    if (existsSync(resolve(currentDir, 'package.json')) && existsSync(resolve(currentDir, 'src'))) {
      return currentDir
    }

    const parentDir = dirname(currentDir)
    if (parentDir === currentDir) {
      throw new Error(`Unable to locate project root from ${startDir}`)
    }

    currentDir = parentDir
  }
}

const ROOT_DIR = findProjectRoot(SCRIPT_DIR)
const SRC_DIR = resolve(ROOT_DIR, 'src')
const DOCS_DIR = resolve(ROOT_DIR, 'docs')
const MAIN_IPC_DIR = resolve(SRC_DIR, 'main/ipc')
const MAIN_SERVICES_DIR = resolve(SRC_DIR, 'main/services')
const RENDERER_ALIAS_DIR = resolve(ROOT_DIR, 'src/renderer/src')
const RENDERER_BUSINESS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/business')
const RENDERER_SETTINGS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/settings')
const RENDERER_SETTINGS_HOOKS_DIR = resolve(RENDERER_ALIAS_DIR, 'hooks/settings')
const RENDERER_CHAT_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/chat')
const RENDERER_BUSINESS_COMPONENTS_INDEX_FILE = resolve(
  RENDERER_BUSINESS_COMPONENTS_DIR,
  'index.ts'
)
const RENDERER_BUSINESS_COMPONENT_CATALOG_FILE = resolve(
  RENDERER_BUSINESS_COMPONENTS_DIR,
  'businessComponentCatalog.ts'
)
const RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS = [
  resolve(RENDERER_ALIAS_DIR, 'components/chat'),
  resolve(RENDERER_ALIAS_DIR, 'components/debug'),
  resolve(RENDERER_ALIAS_DIR, 'components/settings'),
  resolve(RENDERER_ALIAS_DIR, 'components/shell'),
]
const RENDERER_COMPONENT_LIBRARY_DIR = resolve(RENDERER_ALIAS_DIR, 'features/componentLibrary')
const RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE = resolve(
  RENDERER_COMPONENT_LIBRARY_DIR,
  'examples/BusinessExamples.tsx'
)
const RENDERER_ROOT_RUNTIME_FILE = resolve(RENDERER_ALIAS_DIR, 'RootRuntime.tsx')
const RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'runtime/componentLibraryPreviewRuntime.tsx'
)
const RENDERER_SYSTEM_CONFIG_STATE_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/app/provider/useSystemConfigState.ts'
)
const RENDERER_WORKBENCH_FEATURE_DIR = resolve(RENDERER_ALIAS_DIR, 'features/workbench')
const RENDERER_CHAT_PAGE_FILE = resolve(RENDERER_ALIAS_DIR, 'pages/ChatPage.tsx')
const RENDERER_CHAT_INPUT_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/composer/ChatInput.tsx'
)
const RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/actions/MessageBubbleActions.tsx'
)
const RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/tools/SystemToolInstallSuggestionCard.tsx'
)
const RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/files/MessageFileChangeSummary.tsx'
)
const RENDERER_CHAT_STREAMING_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatStreaming.ts'
)
const RENDERER_CHAT_EXECUTION_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatExecutionActions/index.ts'
)
const RENDERER_CHAT_RUNTIME_ROOT_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChat/index.tsx'
)
const RENDERER_CHAT_RUNTIME_README_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/readme.md'
)
const RENDERER_CHAT_PERSISTENCE_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatPersistence.ts'
)
const RENDERER_CHAT_SESSION_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatSessionActions.ts'
)
const SHARED_ALIAS_DIR = resolve(ROOT_DIR, 'src/shared')
const RENDERER_STYLES_DIR = resolve(ROOT_DIR, 'src/renderer/src/styles')
const RENDERER_INDEX_CSS_FILE = resolve(RENDERER_ALIAS_DIR, 'index.css')
const UI_FOUNDATION_DESIGN_TOKENS_FILE = resolve(
  ROOT_DIR,
  'packages/ui-foundation/src/styles/design-tokens.css'
)
const RENDERER_WORKBENCH_STYLE_FILE = resolve(
  RENDERER_STYLES_DIR,
  'features/workbench/WorkbenchPage.module.css'
)
const PACKAGE_JSON_PATH = resolve(ROOT_DIR, 'package.json')
const MAIN_PROCESS_BOOTSTRAP_FILE = resolve(SRC_DIR, 'main/bootstrap/Bootstrap.ts')

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const STYLE_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less'])
const MARKDOWN_EXTENSIONS = new Set(['.md'])
const NO_TAILWIND_MARKER = '@velaros-no-tailwind'
const ALLOWED_NON_IPC_HANDLER_FILES = new Set([MAIN_PROCESS_BOOTSTRAP_FILE])
const FORBIDDEN_EXTERNAL_IMPORTS = new Map([
  [
    '@radix-ui/react-popover',
    'Use `@velaros/ui-foundation` Popover primitives. Radix Popover is intentionally banned.',
  ],
])

if (!existsSync(RENDERER_CHAT_RUNTIME_README_FILE)) {
  console.error('Renderer chat runtime README not found. Expected hooks/chat/runtime/readme.md.')
  process.exit(1)
}

function collectUiTokenNamesFromCssFile(filePath) {
  if (!existsSync(filePath)) {
    return []
  }

  return [...readFileSync(filePath, 'utf-8').matchAll(/(--ui-[\w-]+)\s*:/g)].map((match) => match[1])
}

function collectFiles(dir, allowedExtensions) {
  const entries = readdirSync(dir)
  const files = []

  for (const entry of entries) {
    const fullPath = resolve(dir, entry)
    const stats = statSync(fullPath)

    if (stats.isDirectory()) {
      files.push(...collectFiles(fullPath, allowedExtensions))
      continue
    }

    if (allowedExtensions.has(extname(fullPath))) {
      files.push(fullPath)
    }
  }

  return files
}

function normalizeStyleFileName(filePath) {
  return basename(filePath).replace(/\.(module\.)?(css|scss|sass|less)$/, '')
}

function normalizePathSeparators(filePath) {
  return filePath.split(sep).join('/')
}

function kebabToPascalCase(value) {
  return value
    .split('-')
    .filter(Boolean)
    .map((segment) => `${segment[0]?.toUpperCase() ?? ''}${segment.slice(1)}`)
    .join('')
}

function isInsideDirectory(filePath, directoryPath) {
  const normalizedFile = normalizePathSeparators(filePath)
  const normalizedDirectory = normalizePathSeparators(directoryPath)
  return (
    normalizedFile === normalizedDirectory || normalizedFile.startsWith(`${normalizedDirectory}/`)
  )
}

function isLocalAbsoluteMarkdownLink(targetPath) {
  return isAbsolute(targetPath) || /^[a-zA-Z]:[\\/]/.test(targetPath)
}

function detectLayer(filePath) {
  const normalizedPath = normalizePathSeparators(filePath)
  if (normalizedPath.includes('/src/shared/')) return 'shared'
  if (normalizedPath.includes('/src/renderer/src/')) return 'renderer'
  if (normalizedPath.includes('/src/preload/')) return 'preload'
  if (normalizedPath.includes('/src/main/domain/')) return 'main-domain'
  if (normalizedPath.includes('/src/main/services/')) return 'main-services'
  if (normalizedPath.includes('/src/main/tools/')) return 'main-tools'
  if (normalizedPath.includes('/src/main/storage/')) return 'main-storage'
  if (normalizedPath.includes('/src/main/agent/')) return 'main-agent'
  if (normalizedPath.includes('/src/main/interface/')) return 'main-interface'
  if (normalizedPath.includes('/src/main/infrastructure/')) return 'main-infrastructure'
  if (normalizedPath.includes('/src/main/')) return 'main-other'
  return 'unknown'
}

function resolveImport(fromFile, specifier) {
  if (specifier.startsWith('@shared/')) {
    return resolve(SHARED_ALIAS_DIR, specifier.slice('@shared/'.length))
  }

  if (specifier === '@shared') {
    return SHARED_ALIAS_DIR
  }

  if (specifier.startsWith('@/')) {
    return resolve(RENDERER_ALIAS_DIR, specifier.slice(2))
  }

  if (specifier.startsWith('@hooks/')) {
    return resolve(RENDERER_ALIAS_DIR, 'hooks', specifier.slice('@hooks/'.length))
  }

  if (specifier.startsWith('@utils/')) {
    return resolve(RENDERER_ALIAS_DIR, 'utils', specifier.slice('@utils/'.length))
  }

  if (specifier.startsWith('@components/')) {
    return resolve(RENDERER_ALIAS_DIR, 'components', specifier.slice('@components/'.length))
  }

  if (specifier.startsWith('@features/')) {
    return resolve(RENDERER_ALIAS_DIR, 'features', specifier.slice('@features/'.length))
  }

  if (specifier.startsWith('@pages/')) {
    return resolve(RENDERER_ALIAS_DIR, 'pages', specifier.slice('@pages/'.length))
  }

  if (specifier.startsWith('@styles/')) {
    return resolve(RENDERER_ALIAS_DIR, 'styles', specifier.slice('@styles/'.length))
  }

  if (specifier.startsWith('.')) {
    return resolve(dirname(fromFile), specifier)
  }

  return null
}

function isForbiddenImport(sourceLayer, targetLayer) {
  const rules = {
    shared: new Set([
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
    ]),
    renderer: new Set([
      'preload',
      'main-domain',
      'main-services',
      'main-tools',
      'main-storage',
      'main-agent',
      'main-interface',
      'main-infrastructure',
      'main-other',
    ]),
    preload: new Set([
      'renderer',
      'main-domain',
      'main-services',
      'main-tools',
      'main-storage',
      'main-agent',
      'main-interface',
      'main-infrastructure',
      'main-other',
    ]),
    'main-domain': new Set(['renderer', 'preload', 'main-services', 'main-tools']),
    'main-tools': new Set(['renderer', 'preload', 'main-storage']),
    'main-storage': new Set(['renderer', 'preload', 'main-services', 'main-tools']),
  }

  return rules[sourceLayer]?.has(targetLayer) ?? false
}

function extractImports(source) {
  const patterns = [/from\s+['"]([^'"]+)['"]/g, /import\s+['"]([^'"]+)['"]/g]

  const imports = []
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      imports.push(match[1])
    }
  }

  return [...new Set(imports)]
}

function extractBusinessCatalogEntries(source) {
  return [
    ...source.matchAll(
      /{\s*id:\s*'([^']+)'.*?status:\s*'([^']+)'.*?source:\s*'([^']+)'.*?publicImport:\s*'([^']+)'/gs
    ),
  ].map((match) => ({
    id: match[1],
    status: match[2],
    source: match[3],
    publicImport: match[4],
  }))
}

function isAllowedWorkbenchTokenFile(file) {
  return (
    file === RENDERER_WORKBENCH_STYLE_FILE ||
    isInsideDirectory(file, RENDERER_WORKBENCH_FEATURE_DIR) ||
    isInsideDirectory(file, RENDERER_COMPONENT_LIBRARY_DIR)
  )
}

const files = collectFiles(SRC_DIR, SOURCE_EXTENSIONS)
const violations = []
const forbiddenExternalImportViolations = []
const ipcBoundaryViolations = []
const serviceRegisterHandlerViolations = []
const rendererBusinessComponentViolations = []
const rendererSettingsComponentViolations = []
const rendererComponentLibraryViolations = []
const rendererChatPageViolations = []
const rendererChatComponentViolations = []
const rendererChatComposerViolations = []
const rendererChatConversationViolations = []
const rendererChatRuntimeViolations = []

for (const file of files) {
  const sourceLayer = detectLayer(file)
  const source = readFileSync(file, 'utf-8')
  const imports = extractImports(source)
  const isRendererBusinessComponent = isInsideDirectory(file, RENDERER_BUSINESS_COMPONENTS_DIR)
  const isRendererSettingsComponent = isInsideDirectory(file, RENDERER_SETTINGS_COMPONENTS_DIR)
  const isRendererSettingsHook = isInsideDirectory(file, RENDERER_SETTINGS_HOOKS_DIR)
  const isRendererChatComponent = isInsideDirectory(file, RENDERER_CHAT_COMPONENTS_DIR)
  const isRendererComponentLibraryFile = isInsideDirectory(file, RENDERER_COMPONENT_LIBRARY_DIR)
  const isSpecificChatSideEffectComponent =
    file === RENDERER_CHAT_INPUT_FILE ||
    file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE ||
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE ||
    file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE

  if (isRendererComponentLibraryFile && /\bwindow\.api\b/.test(source)) {
    rendererComponentLibraryViolations.push(
      `${file}: component-library fixtures must not call window.api directly. Use static fixtures.`
    )
  }

  if (isRendererComponentLibraryFile && /\bwindow\.open\s*\(/.test(source)) {
    rendererComponentLibraryViolations.push(
      `${file}: component-library fixtures must not open external windows. Keep examples in-process.`
    )
  }

  if (file === RENDERER_CHAT_INPUT_FILE && /\bwindow\.api\b/.test(source)) {
    rendererChatComposerViolations.push(
      `${file}: ChatInput must stay render-focused. Move composer side effects to hooks/chat.`
    )
  }

  if (
    isRendererChatComponent &&
    !isSpecificChatSideEffectComponent &&
    /\bwindow\.api\b/.test(source)
  ) {
    rendererChatComponentViolations.push(
      `${file}: components/chat must not call window.api directly. Move chat side effects to hooks/chat or features/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE && /\bwindow\.api\b/.test(source)) {
    rendererChatConversationViolations.push(
      `${file}: MessageBubbleActions must stay render-only. Move chat message action side effects to hooks/chat.`
    )
  }

  if (
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE &&
    /\bwindow\.api\b/.test(source)
  ) {
    rendererChatConversationViolations.push(
      `${file}: SystemToolInstallSuggestionCard must stay render-only. Move install side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE && /\bwindow\.api\b/.test(source)) {
    rendererChatConversationViolations.push(
      `${file}: MessageFileChangeSummary must stay render-only. Move file change side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bgetChatStreamSnapshots\b/.test(source)) {
    rendererChatRuntimeViolations.push(
      `${file}: stream snapshot recovery must stay in useChatStreamSnapshotRecovery.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bwindow\.api\.abortChat\b/.test(source)) {
    rendererChatRuntimeViolations.push(
      `${file}: stream abort IPC must stay in chatStreamingIpcEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_STREAMING_FILE &&
    /\b(?:applyDebugPayloadToSession|applyReasoningDeltaToSession|applyStreamErrorToSession|applyToolCallToSession|applyToolResultToSession|readEnabledPromptFeatures|shouldSyncRuntimeModelToSession)\b/.test(
      source
    )
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: stream event reducer bridge must stay in chatStreamingEventEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.(?:rollbackFileChange|deleteMemoriesAfterCheckpoint)\b/.test(source)
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: rewind file-change and memory cleanup side effects must stay in chatExecutionRewindEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.(?:provideExecutionInput|sendChat|resolveExecutionConfirmation)\b/.test(source)
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: execution IPC calls must stay in chatExecutionIpcEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_RUNTIME_ROOT_FILE &&
    /\bwindow\.api\.(?:loadChatSessionWorkspacePayloads|rescanProjectDiscovery)\b/.test(source)
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: workspace IPC calls must stay in chatWorkspaceIpcEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_PERSISTENCE_FILE &&
    /\bwindow\.api\.persistChatSessionWorkspacePayloads\b/.test(source)
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: persistence IPC calls must stay in chatPersistenceIpcEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_SESSION_ACTIONS_FILE &&
    /\bwindow\.api\.deleteSession\b/.test(source)
  ) {
    rendererChatRuntimeViolations.push(
      `${file}: session delete IPC calls must stay in chatSessionIpcEffects.`
    )
  }

  if (isRendererBusinessComponent && /\bwindow\.api\b/.test(source)) {
    rendererBusinessComponentViolations.push(
      `${file}: components/business must not call window.api directly. Use a hook or feature adapter.`
    )
  }

  if (isRendererSettingsComponent && /\bwindow\.api\b/.test(source)) {
    rendererSettingsComponentViolations.push(
      `${file}: components/settings must not call window.api directly. Move side effects to hooks/settings.`
    )
  }

  if (
    isRendererSettingsComponent &&
    /import\s+{[^}]*\b(useState|useEffect|useMemo|useCallback)\b[^}]*}\s+from\s+['"]react['"]/.test(
      source
    )
  ) {
    rendererSettingsComponentViolations.push(
      `${file}: components/settings must stay render-only. Move state/effects/memoized view models to hooks/settings.`
    )
  }

  if (
    /(?:\bipcMain|\belectron\.ipcMain)\.handle\s*\(/.test(source) &&
    !isInsideDirectory(file, MAIN_IPC_DIR) &&
    !ALLOWED_NON_IPC_HANDLER_FILES.has(file)
  ) {
    ipcBoundaryViolations.push(`${file}: ipcMain.handle must live in src/main/ipc/*IpcAdapter.ts.`)
  }

  if (
    isInsideDirectory(file, MAIN_SERVICES_DIR) &&
    /\bregisterHandlers\s*\(\)\s*:\s*void\s*\{/.test(source)
  ) {
    serviceRegisterHandlerViolations.push(
      `${file}: Service.registerHandlers is forbidden; add IPC handlers through src/main/ipc/*IpcAdapter.ts.`
    )
  }

  for (const specifier of imports) {
    if (file === RENDERER_CHAT_PAGE_FILE) {
      if (
        specifier === 'react-dom' ||
        specifier === '@/components/chat' ||
        specifier === '@components/chat' ||
        specifier.startsWith('@/components/chat/') ||
        specifier.startsWith('@components/chat/') ||
        (specifier.startsWith('@/styles/') && specifier.endsWith('/ChatWindow.module.css')) ||
        (specifier.startsWith('@styles/') && specifier.endsWith('/ChatWindow.module.css'))
      ) {
        rendererChatPageViolations.push(
          `${file} -> ${specifier}: ChatPage must keep chat rendering behind features/chat surfaces.`
        )
      }
    }

    for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
      if (specifier === forbiddenImport || specifier.startsWith(`${forbiddenImport}/`)) {
        forbiddenExternalImportViolations.push(`${file} -> ${specifier}: ${reason}`)
      }
    }

    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

    if (
      isRendererSettingsComponent &&
      (specifier === '@/hooks/app/AppConfigProvider' ||
        specifier.startsWith('@/hooks/app/AppConfigProvider') ||
        specifier === '@hooks/app/AppConfigProvider' ||
        specifier.startsWith('@hooks/app/AppConfigProvider') ||
        specifier === '@/hooks/chat' ||
        specifier.startsWith('@/hooks/chat/') ||
        specifier === '@hooks/chat' ||
        specifier.startsWith('@hooks/chat/'))
    ) {
      rendererSettingsComponentViolations.push(
        `${file} -> ${specifier}: components/settings must read app/chat state through hooks/settings facades.`
      )
    }

    if (
      isRendererSettingsHook &&
      isInsideDirectory(resolved, RENDERER_SETTINGS_COMPONENTS_DIR)
    ) {
      rendererSettingsComponentViolations.push(
        `${file} -> ${specifier}: hooks/settings must not import components/settings. Share view models through business domains or hook-local helpers.`
      )
    }

    if (
      isRendererBusinessComponent &&
      (isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'features')) ||
        isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'pages')))
    ) {
      rendererBusinessComponentViolations.push(
        `${file} -> ${specifier}: components/business must not import renderer features or pages.`
      )
    }

    if (
      isRendererBusinessComponent &&
      RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS.some((directoryPath) =>
        isInsideDirectory(resolved, directoryPath)
      )
    ) {
      rendererBusinessComponentViolations.push(
        `${file} -> ${specifier}: components/business must not import chat/debug/settings/shell components.`
      )
    }

    const targetLayer = detectLayer(resolved)
    if (targetLayer === 'unknown') continue

    if (isForbiddenImport(sourceLayer, targetLayer)) {
      violations.push(`${file} -> ${specifier} (${sourceLayer} -> ${targetLayer})`)
    }
  }
}

if (forbiddenExternalImportViolations.length) {
  console.error('Forbidden external imports found:\n')
  for (const violation of forbiddenExternalImportViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (violations.length) {
  console.error('Architecture boundary violations found:\n')
  for (const violation of violations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (ipcBoundaryViolations.length) {
  console.error('IPC handler boundary violations found:\n')
  for (const violation of ipcBoundaryViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (serviceRegisterHandlerViolations.length) {
  console.error('Forbidden Service registerHandlers found:\n')
  for (const violation of serviceRegisterHandlerViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererBusinessComponentViolations.length) {
  console.error('Renderer business component violations found:\n')
  for (const violation of rendererBusinessComponentViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererSettingsComponentViolations.length) {
  console.error('Renderer settings component violations found:\n')
  for (const violation of rendererSettingsComponentViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererComponentLibraryViolations.length) {
  console.error('Renderer component library violations found:\n')
  for (const violation of rendererComponentLibraryViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const rendererRootRuntimeSource = readFileSync(RENDERER_ROOT_RUNTIME_FILE, 'utf-8')
const rendererComponentLibraryPreviewRuntimeSource = existsSync(
  RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE
)
  ? readFileSync(RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE, 'utf-8')
  : ''
const rendererComponentLibraryPreviewGateSource = [
  rendererRootRuntimeSource,
  rendererComponentLibraryPreviewRuntimeSource,
].join('\n')
const rendererSystemConfigStateSource = readFileSync(RENDERER_SYSTEM_CONFIG_STATE_FILE, 'utf-8')
const rendererComponentLibraryPreviewViolations = []

if (
  !rendererComponentLibraryPreviewGateSource.includes('isComponentLibraryPreviewRuntime') ||
  !rendererComponentLibraryPreviewGateSource.includes('window.location.hash.startsWith') ||
  !rendererComponentLibraryPreviewGateSource.includes('window.location.pathname') ||
  !rendererComponentLibraryPreviewGateSource.includes('<ComponentLibraryPage />') ||
  !rendererComponentLibraryPreviewGateSource.includes('<GlobalMessageProvider>')
) {
  rendererComponentLibraryPreviewViolations.push(
    'RootRuntime must keep a dev-only, no-preload component-library browser preview runtime.'
  )
}

if (
  !rendererSystemConfigStateSource.includes('getSystemConfigApi') ||
  /\bwindow\.api\.(?:getSystemConfig|setSystemConfig)\s*\(/.test(rendererSystemConfigStateSource)
) {
  rendererComponentLibraryPreviewViolations.push(
    'useSystemConfigState must guard system config IPC so no-preload component-library preview can render.'
  )
}

if (rendererComponentLibraryPreviewViolations.length) {
  console.error('Renderer component library preview violations found:\n')
  for (const violation of rendererComponentLibraryPreviewViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererChatPageViolations.length) {
  console.error('Renderer ChatPage surface violations found:\n')
  for (const violation of rendererChatPageViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererChatComponentViolations.length) {
  console.error('Renderer chat component violations found:\n')
  for (const violation of rendererChatComponentViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererChatComposerViolations.length) {
  console.error('Renderer chat composer violations found:\n')
  for (const violation of rendererChatComposerViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererChatConversationViolations.length) {
  console.error('Renderer chat conversation violations found:\n')
  for (const violation of rendererChatConversationViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (rendererChatRuntimeViolations.length) {
  console.error('Renderer chat runtime violations found:\n')
  for (const violation of rendererChatRuntimeViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const businessCatalogSource = readFileSync(RENDERER_BUSINESS_COMPONENT_CATALOG_FILE, 'utf-8')
const businessCatalogEntries = extractBusinessCatalogEntries(businessCatalogSource)
const businessExamplesSource = readFileSync(
  RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE,
  'utf-8'
)
const businessRootIndexSource = readFileSync(RENDERER_BUSINESS_COMPONENTS_INDEX_FILE, 'utf-8')
const businessCatalogViolations = []

for (const entry of businessCatalogEntries) {
  if (!new RegExp(`['"]${entry.id}['"]\\s*:\\s*\\[`).test(businessExamplesSource)) {
    businessCatalogViolations.push(
      `${entry.id}: business component catalog entries must have component library examples.`
    )
  }

  if (entry.status !== 'active') {
    continue
  }

  if (!entry.source.startsWith('components/business/')) {
    businessCatalogViolations.push(
      `${entry.id}: active business components must live under components/business/**.`
    )
    continue
  }

  const businessImportOk =
    entry.publicImport.startsWith('@/components/business') ||
    entry.publicImport.startsWith('@components/business')

  if (!businessImportOk) {
    businessCatalogViolations.push(
      `${entry.id}: active business components must expose a @components/business public import.`
    )
  }

  const relativeBusinessSource = entry.source.slice('components/business/'.length)
  const domainName = relativeBusinessSource.split('/')[0]
  const sourceDir = resolve(RENDERER_BUSINESS_COMPONENTS_DIR, relativeBusinessSource)
  const domainIndexPath = resolve(sourceDir, 'index.ts')
  const domainReadmePath = resolve(sourceDir, 'readme.md')
  const componentName = kebabToPascalCase(entry.id)
  const componentPath = resolve(sourceDir, `${componentName}.tsx`)

  if (!existsSync(sourceDir)) {
    businessCatalogViolations.push(`${entry.id}: source directory does not exist: ${entry.source}.`)
    continue
  }

  if (!existsSync(domainIndexPath)) {
    businessCatalogViolations.push(`${entry.id}: active business domain must provide index.ts.`)
  } else {
    const domainIndexSource = readFileSync(domainIndexPath, 'utf-8')
    if (!domainIndexSource.includes(`'./${componentName}'`)) {
      businessCatalogViolations.push(
        `${entry.id}: active business domain index.ts must export ./${componentName}.`
      )
    }
  }

  if (!existsSync(domainReadmePath)) {
    businessCatalogViolations.push(`${entry.id}: active business domain must provide readme.md.`)
  }

  if (!existsSync(componentPath)) {
    businessCatalogViolations.push(
      `${entry.id}: active business component file does not exist: ${componentName}.tsx.`
    )
  }

  if (!businessRootIndexSource.includes(`'./${domainName}'`)) {
    businessCatalogViolations.push(
      `${entry.id}: components/business/index.ts must export ./${domainName}.`
    )
  }
}

if (businessCatalogViolations.length) {
  console.error('Business component catalog violations found:\n')
  for (const violation of businessCatalogViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf-8'))
const packageDependencyBuckets = [
  packageJson.dependencies ?? {},
  packageJson.devDependencies ?? {},
  packageJson.optionalDependencies ?? {},
  packageJson.peerDependencies ?? {},
]
const forbiddenDependencyViolations = []

for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
  if (packageDependencyBuckets.some((bucket) => forbiddenImport in bucket)) {
    forbiddenDependencyViolations.push(`${forbiddenImport}: ${reason}`)
  }
}

if (forbiddenDependencyViolations.length) {
  console.error('Forbidden package dependencies found:\n')
  for (const violation of forbiddenDependencyViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const styleFiles = collectFiles(RENDERER_STYLES_DIR, STYLE_EXTENSIONS)
const styleFileGroups = new Map()

for (const file of styleFiles) {
  const normalizedName = normalizeStyleFileName(file)
  const group = styleFileGroups.get(normalizedName) ?? []
  group.push(file)
  styleFileGroups.set(normalizedName, group)
}

const duplicateStyleViolations = [...styleFileGroups.entries()]
  .filter(([, group]) => group.length > 1)
  .map(([name, group]) => `${name}: ${group.join(', ')}`)

if (duplicateStyleViolations.length) {
  console.error('Duplicate renderer style filenames found:\n')
  for (const violation of duplicateStyleViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const rendererStyleFiles = collectFiles(RENDERER_ALIAS_DIR, STYLE_EXTENSIONS)
const noTailwindStyleViolations = []
const workbenchTokenScopeViolations = []
const declaredUiTokens = new Set([
  ...collectUiTokenNamesFromCssFile(RENDERER_INDEX_CSS_FILE),
  ...collectUiTokenNamesFromCssFile(UI_FOUNDATION_DESIGN_TOKENS_FILE),
])
const undefinedUiTokenViolations = []
const rendererVisualFiles = [
  ...files.filter((file) => detectLayer(file) === 'renderer'),
  ...rendererStyleFiles,
]
const seenRendererVisualFiles = [...new Set(rendererVisualFiles)]

for (const file of rendererStyleFiles) {
  const source = readFileSync(file, 'utf-8')

  if (!source.includes(NO_TAILWIND_MARKER)) {
    continue
  }

  if (/@reference\b/.test(source)) {
    noTailwindStyleViolations.push(`${file}: ${NO_TAILWIND_MARKER} files must not use @reference.`)
  }

  if (/@apply\b/.test(source)) {
    noTailwindStyleViolations.push(`${file}: ${NO_TAILWIND_MARKER} files must not use @apply.`)
  }
}

for (const file of seenRendererVisualFiles) {
  const source = readFileSync(file, 'utf-8')

  if (/--workbench-[\w-]+/.test(source) && !isAllowedWorkbenchTokenFile(file)) {
    workbenchTokenScopeViolations.push(
      `${file}: --workbench-* tokens are scoped to the workbench visual domain.`
    )
  }

  for (const match of source.matchAll(/var\(\s*(--ui-[\w-]+)/g)) {
    const tokenName = match[1]
    if (!declaredUiTokens.has(tokenName)) {
      undefinedUiTokenViolations.push(
        `${file}: ${tokenName} is used but not declared in renderer index.css or packages/ui-foundation design-tokens.css.`
      )
    }
  }
}

if (noTailwindStyleViolations.length) {
  console.error('No-Tailwind style violations found:\n')
  for (const violation of noTailwindStyleViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (workbenchTokenScopeViolations.length) {
  console.error('Workbench token scope violations found:\n')
  for (const violation of workbenchTokenScopeViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (undefinedUiTokenViolations.length) {
  console.error('Undefined renderer UI token violations found:\n')
  for (const violation of undefinedUiTokenViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const markdownFiles = collectFiles(DOCS_DIR, MARKDOWN_EXTENSIONS)
const docsFileNameViolations = []
const docsLinkViolations = []

for (const file of markdownFiles) {
  const relativePath = normalizePathSeparators(file).slice(
    normalizePathSeparators(DOCS_DIR).length + 1
  )
  const pathSegments = relativePath.split('/')
  const hasUppercaseSegment = pathSegments.some((segment) => segment !== segment.toLowerCase())

  if (hasUppercaseSegment) {
    docsFileNameViolations.push(`${file}: docs paths must be lowercase.`)
  }

  const source = readFileSync(file, 'utf-8')
  const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g

  for (const match of source.matchAll(linkPattern)) {
    const rawTarget = match[1].trim()
    const targetPath = rawTarget.split('#')[0]

    if (
      !targetPath ||
      targetPath.startsWith('http://') ||
      targetPath.startsWith('https://') ||
      targetPath.startsWith('mailto:')
    ) {
      continue
    }

    if (isLocalAbsoluteMarkdownLink(targetPath)) {
      docsLinkViolations.push(
        `${file} -> ${rawTarget}: use a repository-relative link, not a machine-local absolute path.`
      )
      continue
    }

    const resolvedTarget = resolve(dirname(file), targetPath)
    if (!existsSync(resolvedTarget)) {
      docsLinkViolations.push(`${file} -> ${rawTarget}`)
    }
  }
}

if (docsFileNameViolations.length) {
  console.error('Docs filename violations found:\n')
  for (const violation of docsFileNameViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

if (docsLinkViolations.length) {
  console.error('Docs link violations found:\n')
  for (const violation of docsLinkViolations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

const moduleDocsDir = resolve(DOCS_DIR, 'modules')
const moduleIndexPath = resolve(moduleDocsDir, 'readme.md')
const moduleIndexSource = readFileSync(moduleIndexPath, 'utf-8')
const moduleDocFiles = collectFiles(moduleDocsDir, MARKDOWN_EXTENSIONS)
  .filter((file) => file !== moduleIndexPath)
  .map((file) => basename(file))
const moduleIndexViolations = moduleDocFiles.filter(
  (moduleFileName) => !moduleIndexSource.includes(`./${moduleFileName}`)
)

if (moduleIndexViolations.length) {
  console.error('Module docs index violations found:\n')
  for (const moduleFileName of moduleIndexViolations) {
    console.error(`- docs/modules/readme.md does not link to ${moduleFileName}`)
  }
  process.exit(1)
}

console.log('Architecture boundaries, IPC boundaries, renderer styles, and docs harness look good.')
