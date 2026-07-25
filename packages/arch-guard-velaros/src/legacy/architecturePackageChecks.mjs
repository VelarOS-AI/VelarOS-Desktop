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

const ROOT_PACKAGE_SCRIPT_CONTRACT = new Map([
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['postinstall', 'electron-rebuild -f -w better-sqlite3'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/dev/devFast.mjs'],
  ['build', 'bun run check && electron-vite build'],
  ['release', 'node scripts/package-scripts/run.mjs release:one-click'],
  [
    // check:schemas 已整链退役(2026-07-24 B2):browser 防线归 velaros-browser,kernel 防线归 velaros-kernel。
    'check',
    'node scripts/package-scripts/run.mjs check:component-library && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:scripts && node scripts/package-scripts/run.mjs check:migrations && node scripts/package-scripts/run.mjs check:memory-anchors && node scripts/package-scripts/run.mjs check:memory-storage && bun run lint && bun run typecheck',
  ],
  ['lint', 'eslint . --max-warnings=0'],
  [
    'typecheck',
    'node scripts/package-scripts/run.mjs typecheck:node && node scripts/package-scripts/run.mjs typecheck:web',
  ],
  ['format', 'prettier --write .'],
])

const EXTERNALIZED_PUBLIC_PACKAGE_NAMES = new Set([
  '@velaros/arch-guard',
  // 外部 github 制品包（非 workspace 成员，但有自持 exports 契约）：conversation-ui 的 artifacts/
  // widget 沙箱经 @velaros/html-artifacts 渲染，随 renderer 收官 pass-2 入包后需按 externalized 契约解析。
  '@velaros/html-artifacts',
])
// kernel 簇十包已拆至 sibling 仓 velaros-kernel（2026-07-24 K2 单源硬切），ui 簇两包拆至
// velaros-ui、browser 簇四包拆至 velaros-browser（2026-07-24 U2/B2 同判），本仓经 file: 协议消费。
// 契约（exports 面）从 node_modules 安装副本解析；包源码纯度门归各 sibling 仓自持，本仓不再扫其 src。
const SIBLING_PACKAGE_REPOS = new Map([
  ['@velaros/agent-runtime', 'velaros-kernel'],
  ['@velaros/cli', 'velaros-kernel'],
  ['@velaros/computer-runtime', 'velaros-kernel'],
  ['@velaros/computer-tools', 'velaros-kernel'],
  ['@velaros/core', 'velaros-kernel'],
  ['@velaros/kernel-protocol', 'velaros-kernel'],
  ['@velaros/model-runtime', 'velaros-kernel'],
  ['@velaros/office-tools', 'velaros-kernel'],
  ['@velaros/system-tools', 'velaros-kernel'],
  ['@velaros/workspace', 'velaros-kernel'],
  ['@velaros/conversation-ui', 'velaros-ui'],
  ['@velaros/ui', 'velaros-ui'],
  ['@velaros/browser-composition', 'velaros-browser'],
  ['@velaros/browser-core', 'velaros-browser'],
  ['@velaros/browser-runtime', 'velaros-browser'],
  ['@velaros/browser-tools', 'velaros-browser'],
  ['@velaros/knowledge', 'velaros-memory'],
  ['@velaros/memory', 'velaros-memory'],
  ['@velaros/memory-adapter-kernel', 'velaros-memory'],
])
const SIBLING_PACKAGE_NAMES = new Set(SIBLING_PACKAGE_REPOS.keys())
// file: 相对形态：根 manifest 用 ../<repo>/…，workspace 成员 manifest 用 ../../../<repo>/…。
function siblingFileSpecifierPattern(repoName) {
  return new RegExp(`^file:(?:\\.\\.\\/)+${repoName}\\/packages\\/[a-z-]+$`)
}
const IMMUTABLE_ARCH_GUARD_SPECIFIER =
  /^github:Error-Zhang\/VelarOS-Arch-Guard#[0-9a-f]{40}$/
// 任意外部化 @velaros 公共制品包（arch-guard / html-artifacts …）：须钉到 40 位公共仓提交。
const IMMUTABLE_EXTERNAL_PACKAGE_SPECIFIER =
  /^github:Error-Zhang\/VelarOS-[A-Za-z-]+#[0-9a-f]{40}$/

const FORBIDDEN_ROOT_SCRIPT_REFERENCES = [
  'scripts/checkArchitecture.mjs',
  'scripts/checkMigrations.mjs',
  'scripts/checkComponentLibraryDocsFreshness.mjs',
  'scripts/checks/architecture.mjs',
]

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

  // sibling 包契约同样从 node_modules 安装副本解析（file: 安装为拷贝，含 dist+package.json）。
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
        `${packageName}: sibling package manifest is unavailable (run bun install; sibling repo expected at ../${repoName}): ${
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
        if (!siblingFileSpecifierPattern(repoName).test(dependencySpecifier ?? '')) {
          manifestSection.add(
            `${relativePackageJsonFile}: ${internalDependency} must be consumed via file:../${repoName}/packages/<name> (该簇已拆仓).`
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

    const allowsElectron = packageManifest.name === '@velaros/browser-runtime'
    if (
      !allowsElectron &&
      (packageManifest.dependencies?.electron ||
        packageManifest.devDependencies?.electron ||
        packageManifest.peerDependencies?.electron)
    ) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: Electron must not be declared by publishable packages outside @velaros/browser-runtime; inject host capabilities instead.`
      )
    }

    if (
      AGENT_RUNTIME_DECOUPLED_PACKAGE_NAMES.has(packageManifest.name) &&
      (packageManifest.dependencies?.['@velaros/agent-runtime'] ||
        packageManifest.devDependencies?.['@velaros/agent-runtime'] ||
        packageManifest.peerDependencies?.['@velaros/agent-runtime'])
    ) {
      manifestSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, packageJsonFile))}: standalone tool/domain packages must not declare @velaros/agent-runtime; main composes packages with the runtime.`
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
      if (!packageName || packageName === '@velaros/core') {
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
  const agentRuntimeSystemFiles = collectFilesIfExists(
    resolve(AGENT_RUNTIME_SOURCE_DIR, 'system'),
    SOURCE_EXTENSIONS
  )

  for (const filePath of agentRuntimeSystemFiles) {
    sourceSection.add(
      `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: system-domain logic belongs in apps/desktop/src/main/system or a dedicated system package, not @velaros/agent-runtime.`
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
          `${file}: Desktop chat stream transport/cache belongs in apps/desktop/src/main/chat, not @velaros/agent-runtime.`
        )
      }

      if (
        relativeAgentRuntimePath.startsWith('config/') ||
        relativeAgentRuntimePath === 'config.ts'
      ) {
        sourceSection.add(
          `${file}: Desktop settings schema/normalization belongs in apps/desktop/src/main/config, not @velaros/agent-runtime.`
        )
      }

      if (
        relativeAgentRuntimePath.startsWith('memory/') ||
        relativeAgentRuntimePath.startsWith('knowledge/')
      ) {
        sourceSection.add(
          `${file}: memory/knowledge chunking, query, and indexing helpers belong in @velaros/memory, not @velaros/agent-runtime.`
        )
      }

      if (/\bwebContents\b|\bBrowserWindow\b/.test(codeSource)) {
        sourceSection.add(
          `${file}: @velaros/agent-runtime must stay host-agnostic; inject runtime events and keep window transport in the Desktop app.`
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
        (specifier === '@velaros/agent-runtime' || specifier.startsWith('@velaros/agent-runtime/'))
      ) {
        sourceSection.add(
          `${file} -> ${specifier}: standalone tool/domain packages must not depend on @velaros/agent-runtime; put shared contracts in @velaros/core and runtime composition in src/main.`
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
  // kernel 簇拆至 sibling 仓后 core 源码哨兵改读 sibling（路径常量已指 ../velaros-kernel）；
  // sibling 缺席时不硬崩——file: 安装本身已在 bun install 阶段拦截。
  const corePackageSource = existsSync(CORE_PACKAGE_JSON_FILE)
    ? readFileSync(CORE_PACKAGE_JSON_FILE, 'utf-8')
    : ''
  const coreIndexSource = existsSync(CORE_INDEX_FILE)
    ? stripCodeComments(readFileSync(CORE_INDEX_FILE, 'utf-8'))
    : ''
  const KERNEL_CORE_SRC = resolve(ROOT_DIR, '../velaros-kernel/packages/core/src')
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
        `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: Desktop IPC contracts must live in apps/desktop/src/shared, not @velaros/core.`
      )
    }
  }

  for (const filePath of coreAppPrivateSourceFiles) {
    if (existsSync(filePath)) {
      distSection.add(
        `${normalizePathSeparators(relative(ROOT_DIR, filePath))}: Desktop app assets must live in apps/desktop/src/shared or renderer assets, not @velaros/core.`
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
        `${relativePath}: stale Desktop app-private publish artifact must be removed from @velaros/core dist.`
      )
    }

    if (
      relativePath.startsWith('packages/agent-runtime/dist/chat/stream.') ||
      relativePath.startsWith('packages/agent-runtime/dist/chat/snapshots.')
    ) {
      distSection.add(
        `${relativePath}: Desktop chat stream transport/cache must not be published from @velaros/agent-runtime.`
      )
    }

    if (relativePath.startsWith('packages/agent-runtime/dist/config/')) {
      distSection.add(
        `${relativePath}: Desktop settings schema/normalization must not be published from @velaros/agent-runtime.`
      )
    }

    if (
      relativePath.startsWith('packages/agent-runtime/dist/memory/') ||
      relativePath.startsWith('packages/agent-runtime/dist/knowledge/')
    ) {
      distSection.add(
        `${relativePath}: memory/knowledge domain helpers must not be published from @velaros/agent-runtime.`
      )
    }

    if (relativePath.startsWith('packages/agent-runtime/dist/system/')) {
      distSection.add(
        `${relativePath}: system-domain logic must not be published from @velaros/agent-runtime.`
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
          relativePath.startsWith('packages/system-tools/dist/')) &&
        (specifier === '@velaros/agent-runtime' || specifier.startsWith('@velaros/agent-runtime/'))
      ) {
        distSection.add(
          `${relativePath} -> ${specifier}: standalone package dist must not reference @velaros/agent-runtime.`
        )
      }

      if (isForbiddenPackageImport(specifier)) {
        distSection.add(
          `${relativePath} -> ${specifier}: publishable package dist must not reference Desktop app-private IPC or renderer aliases.`
        )
      }

      if (specifier === 'electron' && !relativePath.startsWith('packages/browser-runtime/dist/')) {
        distSection.add(
          `${relativePath} -> electron: publishable package dist must not import Electron outside @velaros/browser-runtime.`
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

  const archGuardSpecifier = packageJson.devDependencies?.['@velaros/arch-guard']
  if (!IMMUTABLE_ARCH_GUARD_SPECIFIER.test(archGuardSpecifier ?? '')) {
    dependencySection.add(
      '@velaros/arch-guard: root devDependency must be pinned to a 40-character public repository commit.'
    )
  }

  for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
    if (packageDependencyBuckets.some((bucket) => !!bucket[forbiddenImport])) {
      dependencySection.add(`${forbiddenImport}: ${reason}`)
    }
  }
}

function checkRootPackageScriptContract(report) {
  const scriptSection = report.section('Root package scripts')
  const packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf-8'))
  const scripts = packageJson.scripts ?? {}

  for (const [scriptName, expectedCommand] of ROOT_PACKAGE_SCRIPT_CONTRACT) {
    if (scripts[scriptName] !== expectedCommand) {
      scriptSection.add(
        `package.json scripts.${scriptName} must be "${expectedCommand}", got "${
          scripts[scriptName] ?? '<missing>'
        }".`
      )
    }
  }

  for (const scriptName of Object.keys(scripts)) {
    if (!ROOT_PACKAGE_SCRIPT_CONTRACT.has(scriptName)) {
      scriptSection.add(
        `package.json scripts.${scriptName} is not listed in ROOT_PACKAGE_SCRIPT_CONTRACT. Add it there before introducing a new root command.`
      )
    }
  }

  for (const [scriptName, command] of Object.entries(scripts)) {
    for (const forbiddenReference of FORBIDDEN_ROOT_SCRIPT_REFERENCES) {
      if (command.includes(forbiddenReference)) {
        scriptSection.add(
          `package.json scripts.${scriptName} references ${forbiddenReference}; use the canonical checks entrypoint instead.`
        )
      }
    }
  }
}

function checkPackageBoundaries(_context, report) {
  const packageContext = readPackageManifests(report)

  checkRootPackageScriptContract(report)
  checkProductionSourceMapPolicy(report)
  checkPackageManifestShape(packageContext, report)
  checkPackageBuildAndDependencyDeclarations(report)
  checkMainPackageImports(packageContext, report)
  checkPackageSourceImports(packageContext, report)
  checkPublishedPackageArtifacts(packageContext, report)
  checkRootDependencyPolicy(report)
}

export { checkPackageBoundaries }
