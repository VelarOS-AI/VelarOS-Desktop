#!/usr/bin/env node
// 用途：正式构建、ASAR、Electron Fuses、macOS 签名与公证的发布安全门禁。
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const forbiddenSourceExtension = /(?:\.map|\.tsx?|\.mts|\.cts|\.tsbuildinfo)$/iu
const inspectableBundleExtension = /\.(?:[cm]?js|css)$/iu
const trailingSourceMapDirective =
  /(?:^|\n)\s*\/\/[#@]\s*sourceMappingURL\s*=[^\r\n]*(?:\r?\n)?$|\/\*[#@]\s*sourceMappingURL\s*=.*?\*\/\s*$/u
const requiredMacWebAuthnKeychainAccessGroup =
  'BQLV66VD9C.com.velaros.desktop.webauthn'
const requiredMacApplicationIdentifier = 'BQLV66VD9C.com.velaros.desktop'
const requiredMacProvisioningProfilePath =
  'resources/packaging/VelarOS_Developer_ID.provisionprofile'
const macProvisioningProfileMinimumValidityMs = 30 * 24 * 60 * 60 * 1000
const requiredFuseValues = new Map([
  [0, 48], // RunAsNode: disabled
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
  const expirationMatch = profilePlist.match(
    /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/u
  )
  const expirationTime = expirationMatch ? Date.parse(expirationMatch[1]) : Number.NaN
  if (!Number.isFinite(expirationTime)) {
    throw new Error('macOS provisioning profile 缺少有效的 ExpirationDate')
  }
  const nowTime = now instanceof Date ? now.getTime() : Number(now)
  if (!Number.isFinite(nowTime) || expirationTime - nowTime < minimumValidityMs) {
    const expiration = new Date(expirationTime).toISOString()
    throw new Error(
      `macOS provisioning profile 已过期或将在 30 天内过期：${expiration}`
    )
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

async function assertNoSourceMapDirective(path, label) {
  if (!inspectableBundleExtension.test(path)) return
  const source = await readFile(path, 'utf8')
  if (hasSourceMapDirective(source)) {
    throw new Error(`${label} 包含 sourceMappingURL：${path}`)
  }
}

/**
 * 把文件尾部的 sourceMappingURL 注释剪掉（返回新内容；没有就原样返回）。
 *
 * 给**第三方 vendor 运行时**的剪枝用（`packageCloakBrowserResources.mjs`）：那些包是公开 npm
 * 代码，带 map 注释既不泄露我们的源码也没用，但会让 afterPack 的 `assertSafeFileTree` 整包失败。
 * 剪枝规则必须与门禁判据同一条正则——这里导出的是**同一个** `trailingSourceMapDirective`，
 * 不允许剪枝方自己再抄一份：抄一份就会在门禁收紧时悄悄漏过。
 */
function stripTrailingSourceMapDirective(source) {
  if (!hasSourceMapDirective(source)) return source
  // 只重写门禁真正检查的那 8KB 尾巴，前面的内容一个字节都不碰。
  return source.slice(0, -8_192) + source.slice(-8_192).replace(trailingSourceMapDirective, '\n')
}

function hasSourceMapDirective(source) {
  // sourcemap 注释按规范位于文件尾；只检查尾部，避免把 TypeScript 编译器等依赖中
  // 用于“生成该注释”的字符串模板误判成当前 bundle 自己启用了 map。
  return trailingSourceMapDirective.test(source.slice(-8_192))
}

async function assertSafeFileTree(root, label, options = {}) {
  const files = await collectFiles(root, options)
  for (const path of files) {
    failIfForbiddenSource(relative(root, path), label)
    await assertNoSourceMapDirective(path, label)
  }
  return files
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

async function assertNoExternalizedVelarosPackages(root) {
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
    throw new Error(
      `生产主进程不得 externalize 内部 ESM workspace：${references.join(', ')}`
    )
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
  await assertNoExternalizedVelarosPackages(resolveGeneratedPath(root, 'electron', 'main'))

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
  if (/identity:\s*['"]Developer ID Application:/u.test(builderConfig)) {
    throw new Error('electron-builder 26 的 identity 不得包含 Developer ID Application: 前缀')
  }
  for (const requiredPolicy of [
    'runAsNode: false',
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

  const windowManager = await readFile(join(root, 'src/main/bootstrap/WindowManager.ts'), 'utf8')
  if (!windowManager.includes('devTools: is.dev')) {
    throw new Error('生产 BrowserWindow 必须通过 devTools: is.dev 关闭调试能力')
  }
  const preferencesProvider = await readFile(
    join(root, 'src/renderer/src/hooks/app/provider/AppConfigProvider.tsx'),
    'utf8'
  )
  if (
    !preferencesProvider.includes('debugFeaturesAvailable = import.meta.env.DEV') ||
    !preferencesProvider.includes(
      'debugFeaturesEnabled: debugFeaturesAvailable && rendererPreferences.debugFeaturesEnabled'
    )
  ) {
    throw new Error('生产 renderer 必须把调试能力强制归一为关闭')
  }
  console.log(
    `release build security ok: ${fileCount} files, ${(byteCount / 1024 / 1024).toFixed(1)} MiB, no source maps`
  )
  return { fileCount, byteCount }
}

/** Windows 必须产出带安装向导的 NSIS Setup，而不是免安装 executable。 */
function assertWindowsSetupConfiguration(builderConfig) {
  for (const requiredPolicy of [
    'target: nsis',
    'artifactName: ${productName}-Desktop-Setup-${version}-${arch}.${ext}',
    'oneClick: false',
    'perMachine: false',
    'allowToChangeInstallationDirectory: true',
    'createDesktopShortcut: true',
    'createStartMenuShortcut: true',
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

async function afterPack(context) {
  const resourcesDirectory = context.packager.getResourcesDir(context.appOutDir)
  const archivePath = join(resourcesDirectory, 'app.asar')
  if (!(await pathExists(archivePath))) throw new Error(`缺少 app.asar：${archivePath}`)
  for (const forbiddenFallback of ['app', 'default_app.asar']) {
    if (await pathExists(join(resourcesDirectory, forbiddenFallback))) {
      throw new Error(`发布包禁止存在可绕过 app.asar 的入口：${forbiddenFallback}`)
    }
  }

  const asar = resolveBuilderDependency('@electron/asar')
  const entries = asar.listPackage(archivePath)
  for (const entry of entries) failIfForbiddenSource(entry, 'app.asar')

  for (const entry of entries) {
    if (!/^\/build\/electron\/(?:main|preload|renderer)\//u.test(entry)) continue
    if (!inspectableBundleExtension.test(entry)) continue
    const source = asar.extractFile(archivePath, entry.replace(/^\//u, '')).toString('utf8')
    if (hasSourceMapDirective(source)) throw new Error(`app.asar 包含 sourceMappingURL：${entry}`)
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

  await assertSafeFileTree(resourcesDirectory, '应用 resources', {
    ignore: (path) =>
      path === archivePath || path === unpackedRoot || path.startsWith(`${unpackedRoot}/`),
  })
  console.log(`afterPack security ok: ${basename(context.appOutDir)} (${entries.length} ASAR entries)`)
  await signBundledBrowserRuntime(context)
}

/** 收集内置运行时里的嵌套 `.app`，**命中即不再深入**（整包签一次就覆盖里面的 helper）。 */
async function collectNestedAppBundles(root) {
  const bundles = []
  const walk = async (directory) => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const path = join(directory, entry.name)
      if (entry.name.endsWith('.app')) {
        bundles.push(path)
        continue
      }
      await walk(path)
    }
  }
  await walk(root)
  return bundles
}

/**
 * 给内置 CloakBrowser 的嵌套 `Chromium.app` 签一次 —— **bundle 级，不是逐文件**。
 *
 * 必须签：Developer ID 应用里嵌一份 ad-hoc 签名的可执行代码，公证会拒。
 *
 * 必须按 bundle 签（实测代价）：交给 electron-builder 的签名走查，会把这棵树里几千个 `.pak`
 * 之类的**数据文件逐个** `codesign`，每个还带 `--timestamp`（一次 Apple 时间戳服务往返），
 * 打包卡在签名阶段以小时计；给数据文件单独盖签名本身也是错的，它们本该由所属 bundle 的
 * `CodeResources` 封印覆盖。因此 `electron-builder.yml` 用 `mac.signIgnore` 把这棵树排除，
 * 由这里整包签一次（实测 ~3 秒）。afterPack 跑在签名之前，外层 app 的签名随后按哈希封印整个
 * `Resources`，嵌套签名保持有效。
 *
 * entitlements 用 **inherit 档**：Chromium 要 JIT / 可执行内存 / 关闭库校验，但**不能**带
 * `keychain-access-groups`——那一位要 provisioning profile 授权，嵌套 bundle 没有。
 *
 * > 历史坑：这一步曾报 `unsealed contents present in the root directory of an embedded
 * > framework`。根因不在签名，而在**符号链接被解析成了绝对路径**（`fs.cp` 的
 * > `verbatimSymlinks` 默认值），`Versions/Current` 一断，framework 结构就散了。
 * > 修在产出侧（`packageCloakBrowserResources.mjs`），不是在这里加 workaround。
 */
async function signBundledBrowserRuntime(context) {
  if (context.electronPlatformName !== 'darwin') return
  const identity = context.packager.platformSpecificBuildOptions?.identity
  // `--dir` 装配或本机没配签名身份：不签也不炸（安全断言已经跑完了）。
  if (!identity) return

  const runtimeRoot = join(context.packager.getResourcesDir(context.appOutDir), 'cloakbrowser')
  if (!(await pathExists(runtimeRoot))) return

  const bundles = await collectNestedAppBundles(runtimeRoot)
  for (const bundle of bundles) {
    await runCommand('codesign', [
      '--sign',
      identity,
      '--force',
      '--deep',
      '--timestamp',
      '--options',
      'runtime',
      '--entitlements',
      join(repoRoot, 'resources', 'packaging', 'entitlements.mac.inherit.plist'),
      bundle,
    ])
  }
  console.log(`afterPack: 内置浏览器运行时已按 bundle 签名（${bundles.length} 个 .app）`)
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

async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return

  const productFileName = context.packager.appInfo.productFilename
  const appPath = join(context.appOutDir, `${productFileName}.app`)
  const infoPlist = join(appPath, 'Contents', 'Info.plist')
  const executableName = await runCommand('plutil', [
    '-extract',
    'CFBundleExecutable',
    'raw',
    '-o',
    '-',
    infoPlist,
  ])
  const executablePath = join(appPath, 'Contents', 'MacOS', executableName)

  await runCommand('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
  const signature = await runCommand('codesign', ['-dv', '--verbose=4', appPath])
  if (!signature.includes('Authority=Developer ID Application:')) {
    throw new Error('macOS 正式包不是 Developer ID Application 签名')
  }
  if (!signature.includes('TeamIdentifier=BQLV66VD9C')) {
    throw new Error('macOS 正式包签名 TeamIdentifier 不匹配 BQLV66VD9C')
  }
  if (!/flags=.*runtime/u.test(signature)) throw new Error('macOS 正式包未启用 hardened runtime')
  const signedEntitlements = await runCommand('codesign', [
    '-d',
    '--entitlements',
    '-',
    appPath,
  ])
  if (!signedEntitlements.includes(requiredMacWebAuthnKeychainAccessGroup)) {
    throw new Error(
      `macOS 正式包签名结果缺少 WebAuthn keychain access group：${requiredMacWebAuthnKeychainAccessGroup}`
    )
  }
  const provisioningProfilePath = join(appPath, 'Contents', 'embedded.provisionprofile')
  if (!(await pathExists(provisioningProfilePath))) {
    throw new Error('macOS 正式包缺少 Contents/embedded.provisionprofile，受限 entitlement 将无法启动')
  }
  const provisioningProfile = await runCommand('security', [
    'cms',
    '-D',
    '-i',
    provisioningProfilePath,
  ])
  assertMacWebAuthnProvisioningProfile(provisioningProfile)

  await runCommand('plutil', ['-extract', 'ElectronAsarIntegrity', 'xml1', '-o', '-', infoPlist])
  await runCommand('xcrun', ['stapler', 'validate', appPath])
  await runCommand('spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath])

  const { getCurrentFuseWire } = resolveBuilderDependency('@electron/fuses')
  const fuseWire = await getCurrentFuseWire(executablePath)
  for (const [index, expected] of requiredFuseValues) {
    if (fuseWire[index] !== expected) {
      throw new Error(`Electron Fuse ${index}=${String(fuseWire[index])}，期望 ${expected}`)
    }
  }
  console.log(`afterSign security ok: ${productFileName}.app (Developer ID, notarized, fuses locked)`)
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
  assertMacWebAuthnProvisioningProfile,
  assertNoExternalizedVelarosPackages,
  assertSafeFileTree,
  assertSafeUnpackedTree,
  assertWindowsSetupConfiguration,
  // 下面三个是给 vendor 运行时剪枝复用的**门禁判据本体**，不是新规则：
  // 剪枝方按它们剪，门禁按它们判，两边永远同一条尺子。
  forbiddenSourceExtension,
  inspectableBundleExtension,
  stripTrailingSourceMapDirective,
  verifyProductionBuild,
}
