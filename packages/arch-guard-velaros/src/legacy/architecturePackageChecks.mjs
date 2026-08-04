import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

import {
  collectFilesIfExists,
  isInsideDirectory,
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
  AGENT_RUNTIME_DECOUPLED_PACKAGE_NAMES,
  AGENT_RUNTIME_DECOUPLED_PACKAGE_SOURCE_DIRS,
  AGENT_RUNTIME_SOURCE_DIR,
  CORE_INDEX_FILE,
  CORE_PACKAGE_JSON_FILE,
  ELECTRON_VITE_CONFIG_FILE,
  MAIN_SOURCE_DIR,
  PACKAGE_JSON_PATH,
  PACKAGES_DIR,
  RENDERER_ALIAS_DIR,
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

function collectPackageDistributionFiles() {
  if (!existsSync(PACKAGES_DIR)) return []

  return readdirSync(PACKAGES_DIR)
    .flatMap((entry) =>
      collectFilesIfExists(resolve(PACKAGES_DIR, entry, 'dist'), new Set(['.js', '.ts']))
    )
    .filter((filePath) => filePath.endsWith('.d.ts') || filePath.endsWith('.js'))
}

const EXTERNALIZED_PUBLIC_PACKAGE_NAMES = new Set([
  '@velaros-ai/arch-guard',
  // 外部 github 制品包（非 workspace 成员，但有自持 exports 契约）：conversation-ui 的 artifacts/
  // widget 沙箱经 @velaros-ai/html-artifacts 渲染，按已发布私有包契约解析。
  '@velaros-ai/html-artifacts',
])
// 外部包按最终所有者从 GitHub Packages 私有 registry 消费。契约从 node_modules 安装副本解析；
// 包源码纯度门归各独立仓自持，本仓不再要求 sibling checkout。
// P7(2026-07-29)合包后旧领域仓全部并入 VelarOS-Platform：agent-runtime/agent-protocol→agent、
// browser-*→browser、computer-*→computer、knowledge/memory-adapter-kernel→memory、
// model-runtime→model、conversation-ui→ui。子路径不再是独立包名，只留合包根名。
const SIBLING_PACKAGE_REPOS = new Map([
  ['@velaros-ai/agent', 'VelarOS-Platform'],
  ['@velaros-ai/agent-lab', 'VelarOS-Platform'],
  ['@velaros-ai/browser', 'VelarOS-Platform'],
  ['@velaros-ai/cli', 'VelarOS-Platform'],
  ['@velaros-ai/computer', 'VelarOS-Platform'],
  ['@velaros-ai/core', 'VelarOS-Platform'],
  ['@velaros-ai/memory', 'VelarOS-Platform'],
  ['@velaros-ai/model', 'VelarOS-Platform'],
  ['@velaros-ai/office', 'VelarOS-Platform'],
  ['@velaros-ai/system', 'VelarOS-Platform'],
  ['@velaros-ai/ui', 'VelarOS-Platform'],
  ['@velaros-ai/project', 'VelarOS-Platform'],
])
const SIBLING_PACKAGE_NAMES = new Set(SIBLING_PACKAGE_REPOS.keys())
const PrivatePackageSpecifierPattern = /^\^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
// arch-guard 是**公开**包，住个人仓 Error-Zhang/VelarOS-Arch-Guard，发在 npmjs；
// 而 `.npmrc` 把整个 `@velaros-ai` scope 路由到 GitHub Packages（Platform 的私有包在那儿）。
// npm/bun 的 registry 只能按 scope 配、**不能按单个包配**，所以这个 scope 事实上劈在两个
// registry 上，`^0.2.0` 这种 range 永远会被送去 GH Packages 然后 404。
// 版本 tag 的 github 引用绕开 registry：公开仓免鉴权、tag 可读、按 commit 锁定可复现。
// 允许它不是放松纪律——原来那条「必须是 npm range」的前提（npm 解析可用）在这个 scope 上不成立。
const PublicTaggedGitHubSpecifierPattern = /^github:[\w.-]+\/[\w.-]+#v\d+\.\d+\.\d+$/
const isAcceptableArchGuardSpecifier = (specifier) =>
  PrivatePackageSpecifierPattern.test(specifier) ||
  PublicTaggedGitHubSpecifierPattern.test(specifier)
const WORKSPACE_PACKAGE = '@velaros-ai/project'
const WORKSPACE_AGENT_EXPORT = '@velaros-ai/project/agent'
const OBSOLETE_WORKSPACE_AGENT_TOOLS_PACKAGE = '@velaros-ai/project-agent-tools'
const WORKSPACE_TOOL_COLLECTION_DIR = resolve(MAIN_SOURCE_DIR, 'tools/collections/development')
const AGENT_RUNTIME_CONCRETE_WORKSPACE_EXPORTS = new Set([
  'ProjectToolContextBuilder',
  'codingAnalysisTools',
  'codingExecuteTools',
  'codingGitTools',
  'codingProjectInspectTools',
  'codingSessionEditLogTools',
  'defineWorkspaceVelaTool',
  'ideRefactorTools',
  'runWithDirectory',
  'workspaceKernelTools',
  'wsTool',
])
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

    const allowsElectron = packageManifest.name === '@velaros-ai/browser'
    if (
      !allowsElectron &&
      (packageManifest.dependencies?.electron ||
        packageManifest.devDependencies?.electron ||
        packageManifest.peerDependencies?.electron)
    ) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: Electron must not be declared by publishable packages outside @velaros-ai/browser; inject host capabilities instead.`
      )
    }

    if (
      AGENT_RUNTIME_DECOUPLED_PACKAGE_NAMES.has(packageManifest.name) &&
      (packageManifest.dependencies?.['@velaros-ai/agent'] ||
        packageManifest.devDependencies?.['@velaros-ai/agent'] ||
        packageManifest.peerDependencies?.['@velaros-ai/agent'])
    ) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: standalone tool/domain packages must not declare @velaros-ai/agent; main composes packages with the runtime.`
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

function collectNamedImports(source, packageName) {
  const importedNames = new Set()
  const escapedPackageName = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const namedImportPattern = new RegExp(
    `(?:import|export)\\s+(?:type\\s+)?\\{([^}]*)\\}\\s+from\\s+['"]${escapedPackageName}['"]`,
    'g'
  )

  for (const match of stripCodeComments(source).matchAll(namedImportPattern)) {
    for (const importedBinding of match[1].split(',')) {
      const importedName = importedBinding
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        .trim()
      if (importedName) importedNames.add(importedName)
    }
  }

  return importedNames
}

function checkWorkspaceAgentToolsBoundary(report) {
  const boundarySection = report.section('Workspace Agent tools boundary')

  for (const file of collectFilesIfExists(WORKSPACE_TOOL_COLLECTION_DIR, SOURCE_EXTENSIONS)) {
    const source = readFileSync(file, 'utf-8')
    const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))

    for (const specifier of extractImports(source)) {
      if (
        specifier === '@velaros-ai/agent' ||
        specifier.startsWith('@velaros-ai/agent/')
      ) {
        boundarySection.add(
          `${relativeFile} -> ${specifier}: concrete Workspace tool collections must import ${WORKSPACE_AGENT_EXPORT}, not Agent Runtime.`
        )
      }
    }
  }

  for (const file of collectFilesIfExists(MAIN_SOURCE_DIR, SOURCE_EXTENSIONS)) {
    const source = readFileSync(file, 'utf-8')
    const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))
    const concreteImports = [...collectNamedImports(source, '@velaros-ai/agent')].filter(
      (importedName) => AGENT_RUNTIME_CONCRETE_WORKSPACE_EXPORTS.has(importedName)
    )

    if (concreteImports.length) {
      boundarySection.add(
        `${relativeFile}: Agent Runtime must not supply concrete Workspace tools (${concreteImports.join(', ')}); import them from ${WORKSPACE_AGENT_EXPORT}.`
      )
    }
  }

  for (const file of collectFilesIfExists(RENDERER_ALIAS_DIR, SOURCE_EXTENSIONS)) {
    const source = readFileSync(file, 'utf-8')
    const relativeFile = normalizePathSeparators(relative(ROOT_DIR, file))

    for (const specifier of extractImports(source)) {
      if (
        specifier === WORKSPACE_AGENT_EXPORT ||
        specifier.startsWith(`${WORKSPACE_AGENT_EXPORT}/`)
      ) {
        boundarySection.add(
          `${relativeFile} -> ${specifier}: renderer must not import main-process Workspace Agent tools.`
        )
      }
    }
  }

  for (const entryFile of [
    resolve(AGENT_RUNTIME_SOURCE_DIR, 'index.js'),
    resolve(AGENT_RUNTIME_SOURCE_DIR, 'index.d.ts'),
  ]) {
    if (!existsSync(entryFile)) continue

    const publicEntrySource = stripCodeComments(readFileSync(entryFile, 'utf-8'))
    const leakedExports = [...AGENT_RUNTIME_CONCRETE_WORKSPACE_EXPORTS].filter((exportName) =>
      new RegExp(`\\b${exportName}\\b`).test(publicEntrySource)
    )

    if (leakedExports.length) {
      boundarySection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, entryFile))}: Agent Runtime public entry must not provide concrete Workspace tools (${leakedExports.join(', ')}).`
      )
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
  const agentRuntimeSystemFiles = collectFilesIfExists(
    resolve(AGENT_RUNTIME_SOURCE_DIR, 'system'),
    SOURCE_EXTENSIONS
  )

  for (const filePath of agentRuntimeSystemFiles) {
    sourceSection.add(
      `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: system-domain logic belongs in apps/desktop/src/main/system or a dedicated system package, not @velaros-ai/agent.`
    )
  }

  for (const file of collectPackageSourceFiles()) {
    const source = readFileSync(file, 'utf-8')
    const codeSource = stripCodeComments(source)
    const sourcePackageName = findPackageNameForPath(file, packageSourceRoots)
    const isAgentRuntimeDecoupledPackageSource = AGENT_RUNTIME_DECOUPLED_PACKAGE_SOURCE_DIRS.some(
      (directoryPath) => isInsideDirectory(file, directoryPath)
    )

    if (isInsideDirectory(file, AGENT_RUNTIME_SOURCE_DIR)) {
      const relativeAgentRuntimePath = normalizePathSeparators(
        relative(AGENT_RUNTIME_SOURCE_DIR, file)
      )

      if (
        relativeAgentRuntimePath === 'chat/stream.ts' ||
        relativeAgentRuntimePath === 'chat/snapshots.ts'
      ) {
        sourceSection.add(
          `${file}: Desktop chat stream transport/cache belongs in apps/desktop/src/main/chat, not @velaros-ai/agent.`
        )
      }

      if (
        relativeAgentRuntimePath.startsWith('config/') ||
        relativeAgentRuntimePath === 'config.ts'
      ) {
        sourceSection.add(
          `${file}: Desktop settings schema/normalization belongs in apps/desktop/src/main/config, not @velaros-ai/agent.`
        )
      }

      if (
        relativeAgentRuntimePath.startsWith('memory/') ||
        relativeAgentRuntimePath.startsWith('knowledge/')
      ) {
        sourceSection.add(
          `${file}: memory/knowledge chunking, query, and indexing helpers belong in @velaros-ai/memory, not @velaros-ai/agent.`
        )
      }

      if (/\bwebContents\b|\bBrowserWindow\b/.test(codeSource)) {
        sourceSection.add(
          `${file}: @velaros-ai/agent must stay host-agnostic; inject runtime events and keep window transport in the Desktop app.`
        )
      }
    }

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

      if (
        isAgentRuntimeDecoupledPackageSource &&
        (specifier === '@velaros-ai/agent' ||
          specifier.startsWith('@velaros-ai/agent/'))
      ) {
        sourceSection.add(
          `${file} -> ${specifier}: standalone tool/domain packages must not depend on @velaros-ai/agent; put shared contracts in @velaros-ai/core and runtime composition in src/main.`
        )
      }

      if (isForbiddenPackageImport(specifier)) {
        sourceSection.add(
          `${file} -> ${specifier}: publishable packages must not depend on Desktop app-private IPC or renderer aliases.`
        )
      }

      if (
        specifier === 'electron' &&
        !isInsideDirectory(file, resolve(PACKAGES_DIR, 'browser-runtime/src'))
      ) {
        sourceSection.add(
          `${file} -> electron: Electron APIs in publishable packages must be host-injected unless the package is the Electron browser runtime.`
        )
      }
    }
  }
}

function checkPublishedPackageArtifacts(packageContext, report) {
  const distSection = report.section('Published package artifacts')
  const packageDistRoots = packageContext.packageManifestEntries
    .map((packageEntry) => ({
      directory: resolve(packageEntry.directory, 'dist'),
      packageName: packageEntry.packageName,
    }))
    .filter((packageRoot) => existsSync(packageRoot.directory))
  // Kernel 源码质量门已由独立仓自持；Desktop 读取实际安装的发布产物。
  const corePackageSource = existsSync(CORE_PACKAGE_JSON_FILE)
    ? readFileSync(CORE_PACKAGE_JSON_FILE, 'utf-8')
    : ''
  const coreIndexSource = existsSync(CORE_INDEX_FILE)
    ? stripCodeComments(readFileSync(CORE_INDEX_FILE, 'utf-8'))
    : ''
  const KERNEL_CORE_SRC = resolve(ROOT_DIR, 'node_modules/@velaros-ai/core/dist')
  const coreIpcSourceFiles = [
    resolve(KERNEL_CORE_SRC, 'constants/ipc.ts'),
    resolve(KERNEL_CORE_SRC, 'ipc-contracts.ts'),
  ]
  const coreAppPrivateSourceFiles = [
    resolve(KERNEL_CORE_SRC, 'constants/brandIcon.ts'),
    resolve(KERNEL_CORE_SRC, 'constants/defaultEditor.ts'),
    resolve(KERNEL_CORE_SRC, 'constants/toolRendering.ts'),
    resolve(KERNEL_CORE_SRC, 'constants/workspaceAgentSignals.ts'),
    resolve(KERNEL_CORE_SRC, 'workbenchLanguageServices.ts'),
  ]

  for (const filePath of coreIpcSourceFiles) {
    if (existsSync(filePath)) {
      distSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: Desktop IPC contracts must live in apps/desktop/src/shared, not @velaros-ai/core.`
      )
    }
  }

  for (const filePath of coreAppPrivateSourceFiles) {
    if (existsSync(filePath)) {
      distSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: Desktop app assets must live in apps/desktop/src/shared or renderer assets, not @velaros-ai/core.`
      )
    }
  }

  if (corePackageSource.includes('ipc-contracts') || coreIndexSource.includes('ipc-contracts')) {
    distSection.add(
      'packages/core must not export Desktop IPC contracts; keep them app-private in src/shared.'
    )
  }

  for (const filePath of collectPackageDistributionFiles()) {
    const relativePath = normalizePathSeparators(relative(ROOT_DIR, filePath))
    const source = readFileSync(filePath, 'utf-8')
    const distPackageName = findPackageNameForPath(filePath, packageDistRoots)

    if (
      relativePath.startsWith('packages/core/dist/constants/ipc.') ||
      relativePath.startsWith('packages/core/dist/ipc-contracts.') ||
      relativePath.startsWith('packages/core/dist/constants/brandIcon.') ||
      relativePath.startsWith('packages/core/dist/constants/defaultEditor.') ||
      relativePath.startsWith('packages/core/dist/constants/toolRendering.') ||
      relativePath.startsWith('packages/core/dist/constants/workspaceAgentSignals.') ||
      relativePath.startsWith('packages/core/dist/workbenchLanguageServices.')
    ) {
      distSection.add(
        `${relativePath}: stale Desktop app-private publish artifact must be removed from @velaros-ai/core dist.`
      )
    }

    if (
      relativePath.startsWith('packages/agent-runtime/dist/chat/stream.') ||
      relativePath.startsWith('packages/agent-runtime/dist/chat/snapshots.')
    ) {
      distSection.add(
        `${relativePath}: Desktop chat stream transport/cache must not be published from @velaros-ai/agent.`
      )
    }

    if (relativePath.startsWith('packages/agent-runtime/dist/config/')) {
      distSection.add(
        `${relativePath}: Desktop settings schema/normalization must not be published from @velaros-ai/agent.`
      )
    }

    if (
      relativePath.startsWith('packages/agent-runtime/dist/memory/') ||
      relativePath.startsWith('packages/agent-runtime/dist/knowledge/')
    ) {
      distSection.add(
        `${relativePath}: memory/knowledge domain helpers must not be published from @velaros-ai/agent.`
      )
    }

    if (relativePath.startsWith('packages/agent-runtime/dist/system/')) {
      distSection.add(
        `${relativePath}: system-domain logic must not be published from @velaros-ai/agent.`
      )
    }

    for (const specifier of extractImports(source)) {
      const internalPackageName = getInternalPackageNameFromSpecifier(specifier)
      if (internalPackageName) {
        const internalPackageEntry = getPackageContractEntry(packageContext, internalPackageName)

        if (!internalPackageEntry) {
          distSection.add(
            `${relativePath} -> ${specifier}: package ${internalPackageName} has no resolvable contract.`
          )
        } else if (
          !packageManifestSupportsSpecifier(internalPackageEntry.packageManifest, specifier)
        ) {
          distSection.add(
            `${relativePath} -> ${specifier}: published import must be exposed by ${internalPackageName} package.json exports.`
          )
        }

        const declaredInternalDependencies =
          distPackageName && internalPackageName !== distPackageName
            ? (packageContext.packageDeclaredInternalDependenciesByName.get(distPackageName) ??
              new Set())
            : null
        if (
          declaredInternalDependencies &&
          !declaredInternalDependencies.has(internalPackageName)
        ) {
          distSection.add(
            `${relativePath} -> ${specifier}: ${distPackageName} publishes an import of ${internalPackageName} but does not declare it in package.json.`
          )
        }
      }

      if (
        (relativePath.startsWith('packages/browser-tools/dist/') ||
          relativePath.startsWith('packages/system/dist/')) &&
        (specifier === '@velaros-ai/agent' ||
          specifier.startsWith('@velaros-ai/agent/'))
      ) {
        distSection.add(
          `${relativePath} -> ${specifier}: standalone package dist must not reference @velaros-ai/agent.`
        )
      }

      if (isForbiddenPackageImport(specifier)) {
        distSection.add(
          `${relativePath} -> ${specifier}: publishable package dist must not reference Desktop app-private IPC or renderer aliases.`
        )
      }

      if (specifier === 'electron' && !relativePath.startsWith('packages/browser-runtime/dist/')) {
        distSection.add(
          `${relativePath} -> electron: publishable package dist must not import Electron outside @velaros-ai/browser.`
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

  const workspaceSpecifier = packageJson.dependencies?.[WORKSPACE_PACKAGE]
  if (!PrivatePackageSpecifierPattern.test(workspaceSpecifier ?? '')) {
    dependencySection.add(
      `${WORKSPACE_PACKAGE}: root dependency must use a versioned private-registry range such as ^1.2.0.`
    )
  }
  if (packageJson.dependencies?.[OBSOLETE_WORKSPACE_AGENT_TOOLS_PACKAGE]) {
    dependencySection.add(
      `${OBSOLETE_WORKSPACE_AGENT_TOOLS_PACKAGE}: obsolete second Workspace package must not be installed.`
    )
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
  checkWorkspaceAgentToolsBoundary(report)
  checkPackageSourceImports(packageContext, report)
  checkPublishedPackageArtifacts(packageContext, report)
  checkRootDependencyPolicy(report)
}

export { checkPackageBoundaries }
