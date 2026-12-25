#!/usr/bin/env node
// 用途：正式构建、ASAR、Electron Fuses、macOS 签名与公证的发布安全门禁。
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { featureManifestSdk } from '../../packages/ipc/src/vendor/feature-contract/manifest-v2.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { assertNoOfficeExecutionInAsar } from './officeDependencyGraph.mjs'
import { assertExternalEsmArchive } from './externalEsmArchive.mjs'
import { desktopProfile } from './desktopProfile.mjs'
import {
  assertDesktopResources,
  nodeSeedLocation,
  preparePosixElectronNode,
} from './desktopResources.mjs'
import { builtinSkills } from './officialPlugins.mjs'
import prepareWindowsUpdater from './prepareWindowsUpdater.mjs'
import {
  buildWindowsElectronNodeLauncher,
  installLegacyWindowsNodeLauncher,
  verifyPackagedWindowsNode,
} from './windowsElectronNodeLauncher.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const forbiddenSourceExtension = /(?:\.map|\.tsx?|\.mts|\.cts|\.tsbuildinfo)$/iu
const inspectableBundleExtension = /\.(?:[cm]?js|css)$/iu
const trailingSourceMapDirective =
  /(?:^|\n)\s*\/\/[#@]\s*sourceMappingURL\s*=[^\r\n]*(?:\r?\n)?$|\/\*[#@]\s*sourceMappingURL\s*=.*?\*\/\s*$/u
const requiredMacWebAuthnKeychainAccessGroup = 'BQLV66VD9C.com.velaros.desktop.webauthn'
const requiredMacApplicationIdentifier = 'BQLV66VD9C.com.velaros.desktop'
const requiredMacProvisioningProfilePath =
  'resources/packaging/VelarOS_Developer_ID.provisionprofile'
const macProvisioningProfileMinimumValidityMs = 30 * 24 * 60 * 60 * 1000
const requiredFuseValues = new Map([
  [0, 49], // RunAsNode: Electron 提供脚本解释器
  [1, 49], // EnableCookieEncryption: enabled
  [2, 48], // EnableNodeOptionsEnvironmentVariable: disabled
  [3, 48], // EnableNodeCliInspectArguments: disabled
  [4, 49], // EnableEmbeddedAsarIntegrityValidation: enabled
  [5, 49], // OnlyLoadAppFromAsar: enabled
  // Electron 官方发行包没有 browser_v8_context_snapshot.bin；这里必须关闭，否则
  // browser 进程会在 JS 启动前报 Error loading V8 startup snapshot file 并 SIGTRAP。
  [6, 48], // LoadBrowserProcessSpecificV8Snapshot: disabled
  // Renderer 仍通过 loadFile(file://) 加载；迁移 app:// 后再把该 Fuse 关闭。
  [7, 49], // GrantFileProtocolExtraPrivileges: enabled
])
// TypeScript 标准库是检查器的运行资源，随编译器保留在 ASAR 中的原生包路径。
// 仅此目录的 lib*.d.ts 可通过源码门禁，发布检查再核对其文件集合与原始内容。
const packagedTypeScriptLibraryDirectory = '/node_modules/typescript/lib/'
const typeScriptStandardLibraryFile = /^lib[\w.-]*\.d\.ts$/u

async function pathExists(path) {
  return stat(path).then(
    () => true,
    () => false
  )
}

function assertMacWebAuthnProvisioningProfile(
  profilePlist,
  { now = new Date(), minimumValidityMs = macProvisioningProfileMinimumValidityMs } = {}
) {
  if (typeof profilePlist !== 'string' || profilePlist.length === 0) {
    throw new Error('macOS WebAuthn 缺少可解码的 Developer ID provisioning profile')
  }
  if (!profilePlist.includes(`<string>${requiredMacApplicationIdentifier}</string>`)) {
    throw new Error(
      `macOS provisioning profile 未授权应用标识：${requiredMacApplicationIdentifier}`
    )
  }
  const authorizesKeychainGroup =
    profilePlist.includes(`<string>${requiredMacWebAuthnKeychainAccessGroup}</string>`) ||
    profilePlist.includes('<string>BQLV66VD9C.*</string>')
  if (!authorizesKeychainGroup) {
    throw new Error(
      `macOS provisioning profile 未授权 WebAuthn keychain access group：${requiredMacWebAuthnKeychainAccessGroup}`
    )
  }
  const expirationMatch = profilePlist.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/u)
  const expirationTime = expirationMatch ? Date.parse(expirationMatch[1]) : Number.NaN
  if (!Number.isFinite(expirationTime)) {
    throw new Error('macOS provisioning profile 缺少有效的 ExpirationDate')
  }
  const nowTime = now instanceof Date ? now.getTime() : Number(now)
  if (!Number.isFinite(nowTime) || expirationTime - nowTime < minimumValidityMs) {
    const expiration = new Date(expirationTime).toISOString()
    throw new Error(`macOS provisioning profile 已过期或将在 30 天内过期：${expiration}`)
  }
}

