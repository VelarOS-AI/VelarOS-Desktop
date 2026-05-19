import { dirname, resolve } from 'node:path'

import { isInsideDirectory, normalizePathSeparators, stripCodeComments } from './architectureFileUtils.mjs'
import { RENDERER_ALIAS_DIR, SHARED_ALIAS_DIR } from './architecturePaths.mjs'

function getInternalPackageNameFromSpecifier(specifier) {
  const match = specifier.match(/^(@velaros\/[^/]+)(?:\/|$)/)
  return match?.[1] ?? null
}

function collectInternalDependencyNames(packageManifest) {
  const dependencySections = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]
  const dependencyNames = new Set()

  for (const sectionName of dependencySections) {
    const section = packageManifest[sectionName]
    if (!section || typeof section !== 'object') continue

    for (const dependencyName of Object.keys(section)) {
      if (dependencyName.startsWith('@velaros/')) {
        dependencyNames.add(dependencyName)
      }
    }
  }

  return dependencyNames
}

function exportsReferenceSourceFiles(exportsValue, conditionKey = null) {
  if (typeof exportsValue === 'string') {
    return conditionKey !== 'source' && (exportsValue.startsWith('./src') || exportsValue.includes('/src/'))
  }

  if (Array.isArray(exportsValue)) {
    return exportsValue.some((item) => exportsReferenceSourceFiles(item, conditionKey))
  }

  if (exportsValue && typeof exportsValue === 'object') {
    return Object.entries(exportsValue).some(([key, value]) =>
      exportsReferenceSourceFiles(value, key)
    )
  }

  return false
}

function exportKeyToPublicImport(packageName, exportKey) {
  if (exportKey === '.') {
    return packageName
  }

  if (exportKey.startsWith('./')) {
    return `${packageName}/${exportKey.slice(2)}`
  }

  return null
}

function getPackageExportKeys(packageManifest) {
  const exportsValue = packageManifest.exports

  if (!exportsValue) {
    return packageManifest.main ? ['.'] : []
  }

  if (typeof exportsValue === 'string' || Array.isArray(exportsValue)) {
    return ['.']
  }

  if (typeof exportsValue !== 'object') {
    return []
  }

  const keys = Object.keys(exportsValue)
  if (keys.some((key) => key.startsWith('.'))) {
    return keys
  }

  // Conditional exports object for the root entry.
  return ['.']
}

function collectPublicImportsFromPackageManifest(packageManifest) {
  return getPackageExportKeys(packageManifest)
    .map((exportKey) => exportKeyToPublicImport(packageManifest.name, exportKey))
    .filter(Boolean)
    .sort()
}

function exportKeyMatchesSpecifier(exportKey, subpathKey) {
  if (exportKey === subpathKey) {
    return true
  }

  if (!exportKey.includes('*')) {
    return false
  }

  const [prefix, suffix = ''] = exportKey.split('*')
  return subpathKey.startsWith(prefix) && subpathKey.endsWith(suffix)
}

function packageManifestSupportsSpecifier(packageManifest, specifier) {
  if (getInternalPackageNameFromSpecifier(specifier) !== packageManifest.name) {
    return false
  }

  if (specifier === packageManifest.name) {
    return getPackageExportKeys(packageManifest).includes('.') || Boolean(packageManifest.main)
  }

  const exportsValue = packageManifest.exports
  if (!exportsValue || typeof exportsValue !== 'object' || Array.isArray(exportsValue)) {
    return false
  }

  const subpathKey = `.${specifier.slice(packageManifest.name.length)}`
  return getPackageExportKeys(packageManifest).some((exportKey) =>
    exportKeyMatchesSpecifier(exportKey, subpathKey)
  )
}

function isForbiddenPackageImport(specifier) {
  return (
    specifier === '@shared' ||
    specifier.startsWith('@shared/') ||
    specifier === '@/' ||
    specifier.startsWith('@/') ||
    specifier === '@business' ||
    specifier.startsWith('@business/') ||
    specifier.startsWith('@business-styles/') ||
    specifier.startsWith('@components/') ||
    specifier.startsWith('@hooks/') ||
    specifier.startsWith('@features/') ||
    specifier.startsWith('@pages/') ||
    specifier.startsWith('@styles/') ||
    specifier.includes('/constants/ipc') ||
    specifier.includes('/ipc-contracts')
  )
}

function packageBuildCleansDist(buildScript) {
  return (
    /\brm\s+-rf\s+dist\b/.test(buildScript) ||
    /\b(?:bun|npm|pnpm|yarn)\s+run\s+clean\b/.test(buildScript)
  )
}

function findPackageNameForPath(filePath, packageRoots) {
  return packageRoots.find((packageRoot) => isInsideDirectory(filePath, packageRoot.directory))
    ?.packageName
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

  if (specifier === '@business') {
    return resolve(RENDERER_ALIAS_DIR, 'components/business')
  }

  if (specifier.startsWith('@business/')) {
    return resolve(RENDERER_ALIAS_DIR, 'components/business', specifier.slice('@business/'.length))
  }

  if (specifier.startsWith('@business-styles/')) {
    return resolve(
      RENDERER_ALIAS_DIR,
      'styles/components/business',
      specifier.slice('@business-styles/'.length)
    )
  }

  if (specifier === '@utils') {
    return resolve(RENDERER_ALIAS_DIR, 'utils')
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
  // 先剥注释——否则 JSDoc 里的 `import '@shared/foo'` 字面量会被误当成真 import。
  const codeOnly = stripCodeComments(source)
  const patterns = [/from\s+['"]([^'"]+)['"]/g, /import\s+['"]([^'"]+)['"]/g]

  const imports = []
  for (const pattern of patterns) {
    for (const match of codeOnly.matchAll(pattern)) {
      imports.push(match[1])
    }
  }

  return [...new Set(imports)]
}

export {
  collectInternalDependencyNames,
  collectPublicImportsFromPackageManifest,
  detectLayer,
  exportKeyMatchesSpecifier,
  exportsReferenceSourceFiles,
  extractImports,
  findPackageNameForPath,
  getInternalPackageNameFromSpecifier,
  getPackageExportKeys,
  isForbiddenImport,
  isForbiddenPackageImport,
  packageBuildCleansDist,
  packageManifestSupportsSpecifier,
  resolveImport,
}
