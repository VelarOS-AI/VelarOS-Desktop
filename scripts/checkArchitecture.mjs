// 检查源码分层导入边界、IPC 注册边界、renderer 样式约束和 docs harness 基础完整性。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, resolve, sep } from 'node:path'

const ROOT_DIR = process.cwd()
const SRC_DIR = resolve(ROOT_DIR, 'src')
const DOCS_DIR = resolve(ROOT_DIR, 'docs')
const MAIN_IPC_DIR = resolve(SRC_DIR, 'main/ipc')
const MAIN_SERVICES_DIR = resolve(SRC_DIR, 'main/services')
const RENDERER_ALIAS_DIR = resolve(ROOT_DIR, 'src/renderer/src')
const SHARED_ALIAS_DIR = resolve(ROOT_DIR, 'src/shared')
const RENDERER_STYLES_DIR = resolve(ROOT_DIR, 'src/renderer/src/styles')
const PACKAGE_JSON_PATH = resolve(ROOT_DIR, 'package.json')
const MAIN_PROCESS_BOOTSTRAP_FILE = resolve(SRC_DIR, 'main/bootstrap/MainProcessBootstrap.ts')
const LEGACY_SYSTEM_SERVICE_FILE = resolve(SRC_DIR, 'main/services/system/SystemService.ts')

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const STYLE_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less'])
const MARKDOWN_EXTENSIONS = new Set(['.md'])
const NO_TAILWIND_MARKER = '@velaros-no-tailwind'
const LEGACY_SERVICE_REGISTER_HANDLER_FILES = new Set([
  resolve(SRC_DIR, 'main/services/chat/ChatService.ts'),
  resolve(SRC_DIR, 'main/services/config/ConfigService.ts'),
  resolve(SRC_DIR, 'main/services/knowledge/KnowledgeService.ts'),
  resolve(SRC_DIR, 'main/services/memory/MemoryService.ts'),
  resolve(SRC_DIR, 'main/services/model/ModelService.ts'),
  resolve(SRC_DIR, 'main/services/selfIteration/SelfIterationService.ts'),
  LEGACY_SYSTEM_SERVICE_FILE,
  resolve(SRC_DIR, 'main/services/tool/ToolService.ts'),
])
const ALLOWED_NON_IPC_HANDLER_FILES = new Set([
  MAIN_PROCESS_BOOTSTRAP_FILE,
  LEGACY_SYSTEM_SERVICE_FILE,
])
const FORBIDDEN_EXTERNAL_IMPORTS = new Map([
  [
    '@radix-ui/react-popover',
    'Use the local @/components/ui Popover implementation. Radix Popover is intentionally banned.',
  ],
])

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

function isInsideDirectory(filePath, directoryPath) {
  const normalizedFile = normalizePathSeparators(filePath)
  const normalizedDirectory = normalizePathSeparators(directoryPath)
  return normalizedFile === normalizedDirectory || normalizedFile.startsWith(`${normalizedDirectory}/`)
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

const files = collectFiles(SRC_DIR, SOURCE_EXTENSIONS)
const violations = []
const forbiddenExternalImportViolations = []
const ipcBoundaryViolations = []
const serviceRegisterHandlerViolations = []

for (const file of files) {
  const sourceLayer = detectLayer(file)
  const source = readFileSync(file, 'utf-8')
  const imports = extractImports(source)

  if (
    /(?:\bipcMain|\belectron\.ipcMain)\.handle\s*\(/.test(source)
    && !isInsideDirectory(file, MAIN_IPC_DIR)
    && !ALLOWED_NON_IPC_HANDLER_FILES.has(file)
  ) {
    ipcBoundaryViolations.push(
      `${file}: ipcMain.handle must live in src/main/ipc/*IpcAdapter.ts.`
    )
  }

  if (
    isInsideDirectory(file, MAIN_SERVICES_DIR)
    && /\bregisterHandlers\s*\(\)\s*:\s*void\s*\{/.test(source)
    && !LEGACY_SERVICE_REGISTER_HANDLER_FILES.has(file)
  ) {
    serviceRegisterHandlerViolations.push(
      `${file}: Service.registerHandlers is legacy; add IPC handlers through src/main/ipc/*IpcAdapter.ts.`
    )
  }

  for (const specifier of imports) {
    for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
      if (specifier === forbiddenImport || specifier.startsWith(`${forbiddenImport}/`)) {
        forbiddenExternalImportViolations.push(`${file} -> ${specifier}: ${reason}`)
      }
    }

    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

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
  console.error('Service registerHandlers violations found:\n')
  for (const violation of serviceRegisterHandlerViolations) {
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

if (noTailwindStyleViolations.length) {
  console.error('No-Tailwind style violations found:\n')
  for (const violation of noTailwindStyleViolations) {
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
      !targetPath
      || targetPath.startsWith('http://')
      || targetPath.startsWith('https://')
      || targetPath.startsWith('mailto:')
    ) {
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