async function collectFiles(root, { ignore = () => false } = {}) {
  const files = []
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (ignore(path, entry)) continue
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  await walk(root)
  return files.sort()
}

function failIfForbiddenSource(path, label) {
  if (forbiddenSourceExtension.test(path)) {
    throw new Error(`${label} 包含禁止发布的源码或 source map：${path}`)
  }
}

/** ASAR 仅允许 TypeScript 包的标准库声明作为运行资源，其他源码继续拒绝。 */
function assertSafeArchiveEntries(entries) {
  for (const path of entries) {
    if (
      path.startsWith(packagedTypeScriptLibraryDirectory) &&
      typeScriptStandardLibraryFile.test(path.slice(packagedTypeScriptLibraryDirectory.length))
    )
      continue
    failIfForbiddenSource(path, 'app.asar')
  }
}

async function assertNoSourceMapDirective(path, label) {
  if (!inspectableBundleExtension.test(path)) return
  const source = await readFile(path, 'utf8')
  if (hasSourceMapDirective(source)) {
    throw new Error(`${label} 包含 sourceMappingURL：${path}`)
  }
}

function hasSourceMapDirective(source) {
  // sourcemap 注释按规范位于文件尾；只检查尾部，避免把 TypeScript 编译器等依赖中
  // 用于“生成该注释”的字符串模板误判成当前 bundle 自己启用了 map。
  return trailingSourceMapDirective.test(source.slice(-8_192))
}

async function assertSafeFileTree(root, label, options = {}) {
  const files = await collectFiles(root, options)
  for (const path of files) {
    const relativePath = relative(root, path)
    if (options.contractFiles?.has(path)) continue
    if (
      !(
        options.declarationRoot &&
        path.startsWith(`${options.declarationRoot}${sep}`) &&
        (basename(options.declarationRoot) === 'node_modules' ||
          relative(options.declarationRoot, path).split(sep).includes('node_modules')) &&
        /\.d\.[cm]?ts$/iu.test(path)
      )
    )
      failIfForbiddenSource(relativePath, label)
    await assertNoSourceMapDirective(path, label)
  }
  return files
}

async function readPackagedManifest(source, target, name) {
  const original = await readFile(join(source, name))
  if (!(await readFile(join(target, name))).equals(original))
    throw new Error(`Feature 清单与发布源不一致：${join(target, name)}`)
  return JSON.parse(original.toString('utf8'))
}

async function collectDeclaredContracts(contracts, modules, source, target) {
  for (const { contract } of modules ?? []) {
    if (
      typeof contract !== 'string' ||
      !/\.d\.[cm]?ts$/u.test(contract) ||
      contract.split(/[\\/]/u).some((part) => part === '..') ||
      !resolve(source, contract).startsWith(`${source}${sep}`)
    )
      throw new Error(`Feature 模块合同路径无效：${source}`)
    const packaged = join(target, contract)
    if (!(await readFile(packaged)).equals(await readFile(join(source, contract))))
      throw new Error(`Feature 模块合同与发布源不一致：${packaged}`)
    contracts.add(packaged)
  }
}

