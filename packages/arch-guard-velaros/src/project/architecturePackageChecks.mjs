// VelarOS project architecture checks.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

import {
  collectFilesIfExists,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import {
  collectInternalDependencyNames,
  collectPublicImportsFromPackageManifest,
  exportsReferenceSourceFiles,
  extractImports,
  findPackageNameForPath,
  getInternalPackageNameFromSpecifier,
  isForbiddenPackageImport,
  packageBuildCleansDist,
  packageManifestSupportsSpecifier,
} from './architectureImportUtils.mjs'
import {
  ELECTRON_VITE_CONFIG_FILE,
  MAIN_SOURCE_DIR,
  PACKAGE_JSON_PATH,
  PACKAGES_DIR,
  ROOT_DIR,
  SOURCE_EXTENSIONS,
} from './architecturePaths.mjs'
import {
  FORBIDDEN_EXTERNAL_IMPORTS,
  PACKAGE_README_REQUIRED_SECTIONS,
} from './architecturePolicies.mjs'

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

const EXTERNALIZED_PUBLIC_PACKAGE_NAMES = new Set(['@velaros-ai/arch-guard'])
// 外部包按最终所有者消费（当前链接本机 Platform 与 UI 仓）。契约从 node_modules 安装副本解析；
// 包源码纯度门归各独立仓自持，本仓不要求 sibling checkout。
const SIBLING_PACKAGE_REPOS = new Map([
  ['@velaros-ai/agent', 'VelarOS-Platform'],
  ['@velaros-ai/core', 'VelarOS-Platform'],
  ['@velaros-ai/kernel', 'VelarOS-Platform'],
  ['@velaros-ai/model', 'VelarOS-Platform'],
  ['@velaros-ai/script', 'VelarOS-Platform'],
  ['@velaros-ai/velaros', 'VelarOS-Platform'],
  ['@velaros-ai/ui', 'VelarOS-UI'],
])
const SIBLING_PACKAGE_NAMES = new Set(SIBLING_PACKAGE_REPOS.keys())
const PrivatePackageSpecifierPattern = /^\^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
// arch-guard 是**公开**包，住组织仓 VelarOS-AI/VelarOS-Arch-Guard，发在 npmjs；
// 而 `.npmrc` 把整个 `@velaros-ai` scope 路由到 GitHub Packages（Platform 的私有包在那儿）。
// npm/bun 的 registry 只能按 scope 配、**不能按单个包配**，所以这个 scope 事实上劈在两个
// registry 上，`^0.2.0` 这种 range 永远会被送去 GH Packages 然后 404。
// 版本 tag 的 github 引用绕开 registry：公开仓免鉴权、tag 可读、按 commit 锁定可复现。
// 允许它不是放松纪律——原来那条「必须是 npm range」的前提（npm 解析可用）在这个 scope 上不成立。
const PublicTaggedGitHubSpecifierPattern = /^github:[\w.-]+\/[\w.-]+#v\d+\.\d+\.\d+$/
const isAcceptableArchGuardSpecifier = (specifier) =>
  PrivatePackageSpecifierPattern.test(specifier) ||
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
// arch-guard 已独立发布公开 npm（2026-07-29 @velaros-ai/arch-guard）：spec 改判 semver range,
// github 40 位钉死时代结束;本地开发解析走 link 脚本。
// 任意外部化 @velaros 公共制品包（html-artifacts …）：须钉到 40 位公共仓提交。
const IMMUTABLE_EXTERNAL_PACKAGE_SPECIFIER = /^github:Error-Zhang\/VelarOS-[A-Za-z-]+#[0-9a-f]{40}$/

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
  const externalPackageManifestsByName = new Map()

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

  for (const packageName of EXTERNALIZED_PUBLIC_PACKAGE_NAMES) {
    const packageJsonFile = resolve(ROOT_DIR, 'node_modules', packageName, 'package.json')
    try {
      const packageManifest = JSON.parse(readFileSync(packageJsonFile, 'utf-8'))
      externalPackageManifestsByName.set(packageName, {
        directory: dirname(packageJsonFile),
        packageJsonFile,
        packageManifest,
        packageName,
      })
    } catch (error) {
      manifestSection.add(
        `${packageName}: externalized public package manifest is unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  // 独立私有包契约从 node_modules 安装副本解析。
  for (const [packageName, repoName] of SIBLING_PACKAGE_REPOS) {
    const packageJsonFile = resolve(ROOT_DIR, 'node_modules', packageName, 'package.json')
    try {
      const packageManifest = JSON.parse(readFileSync(packageJsonFile, 'utf-8'))
      externalPackageManifestsByName.set(packageName, {
        directory: dirname(packageJsonFile),
        packageJsonFile,
        packageManifest,
        packageName,
      })
    } catch (error) {
      manifestSection.add(
        `${packageName}: private package manifest is unavailable (run bun install with GitHub Packages access; owning repo ${repoName}): ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  return {
    externalPackageManifestsByName,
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

      for (const requiredSection of PACKAGE_README_REQUIRED_SECTIONS) {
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
      if (EXTERNALIZED_PUBLIC_PACKAGE_NAMES.has(internalDependency)) {
        const dependencySpecifier =
          packageManifest.dependencies?.[internalDependency] ??
          packageManifest.devDependencies?.[internalDependency] ??
          packageManifest.peerDependencies?.[internalDependency]
        if (!IMMUTABLE_EXTERNAL_PACKAGE_SPECIFIER.test(dependencySpecifier ?? '')) {
          manifestSection.add(
            `${relativePackageJsonFile}: ${internalDependency} must be pinned to a 40-character public repository commit.`
          )
        }
        continue
      }
      if (SIBLING_PACKAGE_NAMES.has(internalDependency)) {
        const repoName = SIBLING_PACKAGE_REPOS.get(internalDependency)
        const dependencySpecifier =
          packageManifest.dependencies?.[internalDependency] ??
          packageManifest.devDependencies?.[internalDependency] ??
          packageManifest.peerDependencies?.[internalDependency]
        if (!PrivatePackageSpecifierPattern.test(dependencySpecifier ?? '')) {
          manifestSection.add(
            `${relativePackageJsonFile}: ${internalDependency} must use a versioned private-registry range such as ^0.1.0 (owning repo ${repoName}).`
          )
        }
        continue
      }
      if (!packageContext.packageManifestsByName.has(internalDependency)) {
        manifestSection.add(
          `${relativePackageJsonFile}: declared internal dependency ${internalDependency} is not a local package.`
        )
        continue
      }
    }
  }
}

function getPackageContractEntry(packageContext, packageName) {
  return (
    packageContext.packageManifestsByName.get(packageName) ??
    packageContext.externalPackageManifestsByName.get(packageName)
  )
}

function checkPackageBuildAndDependencyDeclarations(report) {
  const manifestSection = report.section('Package manifests')

  for (const packageJsonFile of collectPackageJsonFiles()) {
    const packageJsonSource = readFileSync(packageJsonFile, 'utf-8')
    const packageManifest = JSON.parse(packageJsonSource)
    const publishesDist =
      Array.isArray(packageManifest.files) && packageManifest.files.includes('dist')
    const buildScript = packageManifest.scripts?.build ?? ''

    if (publishesDist && !packageBuildCleansDist(buildScript)) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: packages that publish dist must clean dist in their build script.`
      )
    }

    if (
      packageManifest.dependencies?.electron ||
      packageManifest.devDependencies?.electron ||
      packageManifest.peerDependencies?.electron
    ) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: Electron must not be declared by workspace packages; inject host capabilities instead.`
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
      if (!packageName || packageName === '@velaros-ai/core') {
        continue
      }

      const packageEntry = getPackageContractEntry(packageContext, packageName)
      if (!packageEntry) {
        mainSection.add(
          `${relativeMainFile} -> ${specifier}: main imports an unknown local package.`
        )
        continue
      }

      if (packageName.startsWith('@velaros/ui-')) {
        mainSection.add(
          `${relativeMainFile} -> ${specifier}: main must not import renderer UI packages.`
        )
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
        const internalPackageEntry = getPackageContractEntry(packageContext, internalPackageName)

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
          `${file} -> ${specifier}: publishable packages must not depend on Desktop app-private IPC or renderer aliases.`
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

  for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
    if (packageDependencyBuckets.some((bucket) => !!bucket[forbiddenImport])) {
      dependencySection.add(`${forbiddenImport}: ${reason}`)
    }
  }
}

function checkPackageBoundaries(_context, report) {
  const packageContext = readPackageManifests(report)

  checkProductionSourceMapPolicy(report)
  checkPackageManifestShape(packageContext, report)
  checkPackageBuildAndDependencyDeclarations(report)
  checkMainPackageImports(packageContext, report)
  checkPackageSourceImports(packageContext, report)
  checkRootDependencyPolicy(report)
}

export { checkPackageBoundaries }
