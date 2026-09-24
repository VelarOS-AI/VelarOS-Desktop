// VelarOS project architecture checks.
import { readFileSync } from 'node:fs'
import { basename, dirname, extname, relative, resolve } from 'node:path'

import ts from 'typescript'

import {
  isInsideDirectory,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import {
  detectLayer,
  extractImports,
  isForbiddenImport,
  resolveImport,
} from './architectureImportUtils.mjs'
import {
  RENDERER_ALIAS_DIR,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS,
  RENDERER_CHAT_COMPONENTS_DIR,
  RENDERER_CHAT_EXECUTION_ACTIONS_FILE,
  RENDERER_CHAT_FEATURE_BARREL_FILE,
  RENDERER_CHAT_INPUT_FILE,
  RENDERER_CHAT_PAGE_FILE,
  RENDERER_CHAT_PAGE_SURFACE_DIR,
  RENDERER_CHAT_PERSISTENCE_FILE,
  RENDERER_CHAT_RUNTIME_ROOT_FILE,
  RENDERER_CHAT_SESSION_ACTIONS_FILE,
  RENDERER_CHAT_STREAMING_FILE,
  RENDERER_IPC_DIR,
  RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE,
  RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE,
  RENDERER_SETTINGS_COMPONENTS_DIR,
  RENDERER_SETTINGS_HOOKS_DIR,
  RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE,
  ROOT_DIR,
} from './architecturePaths.mjs'
import {
  ALLOWED_NON_INDEX_REEXPORT_SHIMS,
  CANONICAL_CORE_DIRECT_IMPORTS,
  FORBIDDEN_EXTERNAL_IMPORTS,
  STABLE_MESSAGING_HOOK_PATTERN,
} from './architecturePolicies.mjs'

const PURE_RE_EXPORT_STATEMENT_PATTERN =
  /^(?:export\s+type\s+\*\s+from\s+['"][^'"]+['"]\s*;?|export\s+\*\s+from\s+['"][^'"]+['"]\s*;?|export\s+type\s+\{[\s\S]*?\}\s+from\s+['"][^'"]+['"]\s*;?|export\s+\{[\s\S]*?\}\s+from\s+['"][^'"]+['"]\s*;?)\s*/
const INLINE_IMPORT_TYPE_REFERENCE_PATTERNS = [
  /\btypeof\s+import\s*\(\s*['"][^'"]+['"]\s*\)/g,
  /\bimport\s*\(\s*['"][^'"]+['"]\s*\)\s*\.\s*(?!then\b|catch\b|finally\b)[A-Za-z_$][\w$]*/g,
]
const JSX_TITLE_FALSY_UNDEFINED_FALLBACK_PATTERN =
  /\b(?:title|detailTitle|countTitle)\s*=\s*\{[^{}\n]*\|\|\s*undefined\s*\}/g
const REDUNDANT_STRING_OPTIONAL_FALLBACK_PATTERN =
  /\blet\s+([A-Za-z_$][\w$]*)\s*:\s*string\s*\|\s*undefined\s*;?\s*if\s*\(\s*typeof\s+([A-Za-z_$][\w$.]*)\s*===\s*['"]string['"]\s*\)\s*\{\s*\1\s*=\s*\2\s*;?\s*\}\s*else\s+if\s*\(\s*\2\s*===\s*undefined\s*\)\s*\{\s*\1\s*=\s*[^{}]+?\s*;?\s*\}/g
const GLOBAL_UNDEFINED_CHECK_PATTERN =
  /\btypeof\s+(?:globalThis\.)?(?:window|document|navigator|crypto|localStorage|sessionStorage|self|process|ResizeObserver|IntersectionObserver)\b[\w$.]*\s*(?:===|!==|==|!=)\s*['"]undefined['"]|['"]undefined['"]\s*(?:===|!==|==|!=)\s*typeof\s+(?:globalThis\.)?(?:window|document|navigator|crypto|localStorage|sessionStorage|self|process|ResizeObserver|IntersectionObserver)\b[\w$.]*|\bglobalThis\.[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*(?:===|!==|==|!=)\s*undefined\b|\bundefined\s*(?:===|!==|==|!=)\s*globalThis\.[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/
const RENDERER_GLOBAL_THIS_BROWSER_GLOBAL_PATTERN =
  /\bglobalThis\.(?:window|document|navigator|crypto|localStorage|sessionStorage|self)\b/
const RENDERER_OPTIONAL_BROWSER_GLOBAL_PATTERN =
  /\b(?:window|document|navigator|crypto|localStorage|sessionStorage|self)\?\./
const RENDERER_OPTIONAL_PRELOAD_API_PATTERN = /\bwindow\.(?:api|electron)\?\./
const RENDERER_DIRECT_ELECTRON_API_PATTERN = /\bwindow\.electron\b/
const RENDERER_IPC_GROUP_NAMES = new Set([
  'app',
  'browser',
  'chat',
  'desktop',
  'hooks',
  'project',
  'scheduler',
  'settings',
  'skill',
  'system',
])
const FILE_PERSISTENCE_HELPER_FILE = resolve(ROOT_DIR, 'packages/core/src/utils/FilePersistence.ts')
const FILE_PERSISTENCE_SPECIALIZED_ALLOWED_FILES = new Set([
  // WS3-S1 的 keyring 代际协议需要 file fsync + rename + parent-dir fsync，并在每一步注入
  // 崩溃；通用 FilePersistence 只保证可见性原子，不提供持久性顺序与步骤钩子，不能替代。
  resolve(ROOT_DIR, 'node_modules/@velaros-ai/memory/dist/memory-tree/v2/storage/AtomicFile.js'),
])
// 私有架构插件不能反向依赖 @velaros-ai/core，因此维护一份等价 helper。
// 这些前缀与 _shared.ts 中 `PortableLibraryPrefixes` 保持一致。
const PORTABLE_LIBRARY_PACKAGE_DIRS = [resolve(ROOT_DIR, 'packages/arch-guard-velaros')]
const RENDERER_BARREL_ONLY_IMPORTS = new Map([
  ['@/i18n/core/I18nContext', '@/i18n'],
  ['@/i18n/core/I18nProvider', '@/i18n/provider'],
  ['@/i18n/core/i18n.shared', '@/i18n'],
  ['@/i18n/messages', '@/i18n'],
])
const RENDERER_ROOT_BARREL_IMPORTS = new Set([
  '@/components',
  '@/features',
  '@/hooks',
  '@/mods',
  '@/pages',
  '@/shared',
  '@/styles',
  '@/utils',
  '@business',
  '@components',
  '@features',
  '@hooks',
  '@mods',
  '@pages',
  '@shared',
  '@styles',
  '@utils',
])
const RENDERER_EAGER_IMPLEMENTATION_BARREL_IMPORTS = new Set([
  '@/components/shell',
  '@/features/agentSurface',
  '@/features/onboarding',
  '@/features/shell/contributions',
  '@components/shell',
  '@features/agentSurface',
  '@features/onboarding',
  '@features/shell/contributions',
])
const MAIN_DIRECT_FILE_SYSTEM_ALLOWED_PREFIXES = [
  'src/main/kernel/storage/',
  'src/main/platform/infrastructure/storage/',
  'src/main/system/domain/',
  'src/main/system/storage/',
  'src/main/workspace/domain/',
  'src/main/workspace/project/',
  'src/main/workspace/storage/',
]
const MAIN_DIRECT_FILE_SYSTEM_ALLOWED_FILES = new Set([
  'src/main/platform/application/services/WorkspaceRootService.ts',
  // 驻留迁移事件日志：每会话一个 JSONL，有界追加 + 滚动上限，路径全部由 storage 层的
  // PathService 推导（本文件只做 append/prune，不自行拼数据根）。
  'src/main/agent/context/ContextGovernanceWiring.ts',
  'src/main/agent/custom-agents/CustomAgentFileStore.ts',
  // 随包内置技能：**只读**枚举应用包自带的 resources/skills/（开发下是仓库根、打包后在 asar 内）。
  // 不落地、不写盘、不碰数据根，因此不属于「持久化文件访问」——把它塞进 storage/ 反而会让
  // 「storage 层 = 用户数据」这条边界失真。扫描器刻意与 electron 解耦（BundledSkillCatalog），
  // 好让 check:tool-budget 用同一个枚举器验可达性。
  'src/main/agent/skills/BundledSkillCatalog.ts',
  'src/main/agent/skills/BundledSkillProvider.ts',
  'src/main/codeIntelligence/codegraph/CodeGraphBinaryResolver.ts',
  'src/main/codeIntelligence/codegraph/ProjectSourceReader.ts',
  'src/main/platform/application/state/ConfigStore.ts',
  // 账号域持有路由清单持久化，组合根只注入文件路径。
  'src/main/platform/application/state/CloudRoutingManifestStore.ts',
  'src/main/platform/application/state/CloudAccountTokenStore.ts',
  'src/main/platform/application/state/SharedCloudAccountStore.ts',
  // 系统机器标识读取由宿主提供，账号存储只接收读取函数。
  'src/main/platform/infrastructure/native/AccountDevice.ts',
  // 本机临时目录工厂：宿主选择 OS 目录，语音领域持有任务目录内的读写与回收。
  'src/main/platform/bootstrap/assembly/Services.ts',
  'src/main/platform/infrastructure/resources/AppResourcePluginInstaller.ts',
  'src/main/platform/application/services/FeedbackLogReader.ts',
  'src/main/platform/application/services/WhisperTranscriptionService.ts',
  // 命令输出域持有产物读写；沙箱入口只核对宿主可写路径。
  'src/main/platform/application/state/CommandOutputLog.ts',
  'src/main/platform/application/state/CommandOutputStore.ts',
  'src/main/kernel/commands/CommandSandbox.ts',
  'src/main/platform/infrastructure/resources/ResourceResolvers.ts',
  'src/main/platform/infrastructure/resources/ChatGptPluginResolver.ts',
  'src/main/platform/application/services/AttachmentService.ts',
  'src/main/platform/application/state/StreamRecoveryStore.ts',
  'src/main/platform/adapters/hooks/VelarHookEndpointStore.ts',
  'src/main/platform/adapters/hooks/HookCaptureStore.ts',
  'src/main/platform/application/state/ChatStateStore.ts',
  'src/main/platform/application/state/TimelineChunkFiles.ts',
  'src/main/platform/application/state/WorkerThreadFiles.ts',
  'src/main/platform/application/state/ChatPayloadStore.ts',
  'src/main/platform/infrastructure/storage/ContextRetrievalIndexStore.ts',
  'src/main/legacy/execution/DesktopKernelBackgroundJobOutputStore.ts',
  'src/main/platform/application/state/ChatFolderRegistryStore.ts',
  'src/main/platform/application/state/ConversationSessionStore.ts',
  'src/main/tools/collections/richOutput/Artifacts.ts',
  'src/main/tools/collections/richOutput/Artifacts.tool.ts',
  'src/main/workspace/Runtime.ts',
  'src/main/workspace/RuntimeWorkspaceStore.ts',
])
const NODE_FILE_SYSTEM_IMPORTS = new Set(['fs', 'fs/promises', 'node:fs', 'node:fs/promises'])

function isRendererRuntimeSource(file) {
  const normalizedFile = normalizePathSeparators(file)
  return (
    normalizedFile.includes('/src/renderer/src/') ||
    /\/src\/mods\/[^/]+\/renderer\//.test(normalizedFile) ||
    normalizedFile.endsWith('/src/mods/rendererCatalog.tsx')
  )
}

function runtimeModuleResolutionKeys(file) {
  const extension = extname(file)
  const withoutExtension = extension ? file.slice(0, -extension.length) : file
  return basename(withoutExtension) === 'index'
    ? [withoutExtension, dirname(withoutExtension)]
    : [withoutExtension]
}

function resolveRendererRuntimeImport(file, specifier) {
  if (specifier === '@mods') return resolve(ROOT_DIR, 'src/mods')
  if (specifier.startsWith('@mods/'))
    return resolve(ROOT_DIR, 'src/mods', specifier.slice('@mods/'.length))
  return resolveImport(file, specifier)
}

function extractRuntimeImports(file, source) {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const imports = []

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const importClause = statement.importClause
      if (importClause?.isTypeOnly) continue
      if (
        importClause?.namedBindings &&
        ts.isNamedImports(importClause.namedBindings) &&
        !importClause.name &&
        importClause.namedBindings.elements.every((element) => element.isTypeOnly)
      )
        continue

      imports.push(statement.moduleSpecifier.text)
      continue
    }

    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && !statement.isTypeOnly) {
      if (
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.every((element) => element.isTypeOnly)
      )
        continue
      imports.push(statement.moduleSpecifier.text)
    }
  }

  return [...new Set(imports)]
}

function findRendererRuntimeImportCycles(sourceFiles) {
  const rendererFiles = sourceFiles.filter(isRendererRuntimeSource)
  const moduleFileByKey = new Map()
  for (const file of rendererFiles) {
    for (const key of runtimeModuleResolutionKeys(file)) moduleFileByKey.set(key, file)
  }

  const graph = new Map()
  for (const file of rendererFiles) {
    const dependencies = extractRuntimeImports(file, readFileSync(file, 'utf-8'))
      .map((specifier) => resolveRendererRuntimeImport(file, specifier))
      .map((resolvedImport) => moduleFileByKey.get(resolvedImport))
      .filter(Boolean)
    graph.set(file, [...new Set(dependencies)])
  }

  let nextIndex = 0
  const indexes = new Map()
  const lowLinks = new Map()
  const stack = []
  const onStack = new Set()
  const cycles = []

  function visit(file) {
    indexes.set(file, nextIndex)
    lowLinks.set(file, nextIndex)
    nextIndex += 1
    stack.push(file)
    onStack.add(file)

    for (const dependency of graph.get(file) ?? []) {
      if (!indexes.has(dependency)) {
        visit(dependency)
        lowLinks.set(file, Math.min(lowLinks.get(file), lowLinks.get(dependency)))
      } else if (onStack.has(dependency)) {
        lowLinks.set(file, Math.min(lowLinks.get(file), indexes.get(dependency)))
      }
    }

    if (lowLinks.get(file) !== indexes.get(file)) return

    const component = []
    let member
    do {
      member = stack.pop()
      onStack.delete(member)
      component.push(member)
    } while (member !== file)

    if (component.length > 1 || (graph.get(file) ?? []).includes(file)) cycles.push(component)
  }

  for (const file of rendererFiles) if (!indexes.has(file)) visit(file)
  return cycles
}

function checkRendererRuntimeImportCycles(context, report) {
  const section = report.section('Renderer runtime import cycles')
  for (const cycle of findRendererRuntimeImportCycles(context.sourceFiles)) {
    const files = cycle.map((file) => normalizePathSeparators(relative(ROOT_DIR, file))).sort()
    section.add(
      `renderer runtime import cycle: ${files.join(' <-> ')}. Break the runtime edge with a direct owner import or composition injection; cycles can cause TDZ startup crashes and eager bundle expansion.`
    )
  }
}

function isIndexSourceFile(file) {
  return /^index\.(?:js|mjs|ts|tsx)$/.test(basename(file))
}

function lineNumberForIndex(source, index) {
  return source.slice(0, index).split('\n').length
}

function isPureReExportSource(source) {
  let remainingSource = stripCodeComments(source).trim()
  let sawReExport = false

  while (remainingSource) {
    const match = remainingSource.match(PURE_RE_EXPORT_STATEMENT_PATTERN)
    if (!match) return false

    sawReExport = true
    remainingSource = remainingSource.slice(match[0].length).trim()
  }

  return sawReExport
}

function checkNonIndexReExportShims(file, source, report) {
  if (isIndexSourceFile(file)) return

  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
  // Mod identity 是 renderer/main 都可消费的环境中立窄入口；部分能力身份直接由 Platform
  // composition 拥有，因此这里允许动态枚举出的任意 Mod 使用纯 re-export，而不是逐个加白名单。
  if (/^src\/mods\/[^/]+\/identity\.ts$/.test(relativeFile)) return
  if (ALLOWED_NON_INDEX_REEXPORT_SHIMS.has(relativeFile)) return

  if (!isPureReExportSource(source)) return

  report
    .section('Non-index re-export shims')
    .add(
      `${relativeFile}: non-index source files must not be pure re-export shims. Move unified exports to index.ts or import the source module directly.`
    )
}

function checkInlineImportTypeReferences(file, source, report) {
  const sourceText = stripCodeComments(source)
  const reportedIndexes = new Set()
  const section = report.section('Inline import type references')

  for (const pattern of INLINE_IMPORT_TYPE_REFERENCE_PATTERNS) {
    for (const match of sourceText.matchAll(pattern)) {
      if (reportedIndexes.has(match.index)) {
        continue
      }
      if (isTypedCreateRequireAssertion(sourceText, match)) continue

      reportedIndexes.add(match.index)
      section.add(
        `${file}:${lineNumberForIndex(sourceText, match.index)}: inline import() type/property references are not allowed. Use a top-level import type; keep import().then(...) only for intentional runtime lazy loading.`
      )
    }
  }
}

/** `createRequire` 的可选运行时边界可同步延迟加载，同时用同包 `typeof import()` 保留精确类型。 */
function isTypedCreateRequireAssertion(source, match) {
  const importedSpecifier = match[0].match(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/)?.[1]
  if (!importedSpecifier) return false
  const prefix = source.slice(Math.max(0, match.index - 160), match.index)
  const requiredSpecifier = prefix.match(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)\s+as\s*$/)?.[1]
  return requiredSpecifier === importedSpecifier
}