/** 只放行本地清单或内置作者示例的 v2 清单所声明、且与源字节一致的模块合同。 */
async function assertPackagedFeatureContracts(resourcesDirectory, root = repoRoot, skills) {
  const contracts = new Set()
  const sourceRoot = join(root, 'resources', 'skills')
  for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || (skills && !skills.includes(entry.name))) continue
    const source = join(sourceRoot, entry.name)
    const target = join(resourcesDirectory, 'features', 'skills', entry.name)
    const manifest = await readPackagedManifest(source, target, 'package.json')
    await collectDeclaredContracts(contracts, manifest.agentSkill?.capabilities, source, target)
    if (entry.name === 'velaros-feature-development') {
      const sample = 'assets/line-counter'
      const original = join(source, sample)
      const packaged = join(target, sample)
      const example = featureManifestSdk.parse(
        await readPackagedManifest(original, packaged, 'feature.json')
      )
      await collectDeclaredContracts(contracts, example.runtime?.modules, original, packaged)
    }
  }
  return contracts
}

async function assertSafeUnpackedTree(root) {
  const files = await collectFiles(root)
  for (const path of files) {
    const relativePath = relative(root, path)
    failIfForbiddenSource(relativePath, 'app.asar.unpacked')
    // electron-builder 的原生模块 smart-unpack 会连同 package.json 等非可执行数据
    // 一起解包；这些数据允许保留，但任何 JS 代码仍必须留在受完整性校验的 ASAR 中。
    if (/\.(?:[cm]?js)$/iu.test(relativePath)) {
      throw new Error(`app.asar.unpacked 只能保留原生二进制/数据，不得解包代码：${path}`)
    }
  }
  return files
}

function resolveTypeScriptLibraryDirectory(root = repoRoot) {
  const rootRequire = createRequire(join(root, 'package.json'))
  return join(dirname(rootRequire.resolve('typescript/package.json')), 'lib')
}

/**
 * TypeScript 从编译器旁读取标准库；引用闭包必须完整。
 * 文件集合与内容逐一匹配安装的 TypeScript 包，声明豁免不能夹带项目源码。
 */
async function assertPackagedTypeScriptStandardLibrary(
  { entries, read },
  sourceDirectory = resolveTypeScriptLibraryDirectory()
) {
  const expected = (await readdir(sourceDirectory))
    .filter((name) => typeScriptStandardLibraryFile.test(name))
    .sort()
  if (expected.length === 0) throw new Error(`安装的 TypeScript 包缺少标准库：${sourceDirectory}`)
  const packaged = new Set(
    entries
      .filter((path) => path.startsWith(packagedTypeScriptLibraryDirectory))
      .map((path) => path.slice(packagedTypeScriptLibraryDirectory.length))
      .filter((name) => typeScriptStandardLibraryFile.test(name))
  )
  const missing = expected.filter((name) => !packaged.has(name))
  if (missing.length > 0) {
    throw new Error(`app.asar TypeScript 标准库不完整，缺少：${missing.join(', ')}`)
  }
  const unexpected = [...packaged].filter((name) => !expected.includes(name)).sort()
  if (unexpected.length > 0)
    throw new Error(`app.asar TypeScript 标准库包含额外声明：${unexpected.join(', ')}`)
  for (const name of expected) {
    const source = await readFile(join(sourceDirectory, name), 'utf8')
    if ((await read(`${packagedTypeScriptLibraryDirectory}${name}`)) !== source)
      throw new Error(`app.asar TypeScript 标准库内容不匹配：${name}`)
  }
  return packaged.size
}

