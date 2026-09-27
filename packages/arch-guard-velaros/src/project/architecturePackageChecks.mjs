// 可发布包边界检查：本仓 packages/* 的清单形状、包间导入走 exports、根依赖策略与生产 source map 开关。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

// policies.ts 编译到 dist/policies.js，与 dist/project/ 下的检查同级发布；Bun 直接跑源码时解析到 .ts。
import { VelarosForbiddenImports, VelarosPackageReadmeRequiredSections } from '../policies.js'

import {
  collectFilesIfExists,
  isInsideDirectory,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import { extractImports } from './architectureImportUtils.mjs'
import {
  ELECTRON_VITE_CONFIG_FILE,
  MAIN_SOURCE_DIR,
  PACKAGE_JSON_PATH,
  PACKAGES_DIR,
  ROOT_DIR,
  SOURCE_EXTENSIONS,
} from './architecturePaths.mjs'

const VersionedRangeSpecifierPattern = /^\^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
// arch-guard 是**公开**包，住组织仓 VelarOS-AI/VelarOS-Arch-Guard，发在 npmjs；
// 而 `.npmrc` 把整个 `@velaros-ai` scope 路由到 GitHub Packages（Platform 的私有包在那儿）。
// npm/bun 的 registry 只能按 scope 配、**不能按单个包配**，所以这个 scope 事实上劈在两个
// registry 上，`^0.2.0` 这种 range 永远会被送去 GH Packages 然后 404。
// 版本 tag 的 github 引用绕开 registry：公开仓免鉴权、tag 可读、按 commit 锁定可复现。
// 允许它不是放松纪律——原来那条「必须是 npm range」的前提（npm 解析可用）在这个 scope 上不成立。
const PublicTaggedGitHubSpecifierPattern = /^github:[\w.-]+\/[\w.-]+#v\d+\.\d+\.\d+$/
const isAcceptableArchGuardSpecifier = (specifier) =>
  VersionedRangeSpecifierPattern.test(specifier) ||
  PublicTaggedGitHubSpecifierPattern.test(specifier)
// 已按职责并入当前 Platform 包或删除的旧能力包；Desktop 直接链接当前 Platform，不再单独安装。
const RETIRED_PLATFORM_PACKAGES = [
  '@velaros-ai/browser',
  '@velaros-ai/computer',
  '@velaros-ai/html-artifacts',
  '@velaros-ai/memory',
  '@velaros-ai/office',
  '@velaros-ai/project',
  '@velaros-ai/project-agent-tools',
  '@velaros-ai/surface-protocol',
  '@velaros-ai/system',
]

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
  if (typeof exportsValue === 'string')
    return (
      conditionKey !== 'source' &&
      (exportsValue.startsWith('./src') || exportsValue.includes('/src/'))
    )

  if (Array.isArray(exportsValue))
    return exportsValue.some((item) => exportsReferenceSourceFiles(item, conditionKey))

  if (exportsValue && typeof exportsValue === 'object')
    return Object.entries(exportsValue).some(([key, value]) =>
      exportsReferenceSourceFiles(value, key)
    )

  return false
}

function getPackageExportKeys(packageManifest) {
  const exportsValue = packageManifest.exports

  if (!exportsValue) return packageManifest.main ? ['.'] : []

  if (typeof exportsValue === 'string' || Array.isArray(exportsValue)) return ['.']

  if (typeof exportsValue !== 'object') return []

  const keys = Object.keys(exportsValue)
  if (keys.some((key) => key.startsWith('.'))) return keys

  // 条件导出对象只描述根入口。
  return ['.']
}

function exportKeyToPublicImport(packageName, exportKey) {
  if (exportKey === '.') return packageName

  if (exportKey.startsWith('./')) return `${packageName}/${exportKey.slice(2)}`

  return null
}

function collectPublicImportsFromPackageManifest(packageManifest) {
  return getPackageExportKeys(packageManifest)
    .map((exportKey) => exportKeyToPublicImport(packageManifest.name, exportKey))
    .filter(Boolean)
    .sort()
}

function exportKeyMatchesSpecifier(exportKey, subpathKey) {
  if (exportKey === subpathKey) return true

  if (!exportKey.includes('*')) return false

  const [prefix, suffix = ''] = exportKey.split('*')
  return subpathKey.startsWith(prefix) && subpathKey.endsWith(suffix)
}

