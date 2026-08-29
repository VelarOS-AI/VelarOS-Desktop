// VelarOS project architecture checks.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, resolve, sep } from 'node:path'

function findProjectRoot(startDir) {
  if (process.env.ARCH_GUARD_ROOT) return process.env.ARCH_GUARD_ROOT

  let currentDir = startDir

  while (true) {
    if (existsSync(resolve(currentDir, 'bun.lock')) && existsSync(resolve(currentDir, 'src'))) return currentDir

    const parentDir = dirname(currentDir)
    if (parentDir === currentDir) {
      throw new Error(`Unable to locate project root from ${startDir}`)
    }

    currentDir = parentDir
  }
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

function collectFilesIfExists(dir, allowedExtensions) {
  return existsSync(dir) ? collectFiles(dir, allowedExtensions) : []
}

function normalizePathSeparators(filePath) {
  return filePath.split(sep).join('/')
}

function isInsideDirectory(filePath, directoryPath) {
  const normalizedFile = normalizePathSeparators(filePath)
  const normalizedDirectory = normalizePathSeparators(directoryPath)
  return (
    normalizedFile === normalizedDirectory || normalizedFile.startsWith(`${normalizedDirectory}/`)
  )
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function kebabToPascalCase(value) {
  return value
    .split('-')
    .filter(Boolean)
    .map((segment) => `${segment[0]?.toUpperCase() ?? ''}${segment.slice(1)}`)
    .join('')
}

function stripCodeComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function formatShortList(items, limit = 30) {
  const visibleItems = items.slice(0, limit)
  const suffix = items.length > limit ? `\n  ... and ${items.length - limit} more` : ''

  return `${visibleItems.map((item) => `\n  - ${item}`).join('')}${suffix}`
}

function isLocalAbsoluteMarkdownLink(targetPath) {
  return isAbsolute(targetPath) || /^[a-zA-Z]:[\\/]/.test(targetPath)
}

function hasNamedExport(source, exportName) {
  const escapedName = escapeRegExp(exportName)

  return (
    new RegExp(
      `export\\s+(?:function|const|let|var|class|enum|interface|type)\\s+${escapedName}\\b`
    ).test(source) || new RegExp(`export\\s*\\{[^}]*\\b${escapedName}\\b[^}]*\\}`).test(source)
  )
}

function collectUiTokenNamesFromCssFile(filePath) {
  if (!existsSync(filePath)) return []

  return [...readFileSync(filePath, 'utf-8').matchAll(/(--ui-[\w-]+)\s*:/g)].map(
    (match) => match[1]
  )
}

function normalizeStyleFileName(filePath) {
  return basename(filePath).replace(/\.(module\.)?(css|scss|sass|less)$/, '')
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

export {
  collectFiles,
  collectFilesIfExists,
  collectUiTokenNamesFromCssFile,
  escapeRegExp,
  extractBusinessCatalogEntries,
  findProjectRoot,
  formatShortList,
  hasNamedExport,
  isInsideDirectory,
  isLocalAbsoluteMarkdownLink,
  kebabToPascalCase,
  normalizePathSeparators,
  normalizeStyleFileName,
  stripCodeComments,
}