function checkJsxTitleFalsyUndefinedFallback(file, source, report) {
  const sourceText = stripCodeComments(source)
  const section = report.section('JSX title nullish handling')

  for (const match of sourceText.matchAll(JSX_TITLE_FALSY_UNDEFINED_FALLBACK_PATTERN)) {
    section.add(
      `${file}:${lineNumberForIndex(sourceText, match.index)}: title-like JSX props must not use "|| undefined". Pass the unwrapped value directly, or assert the non-null contract with "as string".`
    )
  }
}

function checkRedundantStringOptionalFallback(file, source, report) {
  const sourceText = stripCodeComments(source)
  const section = report.section('Redundant optional string fallback')

  for (const match of sourceText.matchAll(REDUNDANT_STRING_OPTIONAL_FALLBACK_PATTERN)) {
    section.add(
      `${file}:${lineNumberForIndex(sourceText, match.index)}: avoid let + typeof string/undefined fallback blocks. Prefer direct fallback such as "const ${match[1]} = ${match[2]} || fallback" or an explicit "as string" at the non-null boundary.`
    )
  }
}

function checkRendererCanonicalImports(file, source, imports, sourceLayer, report) {
  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
  const isRendererSource =
    sourceLayer === 'renderer' || /^src\/mods\/[^/]+\/renderer\//.test(relativeFile)
  if (!isRendererSource) return

  const canonicalSection = report.section('Renderer canonical imports')

  for (const specifier of imports) {
    if (RENDERER_ROOT_BARREL_IMPORTS.has(specifier)) {
      canonicalSection.add(
        `${file} -> ${specifier}: root barrel imports are forbidden in renderer code. Import the owning domain or source module directly to preserve dependency direction, startup performance, and tree shaking.`
      )
    }
    if (RENDERER_EAGER_IMPLEMENTATION_BARREL_IMPORTS.has(specifier)) {
      canonicalSection.add(
        `${file} -> ${specifier}: eager implementation barrel imports are forbidden in renderer code. Import the concrete component, hook, registry, or model owner directly to avoid pulling unrelated startup modules into the same chunk.`
      )
    }
  }

  if (sourceLayer !== 'renderer') return

  if (
    new RegExp(
      `import\\s*(?:type\\s*)?\\{[^}]*\\b(?:${STABLE_MESSAGING_HOOK_PATTERN})\\b[^}]*\\}\\s*from\\s*['"](?:@hooks/generic|@/hooks/generic)['"]`
    ).test(source)
  ) {
    canonicalSection.add(
      `${file}: stable i18n/toast hooks must be imported from @hooks/useStableMessaging, not @hooks/generic.`
    )
  }

  if (
    new RegExp(
      `import\\(['"](?:@hooks/generic|@/hooks/generic)['"]\\)\\.(?:${STABLE_MESSAGING_HOOK_PATTERN})`
    ).test(source)
  ) {
    canonicalSection.add(
      `${file}: stable i18n/toast dynamic imports must target @hooks/useStableMessaging, not @hooks/generic.`
    )
  }

  for (const specifier of imports) {
    const barrelImport = RENDERER_BARREL_ONLY_IMPORTS.get(specifier)
    if (barrelImport) {
      canonicalSection.add(
        `${file} -> ${specifier}: import renderer public contracts from ${barrelImport} instead of a concrete implementation file.`
      )
    }

    if (
      file !== RENDERER_CHAT_FEATURE_BARREL_FILE &&
      specifier === '@/features/chat' &&
      /import\s*{[^}]*\buseChatPageSurface\b[^}]*}\s*from\s*['"]@\/features\/chat['"]/.test(source)
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: import useChatPageSurface from @/features/chat/hooks/useChatPageSurface to avoid barrel chunk cycles.`
      )
    }

    if (
      file !== RENDERER_CHAT_PAGE_FILE &&
      specifier === '@/features/chat/hooks/useChatPageSurface' &&
      /import\s*{[^}]*\buseChatPageSurface\b[^}]*}\s*from\s*['"]@\/features\/chat\/hooks\/useChatPageSurface['"]/.test(
        source
      )
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: useChatPageSurface is private to ChatPage. Use a dedicated agent surface hook for memory, workbench, dev console, or future surfaces.`
      )
    }

    if (
      !isInsideDirectory(file, RENDERER_CHAT_PAGE_SURFACE_DIR) &&
      !relativeFile.startsWith(
        'src/renderer/src/features/chat/hooks/useChatPageComposerSurface/'
      ) &&
      relativeFile !== 'src/renderer/src/features/agentSurface/hooks/useAgentSurfaceComposer.ts' &&
      specifier === '@/features/chat/hooks/useChatPageComposerSurface' &&
      /import\s*{[^}]*\buseChatPageComposerSurface\b[^}]*}\s*from\s*['"]@\/features\/chat\/hooks\/useChatPageComposerSurface['"]/.test(
        source
      )
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: shared surfaces must import composer wiring from @/features/agentSurface, not the ChatPage composer implementation.`
      )
    }

    if (
      !isInsideDirectory(file, RENDERER_CHAT_PAGE_SURFACE_DIR) &&
      relativeFile !==
        'src/renderer/src/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser.ts' &&
      specifier === '@/features/chat/hooks/useChatPageSurface' &&
      /import\s*{[^}]*\buseChatPageWorkspaceBrowserSlice\b[^}]*}\s*from\s*['"]@\/features\/chat\/hooks\/useChatPageSurface['"]/.test(
        source
      )
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: shared surfaces must import workspace-browser wiring from @/features/agentSurface, not the ChatPage surface implementation.`
      )
    }

    if (
      isInsideDirectory(file, RENDERER_CHAT_PAGE_SURFACE_DIR) &&
      specifier === '@/features/chat'
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: useChatPageSurface internals must import sibling feature modules directly, not through the chat barrel.`
      )
    }

    if (CANONICAL_CORE_DIRECT_IMPORTS.has(specifier)) {
      canonicalSection.add(
        `${file} -> ${specifier}: import this canonical contract from ${CANONICAL_CORE_DIRECT_IMPORTS.get(specifier)}.`
      )
    }

    const resolved = resolveImport(file, specifier)
    if (specifier === './i18n' && resolved === resolve(RENDERER_ALIAS_DIR, 'i18n')) {
      canonicalSection.add(`${file} -> ${specifier}: import i18n public contracts from @/i18n.`)
    }
  }
}

function checkSourceLayerImports(file, imports, sourceLayer, report) {
  const layerSection = report.section('Source layer import boundaries')

  for (const specifier of imports) {
    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

    const targetLayer = detectLayer(resolved)
    if (targetLayer === 'unknown') continue

    if (isForbiddenImport(sourceLayer, targetLayer)) {
      layerSection.add(`${file} -> ${specifier} (${sourceLayer} -> ${targetLayer})`)
    }
  }
}

function checkForbiddenExternalImports(file, imports, report) {
  const externalSection = report.section('Forbidden external imports')
  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))

  for (const specifier of imports) {
    for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
      if (specifier === forbiddenImport || specifier.startsWith(`${forbiddenImport}/`)) {
        externalSection.add(`${file} -> ${specifier}: ${reason}`)
      }
    }

    if (
      specifier === '@velaros-ai/core/typeGuards' &&
      !relativeFile.startsWith('packages/core/src/')
    ) {
      externalSection.add(
        `${relativeFile} -> ${specifier}: import type guard helpers from @velaros-ai/core, or use globals in app runtime code. Do not import the core subpath.`
      )
    }
  }
}

function allowsMainDirectFileSystemImport(relativeFile) {
  return (
    MAIN_DIRECT_FILE_SYSTEM_ALLOWED_FILES.has(relativeFile) ||
    MAIN_DIRECT_FILE_SYSTEM_ALLOWED_PREFIXES.some((prefix) => relativeFile.startsWith(prefix))
  )
}

function checkMainDirectFileSystemBoundary(file, imports, report) {
  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
  if (!relativeFile.startsWith('src/main/')) return

  const directFileSystemImports = imports.filter((specifier) =>
    NODE_FILE_SYSTEM_IMPORTS.has(specifier)
  )
  if (!directFileSystemImports.length || allowsMainDirectFileSystemImport(relativeFile)) return

  report
    .section('主进程直接文件系统边界')
    .add(
      `${relativeFile}: 这里直接导入了 ${directFileSystemImports.join(', ')}；文件访问必须由存储模块或已登记的领域存储、宿主适配器持有。`
    )
}

function isTestSourceFile(file) {
  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
  return relativeFile.includes('/__tests__/') || /\.(?:test|spec)\.(?:ts|tsx)$/.test(relativeFile)
}

function checkSourceGlobalGuardrails(file, source, sourceLayer, report) {
  if (isTestSourceFile(file)) return

  const sourceText = stripCodeComments(source)
  const section = report.section('Source global guardrails')

  if (/\bnew\s+Error\s*\(/.test(sourceText)) {
    section.add(`${file}: use AppError or a domain-specific AppError wrapper instead of new Error.`)
  }

  if (
    sourceLayer === 'renderer' &&
    /import\s+{[^}]*\bRendererError\b[^}]*}\s+from\s+['"]@\/errors['"]/.test(sourceText)
  ) {
    section.add(
      `${file}: RendererError is a renderer global; use it directly instead of importing it.`
    )
  }

  if (GLOBAL_UNDEFINED_CHECK_PATTERN.test(sourceText)) {
    section.add(
      `${file}: avoid explicit global undefined checks. Use optional chaining or a direct capability check instead.`
    )
  }

  if (sourceLayer === 'renderer' && RENDERER_GLOBAL_THIS_BROWSER_GLOBAL_PATTERN.test(sourceText)) {
    section.add(`${file}: renderer code must use browser globals directly instead of globalThis.*.`)
  }

  if (
    sourceLayer === 'renderer' &&
    (RENDERER_OPTIONAL_BROWSER_GLOBAL_PATTERN.test(sourceText) ||
      RENDERER_OPTIONAL_PRELOAD_API_PATTERN.test(sourceText))
  ) {
    section.add(
      `${file}: renderer browser globals and preload API are deterministic; use direct access instead of optional chaining.`
    )
  }
}

function checkFilePersistenceGuardrails(file, source, report) {
  if (isTestSourceFile(file) || file === FILE_PERSISTENCE_HELPER_FILE) return
  if (FILE_PERSISTENCE_SPECIALIZED_ALLOWED_FILES.has(file)) return
  if (PORTABLE_LIBRARY_PACKAGE_DIRS.some((dir) => isInsideDirectory(file, dir))) return

  const sourceText = stripCodeComments(source)
  const hasManualTmpPath = /(?:['"`]\.tmp['"`]|`[^`]*\.tmp`|['"][^'"]*\.tmp['"])/.test(sourceText)
  const hasManualRename = /\brename(?:Sync)?\s*\(/.test(sourceText)
  const hasManualWrite = /\bwriteFile(?:Sync)?\s*\(/.test(sourceText)

  if (hasManualTmpPath && hasManualRename && hasManualWrite) {
    report
      .section('File persistence guardrails')
      .add(
        `${file}: 手写 tmp + writeFile + rename 原子写入会分散错误处理；请使用 @velaros-ai/core/utils/FilePersistence 的 writeTextFileAtomically/writeJsonFileAtomically。`
      )
  }
}

function collectWindowApiMemberAccessCounts(source) {
  const counts = new Map()
  const pattern = /\bwindow\s*\??\s*\.\s*api\s*\??\s*\.\s*([A-Za-z_$][\w$]*)/g

  for (const match of source.matchAll(pattern)) {
    const memberName = match[1]
    counts.set(memberName, (counts.get(memberName) ?? 0) + 1)
  }

  return counts
}

function collectRendererIpcFlatMemberAccessCounts(source) {
  const counts = new Map()
  const pattern = /\brendererIpc\s*\.\s*([A-Za-z_$][\w$]*)/g

  for (const match of source.matchAll(pattern)) {
    const memberName = match[1]
    if (!RENDERER_IPC_GROUP_NAMES.has(memberName)) {
      counts.set(memberName, (counts.get(memberName) ?? 0) + 1)
    }
  }

  return counts
}

function checkRendererIpcFacadeBoundary(file, source, sourceLayer, report) {
  if (sourceLayer !== 'renderer' || isInsideDirectory(file, RENDERER_IPC_DIR)) return

  const ipcSection = report.section('Renderer IPC facade')
  const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
  const sourceText = stripCodeComments(source)
  const memberCounts = collectWindowApiMemberAccessCounts(sourceText)
  const flatRendererIpcMemberCounts = collectRendererIpcFlatMemberAccessCounts(sourceText)

  for (const [memberName, count] of memberCounts) {
    if (count > 0) {
      ipcSection.add(
        `${relativeFile}: window.api.${memberName} is forbidden; use the grouped src/renderer/src/ipc rendererIpc object table.`
      )
    }
  }

  if (RENDERER_DIRECT_ELECTRON_API_PATTERN.test(sourceText)) {
    ipcSection.add(
      `${relativeFile}: window.electron access must stay inside src/renderer/src/ipc; use grouped rendererIpc domains.`
    )
  }

  for (const [memberName, count] of flatRendererIpcMemberCounts) {
    if (count > 0) {
      ipcSection.add(
        `${relativeFile}: rendererIpc.${memberName} is a flat historical IPC call; use rendererIpc.<domain>.${memberName}.`
      )
    }
  }
}

function checkRendererComponentBoundaries(file, source, imports, report) {
  const businessSection = report.section('Renderer business components')
  const settingsSection = report.section('Renderer settings components')

  const isRendererBusinessComponent = isInsideDirectory(file, RENDERER_BUSINESS_COMPONENTS_DIR)
  const isRendererSettingsComponent = isInsideDirectory(file, RENDERER_SETTINGS_COMPONENTS_DIR)
  const isRendererSettingsHook = isInsideDirectory(file, RENDERER_SETTINGS_HOOKS_DIR)

  if (isRendererBusinessComponent && /\bwindow\.api\b/.test(source)) {
    businessSection.add(
      `${file}: components/business must not call preload IPC directly. Use a hook or feature adapter.`
    )
  }

  if (isRendererSettingsComponent && /\bwindow\.api\b/.test(source)) {
    settingsSection.add(
      `${file}: components/settings must not call preload IPC directly. Move side effects to hooks/settings.`
    )
  }

  if (
    isRendererSettingsComponent &&
    /import\s+{[^}]*\b(useEffect|useMemo|useCallback)\b[^}]*}\s+from\s+['"]react['"]/.test(source)
  ) {
    settingsSection.add(
      `${file}: components/settings must stay render-only. Move state/effects/memoized view models to hooks/settings.`
    )
  }

  for (const specifier of imports) {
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
      settingsSection.add(
        `${file} -> ${specifier}: components/settings must read app/chat state through hooks/settings facades.`
      )
    }

    if (isRendererSettingsHook && isInsideDirectory(resolved, RENDERER_SETTINGS_COMPONENTS_DIR)) {
      settingsSection.add(
        `${file} -> ${specifier}: hooks/settings must not import components/settings. Share view models through business domains or hook-local helpers.`
      )
    }

    if (
      isRendererBusinessComponent &&
      (isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'features')) ||
        isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'pages')))
    ) {
      businessSection.add(
        `${file} -> ${specifier}: components/business must not import renderer features or pages.`
      )
    }

    if (
      isRendererBusinessComponent &&
      RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS.some((directoryPath) =>
        isInsideDirectory(resolved, directoryPath)
      )
    ) {
      businessSection.add(
        `${file} -> ${specifier}: components/business must not import chat/debug/settings/shell components.`
      )
    }
  }
}