async function assertNoPlatformRequire(root) {
  const references = []
  for (const path of await collectFiles(root)) {
    if (!/\.[cm]?js$/iu.test(path)) continue
    const source = await readFile(path, 'utf8')
    for (const match of source.matchAll(
      /\brequire\(\s*(['"])(@velaros(?:-ai)?\/[^'"]+)\1\s*\)/gu
    )) {
      references.push(`${relative(root, path)} -> ${match[2]}`)
    }
  }
  if (references.length > 0) {
    throw new Error(`生产主进程不得 require ESM 平台包：${references.join(', ')}`)
  }
}

async function assertNoRetiredBrowserRuntime(root) {
  for (const path of await collectFiles(root)) {
    if (!/\.[cm]?js$/iu.test(path)) continue
    const source = await readFile(path, 'utf8')
    if (/CloakBrowser|VELAROS_CLOAKBROWSER|cloakbrowser:\/\//u.test(source)) {
      throw new Error(`生产主进程仍包含已退役浏览器运行时：${relative(root, path)}`)
    }
  }
}

async function verifyProductionBuild(root = repoRoot) {
  const requiredRoots = [
    resolveGeneratedPath(root, 'electron', 'main'),
    resolveGeneratedPath(root, 'electron', 'preload'),
    resolveGeneratedPath(root, 'electron', 'renderer'),
  ]
  let fileCount = 0
  let byteCount = 0

  for (const outputRoot of requiredRoots) {
    if (!(await pathExists(outputRoot))) {
      throw new Error(`生产构建目录不存在：${outputRoot}`)
    }
  }
  for (const outputRoot of requiredRoots) {
    const files = await assertSafeFileTree(outputRoot, `生产构建 ${relative(root, outputRoot)}`)
    fileCount += files.length
    for (const path of files) byteCount += (await stat(path)).size
  }
  await assertNoPlatformRequire(resolveGeneratedPath(root, 'electron', 'main'))
  await assertNoRetiredBrowserRuntime(resolveGeneratedPath(root, 'electron', 'main'))

  const viteConfig = await readFile(join(root, 'electron.vite.config.ts'), 'utf8')
  if (!viteConfig.includes("const isProduction = mode === 'production'")) {
    throw new Error('electron.vite.config.ts 缺少明确的 production 模式门禁')
  }
  if ((viteConfig.match(/minify:\s*isProduction/gu) ?? []).length < 3) {
    throw new Error('main/preload/renderer 必须全部启用生产压缩')
  }
  if (!/renderer:\s*\{[\s\S]*?sourcemap:\s*false/u.test(viteConfig)) {
    throw new Error('renderer 必须显式设置 sourcemap: false')
  }

  const builderConfig = await readFile(join(root, 'electron-builder.yml'), 'utf8')
  if (!/^asar:\s*\n\s+smartUnpack:\s+false\s*$/mu.test(builderConfig)) {
    throw new Error('electron-builder.yml 必须关闭 smartUnpack，并由 asarUnpack 精确控制解包范围')
  }
  if (
    !/^  - from: node_modules\/typescript\/lib\s*\n    to: node_modules\/typescript\/lib\s*\n    filter:\s*\n      - lib\*\.d\.ts\s*$/mu.test(
      builderConfig
    )
  ) {
    throw new Error(
      'electron-builder.yml 必须将 TypeScript 标准库保留在 ASAR 的 node_modules/typescript/lib'
    )
  }
  if (/identity:\s*['"]Developer ID Application:/u.test(builderConfig)) {
    throw new Error('electron-builder 26 的 identity 不得包含 Developer ID Application: 前缀')
  }
  for (const requiredPolicy of [
    'runAsNode: true',
    'enableNodeOptionsEnvironmentVariable: false',
    'enableNodeCliInspectArguments: false',
    'enableEmbeddedAsarIntegrityValidation: true',
    'onlyLoadAppFromAsar: true',
    'loadBrowserProcessSpecificV8Snapshot: false',
  ]) {
    if (!builderConfig.includes(requiredPolicy)) {
      throw new Error(`electron-builder.yml 缺少发布安全策略：${requiredPolicy}`)
    }
  }
  assertWindowsSetupConfiguration(builderConfig)

  const macEntitlements = await readFile(
    join(root, 'resources', 'packaging', 'entitlements.mac.plist'),
    'utf8'
  )
  if (!macEntitlements.includes(requiredMacWebAuthnKeychainAccessGroup)) {
    throw new Error(
      `macOS 正式包缺少 WebAuthn keychain access group：${requiredMacWebAuthnKeychainAccessGroup}`
    )
  }
  if (!builderConfig.includes(`provisioningProfile: ${requiredMacProvisioningProfilePath}`)) {
    throw new Error(
      `electron-builder.yml 必须嵌入 Developer ID provisioning profile：${requiredMacProvisioningProfilePath}`
    )
  }
  if (process.platform === 'darwin') {
    const localProvisioningProfilePath = join(root, requiredMacProvisioningProfilePath)
    if (!(await pathExists(localProvisioningProfilePath))) {
      throw new Error(
        `发布机缺少 Developer ID provisioning profile：${requiredMacProvisioningProfilePath}`
      )
    }
    const localProvisioningProfile = await runCommand('security', [
      'cms',
      '-D',
      '-i',
      localProvisioningProfilePath,
    ])
    assertMacWebAuthnProvisioningProfile(localProvisioningProfile)
  }

  const windowManager = await readFile(
    join(root, 'src/main/adapters/windows/WindowManager.ts'),
    'utf8'
  )
  if (!windowManager.includes('devTools: is.dev')) {
    throw new Error('生产 BrowserWindow 必须通过 devTools: is.dev 关闭调试能力')
  }
  // 应用内 Debug 是持久化用户偏好，正式版也可开启；它不控制上面的原生 DevTools 安全边界。
  console.log(
    `release build security ok: ${fileCount} files, ${(byteCount / 1024 / 1024).toFixed(1)} MiB, no source maps`
  )
  return { fileCount, byteCount }
}

/** Windows 必须产出带安装向导的 NSIS Setup，而不是免安装 executable。 */
function assertWindowsSetupConfiguration(builderConfig) {
  for (const requiredPolicy of [
    'target: nsis',
    'artifactName: VelarOS-Setup-${env.VELAROS_DESKTOP_EDITION}-${version}-${arch}.${ext}',
    'oneClick: false',
    'perMachine: false',
    'allowToChangeInstallationDirectory: true',
    'createDesktopShortcut: true',
    'createStartMenuShortcut: true',
    'shortcutName: VelarOS',
  ]) {
    if (!builderConfig.includes(requiredPolicy)) {
      throw new Error(`electron-builder.yml 缺少 Windows Setup 策略：${requiredPolicy}`)
    }
  }
  if (/^\s*-\s*target:\s*portable\s*$/mu.test(builderConfig)) {
    throw new Error('electron-builder.yml 不得产出 Windows portable executable')
  }
}

function resolveBuilderDependency(packageName) {
  const rootRequire = createRequire(join(repoRoot, 'package.json'))
  const electronBuilderRequire = createRequire(rootRequire.resolve('electron-builder/package.json'))
  const appBuilderRequire = createRequire(
    electronBuilderRequire.resolve('app-builder-lib/package.json')
  )
  return appBuilderRequire(packageName)
}

function walkAsarHeader(node, prefix = '', files = []) {
  for (const [name, child] of Object.entries(node?.files ?? {})) {
    const path = `${prefix}/${name}`
    if (child.files) walkAsarHeader(child, path, files)
    else files.push({ path, node: child })
  }
  return files
}

function normalizeAsarEntry(entry) {
  return entry.replaceAll('\\', '/')
}

function describeAsarEntry(rawEntry) {
  return {
    path: normalizeAsarEntry(rawEntry),
    lookupPath: rawEntry.replace(/^[\\/]/u, ''),
  }
}

function assertLeanArchive(entries) {
  const forbiddenPrefixes = ['/node_modules/@velaros/']
  const forbidden = entries.find((entry) =>
    forbiddenPrefixes.some((prefix) => entry.startsWith(prefix))
  )
  if (forbidden) throw new Error(`app.asar 包含应由 bundle 提供的重复运行时：${forbidden}`)

  const sqlitePrebuilds = entries.filter((entry) =>
    /^\/node_modules\/better-sqlite3\/prebuilds\/[^/]+\.node$/u.test(entry)
  )
  const expectedSqlite = `/node_modules/better-sqlite3/prebuilds/${process.platform}-${process.arch}.node`
  if (sqlitePrebuilds.length !== 1 || sqlitePrebuilds[0] !== expectedSqlite) {
    throw new Error(`app.asar 必须只包含当前平台 SQLite 预编译文件：${sqlitePrebuilds.join(', ')}`)
  }

  const canvasNatives = entries.filter((entry) =>
    /\/node_modules\/(?:[^/]+\/node_modules\/)*@napi-rs\/canvas-[^/]+\/[^/]+\.node$/u.test(entry)
  )
  if (canvasNatives.length !== 1) {
    throw new Error(`app.asar 必须只包含一份 Canvas 原生库：${canvasNatives.join(', ')}`)
  }
}

/**
 * 交互式命令的终端后端（@lydell/node-pty）：当前平台那一份 pty.node 必须在，而且以真文件解包（原生模块不能从
 * asar 里 dlopen）。macOS 另外需要 spawn-helper，Windows 使用 ConPTY 原生模块和辅助进程。
 */
async function assertPackagedTerminalBackend(
  entries,
  unpackedRoot,
  { platform = process.platform, arch = process.arch } = {}
) {
  const target = `${platform}-${arch}`
  const prebuild = `/node_modules/@lydell/node-pty-${target}/prebuilds/${target}`
  const binaryNames =
    platform === 'win32' ? ['conpty.node', 'conpty_console_list.node'] : ['pty.node']
  const expectedNatives = binaryNames.map((name) => `${prebuild}/${name}`).sort()
  const natives = entries
    .filter((entry) =>
      /^\/node_modules\/@lydell\/node-pty-[^/]+\/prebuilds\/[^/]+\/[^/]+\.node$/u.test(entry)
    )
    .sort()
  if (
    natives.length !== expectedNatives.length ||
    natives.some((entry, index) => entry !== expectedNatives[index])
  ) {
    throw new Error(`app.asar 必须只包含当前平台的终端后端：${natives.join(', ')}`)
  }
  const requiredFiles =
    platform === 'win32'
      ? [...binaryNames, 'conpty/conpty.dll', 'conpty/OpenConsole.exe']
      : binaryNames
  for (const name of requiredFiles) {
    const binary = `${unpackedRoot}${prebuild}/${name}`
    if (!(await stat(binary).catch(() => null))?.isFile()) {
      throw new Error(`终端后端没有解包：${prebuild}/${name}`)
    }
  }
  if (platform !== 'darwin') return
  const helper = `${unpackedRoot}${prebuild}/spawn-helper`
  const helperStats = await stat(helper).catch(() => null)
  if (!helperStats?.isFile()) throw new Error(`终端后端缺少解包的 spawn-helper：${helper}`)
  if ((helperStats.mode & 0o111) === 0)
    throw new Error(`终端后端的 spawn-helper 不可执行：${helper}`)
}

async function assertMacBundleIdentity({ appOutDir, packager }) {
  const { productName, id } = packager.appInfo
  const contents = join(appOutDir, `${productName}.app`, 'Contents')
  const info = JSON.parse(
    await runCommand('plutil', ['-convert', 'json', '-o', '-', join(contents, 'Info.plist')])
  )
  for (const [key, value] of Object.entries({
    CFBundleExecutable: productName,
    CFBundleDisplayName: productName,
    CFBundleName: productName,
    CFBundleIdentifier: id,
  })) {
    if (info[key] !== value) throw new Error(`macOS ${key} 应为 ${value}，实际为 ${info[key]}`)
  }
  const executable = await stat(join(contents, 'MacOS', productName))
  if (!executable.isFile() || (executable.mode & 0o111) === 0)
    throw new Error(`macOS 安装包的主程序不可执行：${productName}`)
}

async function afterPack(context) {
  const core = process.env.VELAROS_DESKTOP_PAYLOAD === 'core'
  const windows = context.electronPlatformName === 'win32'
  if (context.electronPlatformName === 'darwin') await assertMacBundleIdentity(context)
  await prepareWindowsUpdater(context, { core, embedded: windows })
  const resourcesDirectory = context.packager.getResourcesDir(context.appOutDir)
  if (!windows) await preparePosixElectronNode(resourcesDirectory)
  if (windows) {
    const launcher = await buildWindowsElectronNodeLauncher(
      context.packager.info.projectDir,
      resourcesDirectory
    )
    await installLegacyWindowsNodeLauncher(launcher, resourcesDirectory)
    // 此处先写入构建配置中的 fuse，验收实际可执行文件后才继续产出安装介质。
    await context.packager.doAddElectronFuses(context)
    await verifyPackagedWindowsNode(launcher)
    const filename = 'velaros-process-host.exe'
    const source = join(
      context.packager.info.projectDir,
      'node_modules/@velaros-ai/velaros/execution/native',
      `win32-${process.arch}`,
      filename
    )
    const packaged = join(resourcesDirectory, 'windows-execution', filename)
    if (!(await readFile(packaged)).equals(await readFile(source)))
      throw new Error(`Windows 进程宿主与 Platform 归档不一致：${packaged}`)
  }
  const archivePath = join(resourcesDirectory, 'app.asar')
  if (!(await pathExists(archivePath))) throw new Error(`缺少 app.asar：${archivePath}`)
  for (const forbiddenFallback of ['app', 'default_app.asar']) {
    if (await pathExists(join(resourcesDirectory, forbiddenFallback))) {
      throw new Error(`发布包禁止存在可绕过 app.asar 的入口：${forbiddenFallback}`)
    }
  }

  const asar = resolveBuilderDependency('@electron/asar')
  // @electron/asar builds entry names with node:path, so Windows returns
  // backslashes while macOS/Linux return forward slashes. Policies compare a
  // normalized path, while extraction keeps the archive's native lookup path.
  const archiveEntries = asar.listPackage(archivePath).map(describeAsarEntry)
  const entries = archiveEntries.map((entry) => entry.path)
  assertSafeArchiveEntries(entries)
  assertLeanArchive(entries)
  assertNoOfficeExecutionInAsar(context.packager.info.projectDir, entries)
  const lookups = new Map(archiveEntries.map((entry) => [entry.path, entry.lookupPath]))
  const typeScriptLibraryFileCount = await assertPackagedTypeScriptStandardLibrary(
    {
      entries,
      read: (path) => asar.extractFile(archivePath, lookups.get(path)).toString('utf8'),
    },
    resolveTypeScriptLibraryDirectory(context.packager.info.projectDir)
  )
  assertExternalEsmArchive({
    root: context.packager.info.projectDir,
    entries,
    read: (path) => asar.extractFile(archivePath, lookups.get(path)).toString('utf8'),
  })

  for (const entry of archiveEntries) {
    if (!/^\/build\/electron\/(?:main|preload|renderer)\//u.test(entry.path)) continue
    if (!inspectableBundleExtension.test(entry.path)) continue
    const source = asar.extractFile(archivePath, entry.lookupPath).toString('utf8')
    if (hasSourceMapDirective(source))
      throw new Error(`app.asar 包含 sourceMappingURL：${entry.path}`)
  }

  const { header } = asar.getRawHeader(archivePath)
  for (const entry of walkAsarHeader(header)) {
    if (entry.node.unpacked) continue
    const integrity = entry.node.integrity
    if (
      integrity?.algorithm !== 'SHA256' ||
      typeof integrity.hash !== 'string' ||
      !Array.isArray(integrity.blocks) ||
      integrity.blocks.length === 0
    ) {
      throw new Error(`app.asar 文件缺少 SHA256 完整性元数据：${entry.path}`)
    }
  }

  const unpackedRoot = `${archivePath}.unpacked`
  if (await pathExists(unpackedRoot)) {
    await assertSafeUnpackedTree(unpackedRoot)
  }
  await assertPackagedTerminalBackend(entries, unpackedRoot)
  await assertDesktopResources(
    resourcesDirectory,
    context.packager.info.projectDir,
    desktopProfile(),
    { core, expectedSeedId: process.env.VELAROS_DESKTOP_SEED_ID }
  )
  if (entries.includes(nodeSeedLocation().path.slice('app.asar.unpacked'.length))) {
    throw new Error('应用归档混入了独立 Node 二进制')
  }

  await assertSafeFileTree(resourcesDirectory, '应用 resources', {
    contractFiles: await assertPackagedFeatureContracts(
      resourcesDirectory,
      context.packager.info.projectDir,
      builtinSkills
    ),
    declarationRoot: join(resourcesDirectory, 'node-runtime'),
    ignore: (path) =>
      path === archivePath || path === unpackedRoot || path.startsWith(`${unpackedRoot}/`),
  })
  console.log(
    `afterPack security ok: ${basename(context.appOutDir)} (${entries.length} ASAR entries, ${typeScriptLibraryFileCount} TypeScript lib files)`
  )
}

async function runCommand(executable, args) {
  try {
    const result = await execFileAsync(executable, args, { maxBuffer: 10 * 1024 * 1024 })
    return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  } catch (error) {
    const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}${error?.message ?? ''}`.trim()
    throw new Error(`${executable} ${args.join(' ')} 失败${detail ? `：${detail}` : ''}`)
  }
}

export async function verifyMacAsarAndFuses(appPath) {
  const infoPlist = join(appPath, 'Contents', 'Info.plist')
  await runCommand('plutil', ['-extract', 'ElectronAsarIntegrity', 'xml1', '-o', '-', infoPlist])
  const executableName = await runCommand('plutil', [
    '-extract',
    'CFBundleExecutable',
    'raw',
    '-o',
    '-',
    infoPlist,
  ])
  const executablePath = join(appPath, 'Contents', 'MacOS', executableName)
  const { getCurrentFuseWire } = resolveBuilderDependency('@electron/fuses')
  const fuseWire = await getCurrentFuseWire(executablePath)
  for (const [index, expected] of requiredFuseValues) {
    if (fuseWire[index] !== expected)
      throw new Error(`Electron Fuse ${index}=${String(fuseWire[index])}，期望 ${expected}`)
  }
}

async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return

  const productFileName = context.packager.appInfo.productFilename
  const appPath = join(context.appOutDir, `${productFileName}.app`)
  await runCommand('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
  const signature = await runCommand('codesign', ['-dv', '--verbose=4', appPath])
  if (!signature.includes('Authority=Developer ID Application:')) {
    throw new Error('macOS 正式包不是 Developer ID Application 签名')
  }
  if (!signature.includes('TeamIdentifier=BQLV66VD9C')) {
    throw new Error('macOS 正式包签名 TeamIdentifier 不匹配 BQLV66VD9C')
  }
  if (!/flags=.*runtime/u.test(signature)) throw new Error('macOS 正式包未启用 hardened runtime')
  const signedEntitlements = await runCommand('codesign', ['-d', '--entitlements', '-', appPath])
  if (!signedEntitlements.includes(requiredMacWebAuthnKeychainAccessGroup)) {
    throw new Error(
      `macOS 正式包签名结果缺少 WebAuthn keychain access group：${requiredMacWebAuthnKeychainAccessGroup}`
    )
  }
  const provisioningProfilePath = join(appPath, 'Contents', 'embedded.provisionprofile')
  if (!(await pathExists(provisioningProfilePath))) {
    throw new Error(
      'macOS 正式包缺少 Contents/embedded.provisionprofile，受限 entitlement 将无法启动'
    )
  }
  const provisioningProfile = await runCommand('security', [
    'cms',
    '-D',
    '-i',
    provisioningProfilePath,
  ])
  assertMacWebAuthnProvisioningProfile(provisioningProfile)

  await verifyMacAsarAndFuses(appPath)
  await runCommand('xcrun', ['stapler', 'validate', appPath])
  await runCommand('spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath])

  console.log(
    `afterSign security ok: ${productFileName}.app (Developer ID, notarized, fuses locked)`
  )
}

async function runCli() {
  await verifyProductionBuild(repoRoot)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export {
  afterPack,
  afterSign,
  describeAsarEntry,
  assertMacWebAuthnProvisioningProfile,
  assertNoPlatformRequire,
  assertPackagedFeatureContracts,
  assertPackagedTerminalBackend,
  assertPackagedTypeScriptStandardLibrary,
  assertSafeArchiveEntries,
  assertSafeFileTree,
  assertSafeUnpackedTree,
  assertWindowsSetupConfiguration,
  forbiddenSourceExtension,
  inspectableBundleExtension,
  normalizeAsarEntry,
  verifyProductionBuild,
}