function packageManifestSupportsSpecifier(packageManifest, specifier) {
  if (getInternalPackageNameFromSpecifier(specifier) !== packageManifest.name) return false

  if (specifier === packageManifest.name)
    return getPackageExportKeys(packageManifest).includes('.') || Boolean(packageManifest.main)

  const exportsValue = packageManifest.exports
  if (!exportsValue || typeof exportsValue !== 'object' || Array.isArray(exportsValue)) return false

  const subpathKey = `.${specifier.slice(packageManifest.name.length)}`
  return getPackageExportKeys(packageManifest).some((exportKey) =>
    exportKeyMatchesSpecifier(exportKey, subpathKey)
  )
}

/** 包源码不得借用 Desktop 应用的 shared / renderer 别名。 */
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
    specifier.startsWith('@styles/')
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

function collectPackageJsonFiles() {
  if (!existsSync(PACKAGES_DIR)) return []

  return readdirSync(PACKAGES_DIR)
    .map((entry) => resolve(PACKAGES_DIR, entry, 'package.json'))
    .filter((filePath) => existsSync(filePath))
}

function collectPackageSourceFiles() {
  if (!existsSync(PACKAGES_DIR)) return []

  return readdirSync(PACKAGES_DIR).flatMap((entry) =>
    collectFilesIfExists(resolve(PACKAGES_DIR, entry, 'src'), SOURCE_EXTENSIONS)
  )
}

function checkProductionSourceMapPolicy(report) {
  const buildSection = report.section('Build configuration')
  const relativeConfigPath = normalizePathSeparators(relative(ROOT_DIR, ELECTRON_VITE_CONFIG_FILE))

  if (!existsSync(ELECTRON_VITE_CONFIG_FILE)) {
    buildSection.add(`${relativeConfigPath}: Electron Vite config must exist.`)
    return
  }

  const configSource = stripCodeComments(readFileSync(ELECTRON_VITE_CONFIG_FILE, 'utf-8'))

  const enableSourceMapsMatch = configSource.match(/^\s*const\s+enableSourceMaps\s*=\s*(.+)$/m)
  if (!enableSourceMapsMatch || !enableSourceMapsMatch[1].includes("mode !== 'production'")) {
    buildSection.add(
      `${relativeConfigPath}: production sourcemaps are forbidden; keep enableSourceMaps gated by mode !== 'production'.`
    )
  }

  for (const match of configSource.matchAll(/\bsource[Mm]ap\s*:\s*([^,\n}]+)/g)) {
    const sourceMapValue = match[1].trim()

    if (sourceMapValue !== 'enableSourceMaps' && sourceMapValue !== 'false') {
      buildSection.add(
        `${relativeConfigPath}: source map build options must use enableSourceMaps or false, got ${sourceMapValue}.`
      )
    }
  }
}

