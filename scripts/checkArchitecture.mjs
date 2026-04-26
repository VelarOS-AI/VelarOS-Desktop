// 检查源码分层导入边界，并禁止 renderer 样式目录出现重名文件。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'

const ROOT_DIR = process.cwd()
const SRC_DIR = resolve(ROOT_DIR, 'src')
const RENDERER_ALIAS_DIR = resolve(ROOT_DIR, 'src/renderer/src')
const SHARED_ALIAS_DIR = resolve(ROOT_DIR, 'src/shared')
const RENDERER_STYLES_DIR = resolve(ROOT_DIR, 'src/renderer/src/styles')

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const STYLE_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less'])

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

function detectLayer(filePath) {
  if (filePath.includes('/src/shared/')) return 'shared'
  if (filePath.includes('/src/renderer/src/')) return 'renderer'
  if (filePath.includes('/src/preload/')) return 'preload'
  if (filePath.includes('/src/main/domain/')) return 'main-domain'
  if (filePath.includes('/src/main/services/')) return 'main-services'
  if (filePath.includes('/src/main/tools/')) return 'main-tools'
  if (filePath.includes('/src/main/storage/')) return 'main-storage'
  if (filePath.includes('/src/main/agent/')) return 'main-agent'
  if (filePath.includes('/src/main/interface/')) return 'main-interface'
  if (filePath.includes('/src/main/infrastructure/')) return 'main-infrastructure'
  if (filePath.includes('/src/main/')) return 'main-other'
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
    shared: new Set(['renderer', 'preload', 'main-domain', 'main-services', 'main-tools', 'main-storage', 'main-agent', 'main-interface', 'main-infrastructure', 'main-other']),
    renderer: new Set(['preload', 'main-domain', 'main-services', 'main-tools', 'main-storage', 'main-agent', 'main-interface', 'main-infrastructure', 'main-other']),
    preload: new Set(['renderer', 'main-domain', 'main-services', 'main-tools', 'main-storage', 'main-agent', 'main-interface', 'main-infrastructure', 'main-other']),
    'main-domain': new Set(['renderer', 'preload', 'main-services', 'main-tools']),
    'main-tools': new Set(['renderer', 'preload', 'main-storage']),
    'main-storage': new Set(['renderer', 'preload', 'main-services', 'main-tools']),
  }

  return rules[sourceLayer]?.has(targetLayer) ?? false
}

function extractImports(source) {
  const patterns = [
    /from\s+['"]([^'"]+)['"]/g,
    /import\s+['"]([^'"]+)['"]/g,
  ]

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

for (const file of files) {
  const sourceLayer = detectLayer(file)
  const imports = extractImports(readFileSync(file, 'utf-8'))

  for (const specifier of imports) {
    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

    const targetLayer = detectLayer(resolved)
    if (targetLayer === 'unknown') continue

    if (isForbiddenImport(sourceLayer, targetLayer)) {
      violations.push(`${file} -> ${specifier} (${sourceLayer} -> ${targetLayer})`)
    }
  }
}

if (violations.length) {
  console.error('Architecture boundary violations found:\n')
  for (const violation of violations) {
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

console.log('Architecture boundaries and renderer style filenames look good.')