function checkRendererChatBoundaries(file, source, imports, report) {
  const pageSection = report.section('Renderer chat page surface')
  const componentSection = report.section('Renderer chat components')
  const composerSection = report.section('Renderer chat composer')
  const conversationSection = report.section('Renderer chat conversation')
  const runtimeSection = report.section('Renderer chat runtime')

  const isRendererChatComponent = isInsideDirectory(file, RENDERER_CHAT_COMPONENTS_DIR)
  const isSpecificChatSideEffectComponent =
    file === RENDERER_CHAT_INPUT_FILE ||
    file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE ||
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE ||
    file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE

  for (const specifier of imports) {
    if (file !== RENDERER_CHAT_PAGE_FILE) {
      continue
    }

    if (
      specifier === 'react-dom' ||
      (specifier.startsWith('@/styles/') && specifier.endsWith('/ChatWindow.module.css')) ||
      (specifier.startsWith('@styles/') && specifier.endsWith('/ChatWindow.module.css'))
    ) {
      pageSection.add(
        `${file} -> ${specifier}: ChatPage must stay a route composition entry; keep DOM mounting and legacy ChatWindow styling outside the page file.`
      )
    }
  }

  if (file === RENDERER_CHAT_INPUT_FILE && /\bwindow\.api\b/.test(source)) {
    composerSection.add(
      `${file}: ChatInput must stay render-focused. Move composer side effects to hooks/chat.`
    )
  }

  if (
    isRendererChatComponent &&
    !isSpecificChatSideEffectComponent &&
    /\bwindow\.api\b/.test(source)
  ) {
    componentSection.add(
      `${file}: components/chat must not call preload IPC directly. Move chat side effects to hooks/chat or features/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE && /\bwindow\.api\b/.test(source)) {
    conversationSection.add(
      `${file}: MessageBubbleActions must stay render-only. Move chat message action side effects to hooks/chat.`
    )
  }

  if (
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE &&
    /\bwindow\.api\b/.test(source)
  ) {
    conversationSection.add(
      `${file}: SystemToolInstallSuggestionCard must stay render-only. Move install side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE && /\bwindow\.api\b/.test(source)) {
    conversationSection.add(
      `${file}: MessageFileChangeSummary must stay render-only. Move file change side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bgetChatStreamSnapshots\b/.test(source)) {
    runtimeSection.add(
      `${file}: stream snapshot recovery must stay in useChatStreamSnapshotRecovery.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bwindow\.api\.abortChat\b/.test(source)) {
    runtimeSection.add(`${file}: stream abort IPC must stay in chatStreamingIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_STREAMING_FILE &&
    /\b(?:applyDebugPayloadToSession|applyReasoningDeltaToSession|applyStreamErrorToSession|applyToolCallToSession|applyToolResultToSession|readEnabledPromptFeatures|shouldSyncRuntimeModelToSession)\b/.test(
      source
    )
  ) {
    runtimeSection.add(
      `${file}: stream event reducer bridge must stay in ChatStreamEventApplicator.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.rollbackFileChange\b/.test(source)
  ) {
    runtimeSection.add(
      `${file}: rewind file-change side effects must stay in chatExecutionRewindEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.(?:provideExecutionInput|sendChat|resolveExecutionConfirmation)\b/.test(source)
  ) {
    runtimeSection.add(`${file}: execution IPC calls must stay in chatExecutionIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_RUNTIME_ROOT_FILE &&
    /\bwindow\.api\.(?:loadChatSessionWorkspacePayloads|rescanProjectDiscovery)\b/.test(source)
  ) {
    runtimeSection.add(`${file}: workspace IPC calls must stay in chatWorkspaceIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_PERSISTENCE_FILE &&
    /\bwindow\.api\.persistChatSessionWorkspacePayloads\b/.test(source)
  ) {
    runtimeSection.add(`${file}: persistence IPC calls must stay in chatPersistenceIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_SESSION_ACTIONS_FILE &&
    /\bwindow\.api\.deleteSession\b/.test(source)
  ) {
    runtimeSection.add(`${file}: session delete IPC calls must stay in chatSessionIpcEffects.`)
  }
}

function checkSourceBoundaries(context, report) {
  for (const file of context.allSourceFiles ?? context.allTypeScriptFiles) {
    const source = readFileSync(file, 'utf-8')
    checkNonIndexReExportShims(file, source, report)
  }

  for (const file of context.allTypeScriptFiles) {
    const source = readFileSync(file, 'utf-8')
    checkFilePersistenceGuardrails(file, source, report)
    checkInlineImportTypeReferences(file, source, report)
    checkJsxTitleFalsyUndefinedFallback(file, source, report)
    checkRedundantStringOptionalFallback(file, source, report)
  }

  for (const file of context.sourceFiles) {
    const sourceLayer = detectLayer(file)
    const source = readFileSync(file, 'utf-8')
    const imports = extractImports(source)

    checkSourceGlobalGuardrails(file, source, sourceLayer, report)
    checkForbiddenExternalImports(file, imports, report)
    checkMainDirectFileSystemBoundary(file, imports, report)
    checkRendererIpcFacadeBoundary(file, source, sourceLayer, report)
    checkRendererCanonicalImports(file, source, imports, sourceLayer, report)
    checkRendererComponentBoundaries(file, source, imports, report)
    checkRendererChatBoundaries(file, source, imports, report)
    checkSourceLayerImports(file, imports, sourceLayer, report)
  }

  checkRendererRuntimeImportCycles(context, report)
}

export { checkSourceBoundaries }