function readPackageManifests(report) {
  const manifestSection = report.section('Package manifests')
  const packageManifestEntries = []
  const packageManifestsByName = new Map()
  const packageDeclaredInternalDependenciesByName = new Map()

  for (const packageJsonFile of collectPackageJsonFiles()) {
    try {
      const packageManifest = JSON.parse(readFileSync(packageJsonFile, 'utf-8'))
      const packageDirectory = dirname(packageJsonFile)
      const directoryName = basename(packageDirectory)
      const packageName = packageManifest.name

      if (!packageName) {
        manifestSection.add(
          `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: package.json must declare a package name.`
        )
        continue
      }

      const packageEntry = {
        directory: packageDirectory,
        directoryName,
        packageJsonFile,
        packageName,
        packageManifest,
      }
      packageManifestEntries.push(packageEntry)

      if (packageManifestsByName.has(packageName)) {
        manifestSection.add(`${packageName}: duplicate package name in packages/.`)
      } else {
        packageManifestsByName.set(packageName, packageEntry)
      }

      packageDeclaredInternalDependenciesByName.set(
        packageName,
        collectInternalDependencyNames(packageManifest)
      )
    } catch (error) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: unable to parse package manifest: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  return {
    packageDeclaredInternalDependenciesByName,
    packageManifestEntries,
    packageManifestsByName,
  }
}

function checkPackageManifestShape(packageContext, report) {
  const manifestSection = report.section('Package manifests')

  for (const packageEntry of packageContext.packageManifestEntries) {
    const { directory, packageJsonFile, packageManifest, packageName } = packageEntry
    const relativePackageJsonFile = normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))
    const readmeFile = resolve(directory, 'README.md')
    const publicImports = collectPublicImportsFromPackageManifest(packageManifest)

    if (
      typeof packageManifest.description !== 'string' ||
      packageManifest.description.trim().length < 20
    ) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must have a clear npm description.`
      )
    }

    if (!Array.isArray(packageManifest.files) || !packageManifest.files.includes('dist')) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must include dist in package files.`
      )
    }

    if (!Array.isArray(packageManifest.files) || !packageManifest.files.includes('README.md')) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must include README.md in package files.`
      )
    }

    if (packageManifest.main !== './dist/index.js') {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must expose ./dist/index.js as main.`
      )
    }

    if (packageManifest.types !== './dist/index.d.ts') {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must expose ./dist/index.d.ts as types.`
      )
    }

    if (!packageManifest.scripts?.build) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must define a build script.`
      )
    }

    if (!packageManifest.scripts?.prepack) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must build during prepack.`
      )
    }

    if (exportsReferenceSourceFiles(packageManifest.exports)) {
      manifestSection.add(
        `${relativePackageJsonFile}: package exports must point at dist artifacts, not src files.`
      )
    }

    if (!publicImports.length) {
      manifestSection.add(
        `${relativePackageJsonFile}: publishable packages must define package.json exports.`
      )
    }

    if (!existsSync(readmeFile)) {
      manifestSection.add(
        `${packageName}: every publishable package must have a README.md documenting its responsibility and imports.`
      )
    } else {
      const readmeSource = readFileSync(readmeFile, 'utf-8')

      if (!readmeSource.includes(`# ${packageName}`)) {
        manifestSection.add(`${readmeFile}: README title must match ${packageName}.`)
      }

      for (const requiredSection of VelarosPackageReadmeRequiredSections) {
        if (!readmeSource.includes(requiredSection)) {
          manifestSection.add(`${readmeFile}: README must include ${requiredSection}.`)
        }
      }

      for (const publicImport of publicImports) {
        if (!readmeSource.includes(publicImport)) {
          manifestSection.add(
            `${readmeFile}: README must document package.json export ${publicImport}.`
          )
        }
      }
    }

    const declaredInternalDependencies =
      packageContext.packageDeclaredInternalDependenciesByName.get(packageName) ?? new Set()

    for (const internalDependency of declaredInternalDependencies) {
      if (!packageContext.packageManifestsByName.has(internalDependency)) {
        manifestSection.add(
          `${relativePackageJsonFile}: declared internal dependency ${internalDependency} is not a local package.`
        )
      }
    }
  }
}

function checkPackageBuildAndDependencyDeclarations(packageContext, report) {
  const manifestSection = report.section('Package manifests')

  for (const { packageJsonFile, packageManifest } of packageContext.packageManifestEntries) {
    const relativePackageJsonFile = normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))
    const publishesDist =
      Array.isArray(packageManifest.files) && packageManifest.files.includes('dist')
    const buildScript = packageManifest.scripts?.build ?? ''

    if (publishesDist && !packageBuildCleansDist(buildScript)) {
      manifestSection.add(
        `${relativePackageJsonFile}: packages that publish dist must clean dist in their build script.`
      )
    }

    if (
      packageManifest.dependencies?.electron ||
      packageManifest.devDependencies?.electron ||
      packageManifest.peerDependencies?.electron
    ) {
      manifestSection.add(
        `${relativePackageJsonFile}: Electron must not be declared by workspace packages; inject host capabilities instead.`
      )
    }
  }
}

function checkMainPackageImports(packageContext, report) {
  const mainSection = report.section('Main process package imports')

  for (const file of collectFilesIfExists(MAIN_SOURCE_DIR, SOURCE_EXTENSIONS)) {
    const relativeMainFile = normalizePathSeparators(relative(ROOT_DIR, file))
    const source = readFileSync(file, 'utf-8')

    for (const specifier of extractImports(source)) {
      const packageName = getInternalPackageNameFromSpecifier(specifier)
      if (!packageName) continue

      const packageEntry = packageContext.packageManifestsByName.get(packageName)
      if (!packageEntry) {
        mainSection.add(
          `${relativeMainFile} -> ${specifier}: main imports an unknown local package.`
        )
        continue
      }

      if (!packageManifestSupportsSpecifier(packageEntry.packageManifest, specifier)) {
        mainSection.add(
          `${relativeMainFile} -> ${specifier}: main must import packages through package.json exports.`
        )
      }
    }
  }
}

function checkPackageSourceImports(packageContext, report) {
  const sourceSection = report.section('Package source imports')
  const packageSourceRoots = packageContext.packageManifestEntries
    .map((packageEntry) => ({
      directory: resolve(packageEntry.directory, 'src'),
      packageName: packageEntry.packageName,
    }))
    .filter((packageRoot) => existsSync(packageRoot.directory))

  for (const file of collectPackageSourceFiles()) {
    const source = readFileSync(file, 'utf-8')
    const sourcePackageName = findPackageNameForPath(file, packageSourceRoots)

    for (const specifier of extractImports(source)) {
      const internalPackageName = getInternalPackageNameFromSpecifier(specifier)
      if (internalPackageName) {
        const internalPackageEntry = packageContext.packageManifestsByName.get(internalPackageName)

        if (!internalPackageEntry) {
          sourceSection.add(
            `${file} -> ${specifier}: package ${internalPackageName} has no resolvable contract.`
          )
        } else if (
          !packageManifestSupportsSpecifier(internalPackageEntry.packageManifest, specifier)
        ) {
          sourceSection.add(
            `${file} -> ${specifier}: import must be exposed by ${internalPackageName} package.json exports.`
          )
        }

        const declaredInternalDependencies =
          sourcePackageName && internalPackageName !== sourcePackageName
            ? (packageContext.packageDeclaredInternalDependenciesByName.get(sourcePackageName) ??
              new Set())
            : null
        if (
          declaredInternalDependencies &&
          !declaredInternalDependencies.has(internalPackageName)
        ) {
          sourceSection.add(
            `${file} -> ${specifier}: ${sourcePackageName} imports ${internalPackageName} but does not declare it in package.json.`
          )
        }
      }

      if (isForbiddenPackageImport(specifier)) {
        sourceSection.add(
          `${file} -> ${specifier}: publishable packages must not depend on Desktop renderer or shared aliases.`
        )
      }

      if (specifier === 'electron') {
        sourceSection.add(
          `${file} -> electron: Electron APIs in workspace packages must be host-injected.`
        )
      }
    }
  }
}

function checkRootDependencyPolicy(report) {
  const dependencySection = report.section('Root dependency policy')
  const packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf-8'))
  const packageDependencyBuckets = [
    packageJson.dependencies ?? {},
    packageJson.devDependencies ?? {},
    packageJson.optionalDependencies ?? {},
    packageJson.peerDependencies ?? {},
  ]

  const archGuardSpecifier = packageJson.devDependencies?.['@velaros-ai/arch-guard']
  if (!isAcceptableArchGuardSpecifier(archGuardSpecifier ?? '')) {
    dependencySection.add(
      '@velaros-ai/arch-guard: root devDependency must be a versioned npm range (^0.2.0) or a version-tagged public GitHub ref (github:owner/repo#v0.2.0).'
    )
  }

  for (const packageName of RETIRED_PLATFORM_PACKAGES) {
    if (packageDependencyBuckets.some((bucket) => !!bucket[packageName])) {
      dependencySection.add(
        `${packageName}: retired Platform package must not be installed; its capabilities live in the current Platform packages.`
      )
    }
  }

  for (const [forbiddenImport, reason] of Object.entries(VelarosForbiddenImports)) {
    if (packageDependencyBuckets.some((bucket) => !!bucket[forbiddenImport])) {
      dependencySection.add(`${forbiddenImport}: ${reason}`)
    }
  }
}

function checkPackageBoundaries(_context, report) {
  const packageContext = readPackageManifests(report)

  checkProductionSourceMapPolicy(report)
  checkPackageManifestShape(packageContext, report)
  checkPackageBuildAndDependencyDeclarations(packageContext, report)
  checkMainPackageImports(packageContext, report)
  checkPackageSourceImports(packageContext, report)
  checkRootDependencyPolicy(report)
}

export { checkPackageBoundaries }
