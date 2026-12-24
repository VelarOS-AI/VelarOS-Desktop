// 用途：锁定正式构建门禁会拒绝源码、source map 文件和内嵌 sourceMappingURL。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'

import { assertExternalEsmArchive } from '../../../scripts/build/externalEsmArchive.mjs'
import {
  afterPack,
  assertMacWebAuthnProvisioningProfile,
  assertNoPlatformRequire,
  assertPackagedFeatureContracts,
  assertPackagedTerminalBackend,
  assertPackagedTypeScriptStandardLibrary,
  assertSafeArchiveEntries,
  assertSafeFileTree,
  assertSafeUnpackedTree,
  assertWindowsSetupConfiguration,
  describeAsarEntry,
  normalizeAsarEntry,
  verifyProductionBuild,
} from '../../../scripts/build/releaseSecurity.mjs'
import {
  assertSuccessfulMacLaunchSmoke,
  verifyMacLaunch,
} from '../../../scripts/build/verifyMacLaunch.mjs'

const repoRoot = join(import.meta.dirname, '../../..')
const rootRequire = createRequire(import.meta.url)
const builderRequire = createRequire(rootRequire.resolve('app-builder-lib/package.json'))

const cleanupRoots = []

afterEach(async () => {
  await Promise.all(
    cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true }))
  )
})

async function fixture(files) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-release-security-'))
  cleanupRoots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

test('accepts minified bundles without source map metadata', async () => {
  const root = await fixture({
    'main/index.mjs': 'const value=1;export{value};',
    'renderer/index.css': '.app{display:block}',
  })
  const files = await assertSafeFileTree(root, 'fixture')
  assert.equal(files.length, 2)
})

test('production permits user debug preferences while still denying native DevTools', {
  skip: process.platform === 'darwin' && 'Native signing is verified by the macOS release runner',
}, async () => {
  const files = {
    'build/electron/main/index.mjs': 'export const ready=true;',
    'build/electron/preload/index.mjs': 'export const ready=true;',
    'build/electron/renderer/index.js': 'globalThis.ready=true;',
    'src/main/adapters/windows/WindowManager.ts': 'const options = { devTools: is.dev }',
    'src/renderer/src/hooks/app/provider/AppConfigProvider.tsx':
      'const preferences = { debugFeaturesEnabled: true }',
  }
  for (const path of [
    'electron.vite.config.ts',
    'electron-builder.yml',
    'resources/packaging/entitlements.mac.plist',
  ])
    files[path] = await readFile(join(repoRoot, path), 'utf8')
  const root = await fixture(files)
  assert.equal((await verifyProductionBuild(root)).fileCount, 3)
  await writeFile(
    join(root, 'src/main/adapters/windows/WindowManager.ts'),
    'const options = { devTools: true }'
  )
  await assert.rejects(verifyProductionBuild(root), /devTools: is\.dev/u)
})

test('rejects source map and TypeScript files', async () => {
  const root = await fixture({ 'main/index.mjs.map': '{}', 'preload/index.ts': 'export {}' })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /源码或 source map/u)
})

test('standard npm declarations are readable only inside their verified resource root', async () => {
  const root = await fixture({
    'node-runtime/node_modules/example/index.d.mts': 'export function read(): string;',
  })
  const options = { declarationRoot: join(root, 'node-runtime/node_modules') }
  await assert.doesNotReject(assertSafeFileTree(root, 'resources', options))
  await writeFile(
    join(root, 'node-runtime/node_modules/example/source.ts'),
    'export const value = 1'
  )
  await assert.rejects(assertSafeFileTree(root, 'resources', options), /源码或 source map/u)
  await rm(join(root, 'node-runtime/node_modules/example/source.ts'))
  await writeFile(join(root, 'outside.d.ts'), 'export {}')
  await assert.rejects(assertSafeFileTree(root, 'resources', options), /源码或 source map/u)
})

test('Skill npm declarations stay readable within the verified runtime resource tree', async () => {
  const root = await fixture({
    'node-runtime/node_modules/base/index.d.ts': 'export {};',
    'node-runtime/skills/example/node_modules/example/index.d.cts': 'export {};',
    'node-runtime/skills/example/SKILL.md': '# Example',
  })
  const options = { declarationRoot: join(root, 'node-runtime') }
  await assert.doesNotReject(assertSafeFileTree(root, 'resources', options))
  for (const path of [
    'node-runtime/skills/example/local.d.ts',
    'node-runtime/skills/example/node_modules/example/source.ts',
    'node-runtime/skills/example/node_modules/example/index.js.map',
    'other/node_modules/example/index.d.ts',
  ]) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, 'export {}')
    await assert.rejects(assertSafeFileTree(root, 'resources', options), /源码或 source map/u)
    await rm(target)
  }
})

test('Feature contracts must be declared and byte-identical to the release source', async () => {
  const manifest = JSON.stringify({
    agentSkill: { capabilities: [{ contract: 'provider.d.ts' }] },
  })
  const files = {
    'skills/widget/package.json': manifest,
    'skills/widget/provider.d.ts': 'export function show(): Promise<null>;',
  }
  const source = await fixture(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [`resources/${path}`, text]))
  )
  const resources = await fixture(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [`features/${path}`, text]))
  )
  const contractFiles = await assertPackagedFeatureContracts(resources, source)
  await assert.doesNotReject(assertSafeFileTree(resources, 'resources', { contractFiles }))
  const widget = join(resources, 'features/skills/widget')
  await writeFile(join(widget, 'undeclared.d.ts'), 'export {}')
  await assert.rejects(assertSafeFileTree(resources, 'resources', { contractFiles }), /源码/u)
  await rm(join(widget, 'undeclared.d.ts'))
  await writeFile(join(widget, 'provider.d.ts'), 'export {}')
  await assert.rejects(assertPackagedFeatureContracts(resources, source), /合同与发布源不一致/u)
})

test('the developer Skill ships its declared v2 example contract and rejects additional or modified declarations', async () => {
  const resources = await fixture({})
  const skill = 'velaros-feature-development'
  const target = join(resources, 'features/skills', skill)
  await cp(join(repoRoot, 'resources/skills', skill), target, { recursive: true })
  const readContracts = () => assertPackagedFeatureContracts(resources, repoRoot, [skill])
  const contractFiles = await readContracts()
  const example = join(target, 'assets/line-counter')
  assert.deepEqual([...contractFiles], [join(example, 'provider.d.ts')])
  await assertSafeFileTree(resources, 'resources', { contractFiles })
  await writeFile(join(example, 'undeclared.d.ts'), 'export {}')
  await assert.rejects(assertSafeFileTree(resources, 'resources', { contractFiles }), /源码/u)
  await writeFile(join(example, 'provider.d.ts'), 'export {}')
  await assert.rejects(readContracts(), /合同与发布源不一致/u)
})

test('rejects hidden sourceMappingURL directives inside bundles', async () => {
  const root = await fixture({
    'main/index.mjs': '(()=>{})();\n//# sourceMappingURL=index.js.map\n',
  })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /sourceMappingURL/u)
})

test('does not confuse compiler sourceMappingURL templates with bundle metadata', async () => {
  const root = await fixture({
    'main/index.mjs':
      'const compilerTemplate=`//# sourceMappingURL=${url}`;export{compilerTemplate};',
  })
  await assert.doesNotReject(assertSafeFileTree(root, 'fixture'))
})

test('accepts native binaries and package metadata in app.asar.unpacked', async () => {
  const root = await fixture({
    'node_modules/native-addon/package.json': '{"name":"native-addon"}',
    'node_modules/native-addon/addon.node': 'native-binary-placeholder',
  })
  await assert.doesNotReject(assertSafeUnpackedTree(root))
})

test('rejects executable code and source maps in app.asar.unpacked', async () => {
  const codeRoot = await fixture({ 'node_modules/native-addon/index.js': 'module.exports={}' })
  await assert.rejects(assertSafeUnpackedTree(codeRoot), /不得解包代码/u)

  const sourceRoot = await fixture({ 'node_modules/native-addon/index.js.map': '{}' })
  await assert.rejects(assertSafeUnpackedTree(sourceRoot), /源码或 source map/u)
})

test('rejects CommonJS loading of ESM platform packages from the main-process bundle', async () => {
  const safeRoot = await fixture({ 'index.js': 'const value=require("electron")' })
  await assert.doesNotReject(assertNoPlatformRequire(safeRoot))

  const brokenRoot = await fixture({
    'index.js': 'const artifacts=require("@velaros-ai/html-artifacts")',
  })
  await assert.rejects(assertNoPlatformRequire(brokenRoot), /@velaros-ai\/html-artifacts/u)
})

test('resolves the packaged application hook as a callable handler', async () => {
  const config = builderRequire('js-yaml').load(
    await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  )
  const { resolveFunction } = builderRequire('./out/util/resolve.js')
  const handler = await resolveFunction('module', config.afterPack, 'afterPack', repoRoot)
  assert.equal(typeof handler, 'function')
})

test('rejects a renamed macOS package whose plist still launches the old executable', {
  skip: process.platform !== 'darwin',
}, async () => {
  const appInfo = { productName: 'VelarOS', id: 'com.velaros.desktop' }
  const appOutDir = await fixture({
    'VelarOS.app/Contents/Info.plist': JSON.stringify({
      CFBundleName: appInfo.productName,
      CFBundleDisplayName: appInfo.productName,
      CFBundleIdentifier: appInfo.id,
      CFBundleExecutable: 'PreviousProduct',
    }),
  })
  await assert.rejects(
    afterPack({ appOutDir, packager: { appInfo }, electronPlatformName: 'darwin' }),
    /CFBundleExecutable.*VelarOS.*PreviousProduct/u
  )
})

test('maps TypeScript standard libraries into their native ASAR package path', async () => {
  const config = builderRequire('js-yaml').load(
    await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  )
  const root = await fixture({
    'node_modules/typescript/lib/lib.es5.d.ts': 'interface Array<T> {}',
    'node_modules/typescript/lib/typescript.d.ts': 'export {}',
    'node_modules/typescript/lib/index.ts': 'export {}',
  })
  const { getFileMatchers } = builderRequire('./out/fileMatcher.js')
  const matchers = getFileMatchers(config, 'files', join(root, 'output'), {
    defaultSrc: root,
    globalOutDir: join(root, 'output'),
    macroExpander: (value) => value,
    customBuildOptions: {},
  })
  const library = matchers.find(
    (matcher) => matcher.from === join(root, 'node_modules/typescript/lib')
  )
  assert.ok(library, 'the library needs an explicit file mapping independent of source exclusions')
  assert.equal(library.to, join(root, 'output/node_modules/typescript/lib'))
  const filter = library.createFilter()
  for (const [name, expected] of [
    ['lib.es5.d.ts', true],
    ['typescript.d.ts', false],
    ['index.ts', false],
  ]) {
    const path = join(library.from, name)
    assert.equal(filter(path, await stat(path)), expected, name)
  }
  assert.deepEqual(config.extraResources, [
    { from: 'build/cache/${env.VELAROS_DESKTOP_STAGE}', to: '.', filter: ['**/*'] },
    { from: 'node_modules/echarts', to: 'licenses/echarts', filter: ['NOTICE', 'licenses/**'] },
  ])
})

test('requires the complete original TypeScript standard library inside app.asar', async () => {
  const libraries = {
    'lib.d.ts': '/// <reference lib="es5" />',
    'lib.es5.d.ts': 'interface Array<T> {}',
  }
  const source = await fixture({ ...libraries, 'typescript.js': 'module.exports={}' })
  const input = await fixture(
    Object.fromEntries(
      Object.entries(libraries).map(([name, content]) => [
        `node_modules/typescript/lib/${name}`,
        content,
      ])
    )
  )
  const output = await fixture({})
  const archivePath = join(output, 'app.asar')
  const asar = builderRequire('@electron/asar')
  await asar.createPackage(input, archivePath)
  const archiveEntries = asar.listPackage(archivePath).map(describeAsarEntry)
  const entries = archiveEntries.map((entry) => entry.path)
  const lookups = new Map(archiveEntries.map((entry) => [entry.path, entry.lookupPath]))
  const read = (path) => asar.extractFile(archivePath, lookups.get(path)).toString('utf8')
  assert.doesNotThrow(() => assertSafeArchiveEntries(entries))
  assert.equal(await assertPackagedTypeScriptStandardLibrary({ entries, read }, source), 2)

  await assert.rejects(
    assertPackagedTypeScriptStandardLibrary(
      {
        entries: entries.filter((path) => !path.endsWith('/lib.es5.d.ts')),
        read,
      },
      source
    ),
    /不完整，缺少：lib\.es5\.d\.ts/u
  )
  await assert.rejects(
    assertPackagedTypeScriptStandardLibrary({ entries: [], read }, source),
    /标准库不完整/u
  )
})

test('limits the declaration exemption to native TypeScript standard library paths', async () => {
  assert.doesNotThrow(() =>
    assertSafeArchiveEntries([
      '/node_modules/typescript/lib/lib.d.ts',
      '/node_modules/typescript/lib/lib.es2022.array.d.ts',
    ])
  )
  for (const path of [
    '/node_modules/typescript/lib/typescript.d.ts',
    '/node_modules/typescript/lib/index.ts',
    '/node_modules/typescript/lib/nested/lib.d.ts',
    '/node_modules/other/lib/lib.d.ts',
    '/build/electron/main/lib.d.ts',
    '/node_modules/typescript/lib/lib.d.ts.map',
  ])
    assert.throws(() => assertSafeArchiveEntries([path]), /源码或 source map/u)
  const unpacked = await fixture({
    'node_modules/typescript/lib/lib.d.ts': 'interface Array<T> {}',
  })
  await assert.rejects(assertSafeUnpackedTree(unpacked), /源码或 source map/u)
})

test('rejects modified or additional TypeScript declarations in the resource exemption', async () => {
  const source = await fixture({ 'lib.d.ts': 'interface Array<T> {}' })
  const archive = new Map([
    ['/node_modules/typescript/lib/lib.d.ts', 'export const projectSource = 1'],
  ])
  const check = () =>
    assertPackagedTypeScriptStandardLibrary(
      {
        entries: [...archive.keys()],
        read: (path) => archive.get(path),
      },
      source
    )
  await assert.rejects(check(), /内容不匹配：lib\.d\.ts/u)
  archive.set('/node_modules/typescript/lib/lib.d.ts', 'interface Array<T> {}')
  archive.set('/node_modules/typescript/lib/lib.custom.d.ts', 'export {}')
  await assert.rejects(check(), /额外声明：lib\.custom\.d\.ts/u)
})

test('keeps the native SQLite loader external to the main-process bundle', async () => {
  const viteConfig = await readFile(join(repoRoot, 'electron.vite.config.ts'), 'utf8')
  assert.match(viteConfig, /id === 'better-sqlite3'/u)
})

test('normalizes Windows ASAR entries before applying archive policies', () => {
  assert.equal(
    normalizeAsarEntry('\\node_modules\\better-sqlite3\\prebuilds\\win32-x64.node'),
    '/node_modules/better-sqlite3/prebuilds/win32-x64.node'
  )
  assert.deepEqual(describeAsarEntry('\\build\\electron\\main\\index.mjs'), {
    path: '/build/electron/main/index.mjs',
    lookupPath: 'build\\electron\\main\\index.mjs',
  })
})

test('keeps browser-process-specific V8 snapshot loading disabled', async () => {
  const builderConfig = await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  assert.match(builderConfig, /^\s*loadBrowserProcessSpecificV8Snapshot:\s*false\s*$/mu)
  assert.doesNotMatch(builderConfig, /^\s*loadBrowserProcessSpecificV8Snapshot:\s*true\s*$/mu)
})

test('rejects portable or incomplete Windows installer configuration before packaging', () => {
  const validConfig = `
win:
  target:
    - target: nsis
nsis:
  artifactName: VelarOS-Setup-\${env.VELAROS_DESKTOP_EDITION}-\${version}-\${arch}.\${ext}
  oneClick: false
  perMachine: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  createStartMenuShortcut: true
  shortcutName: VelarOS
`

  assert.doesNotThrow(() => assertWindowsSetupConfiguration(validConfig))
  assert.throws(
    () => assertWindowsSetupConfiguration(validConfig.replace('target: nsis', 'target: portable')),
    /Windows Setup/u
  )
})

test('keeps the signed macOS WebAuthn keychain access group in release entitlements', async () => {
  const entitlements = await readFile(
    join(repoRoot, 'resources/packaging/entitlements.mac.plist'),
    'utf8'
  )
  assert.match(entitlements, /<string>BQLV66VD9C\.com\.velaros\.desktop\.webauthn<\/string>/u)
})

test('requires a Developer ID provisioning profile for the WebAuthn keychain group', async () => {
  const builderConfig = await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  assert.match(
    builderConfig,
    /^\s*provisioningProfile:\s*resources\/packaging\/VelarOS_Developer_ID\.provisionprofile\s*$/mu
  )
  assert.doesNotThrow(() =>
    assertMacWebAuthnProvisioningProfile(`
      <key>application-identifier</key>
      <string>BQLV66VD9C.com.velaros.desktop</string>
      <key>keychain-access-groups</key>
      <array><string>BQLV66VD9C.*</string></array>
      <key>ExpirationDate</key>
      <date>2099-07-21T00:00:00Z</date>
    `)
  )
  assert.throws(
    () =>
      assertMacWebAuthnProvisioningProfile(`
        <key>application-identifier</key>
        <string>BQLV66VD9C.com.velaros.desktop</string>
      `),
    /未授权 WebAuthn keychain access group/u
  )
})

test('rejects an expired or nearly expired macOS provisioning profile', () => {
  const profile = (expirationDate) => `
    <key>application-identifier</key>
    <string>BQLV66VD9C.com.velaros.desktop</string>
    <key>keychain-access-groups</key>
    <array><string>BQLV66VD9C.*</string></array>
    <key>ExpirationDate</key>
    <date>${expirationDate}</date>
  `
  assert.throws(
    () =>
      assertMacWebAuthnProvisioningProfile(profile('2026-07-20T00:00:00Z'), {
        now: new Date('2026-07-21T00:00:00Z'),
      }),
    /已过期或将在 30 天内过期/u
  )
  assert.throws(
    () =>
      assertMacWebAuthnProvisioningProfile(profile('2026-08-01T00:00:00Z'), {
        now: new Date('2026-07-21T00:00:00Z'),
      }),
    /已过期或将在 30 天内过期/u
  )
  assert.doesNotThrow(() =>
    assertMacWebAuthnProvisioningProfile(profile('2026-09-01T00:00:00Z'), {
      now: new Date('2026-07-21T00:00:00Z'),
    })
  )
})

test('requires the packaged Electron process to reach the launch smoke marker', () => {
  assert.doesNotThrow(() =>
    assertSuccessfulMacLaunchSmoke({
      code: 0,
      signal: null,
      output: 'VELAROS_MAC_LAUNCH_SMOKE_OK\n',
    })
  )
  assert.throws(
    () => assertSuccessfulMacLaunchSmoke({ code: 1, signal: null, output: '' }),
    /真实启动失败/u
  )
})

test('runs the packaged launch smoke through full startup without user plugins', async () => {
  const launchVerifier = await readFile(join(repoRoot, 'scripts/build/verifyMacLaunch.mjs'), 'utf8')
  const mainEntry = await readFile(join(repoRoot, 'src/main/index.ts'), 'utf8')

  assert.match(launchVerifier, /cwd: '\/'/u)
  assert.match(launchVerifier, /VELAROS_DATA_ROOT: join\(smokeRoot, 'data'\)/u)
  assert.match(launchVerifier, /VELAROS_SHARED_DATA_ROOT: join\(smokeRoot, 'shared-data'\)/u)
  assert.match(launchVerifier, /VELAR_HOOKS_PORT: '0'/u)
  assert.match(launchVerifier, /--user-data-dir=\$\{join\(smokeRoot, 'user-data'\)\}/u)
  assert.match(mainEntry, /const result = await application\.start\(\)/u)
  assert.match(
    mainEntry,
    /result === 'ready' && process\.argv\.includes\(MacLaunchSmokeArgument\)/u
  )
  // 标记只在界面真的渲染出来之后才写；否则带着非零退出码收尾。
  assert.match(mainEntry, /const rendered = await confirmMainWindowRendered\(\)/u)
  assert.match(
    mainEntry,
    /if \(rendered\) process\.stdout\.write\(`\$\{MacLaunchSmokeSuccessMarker\}\\n`\)/u
  )
  assert.match(mainEntry, /await application\.shutdown\(rendered \? 0 : 1\)/u)
})

for (const failure of ['timeout', 'error']) {
  test(`launch smoke retains its isolated roots until real child close after ${failure}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const appPath = await fixture({ 'Contents/MacOS/VelarOS': 'fixture' })
    const started = Promise.withResolvers()
    const launchError = new Error('fixture launch error')
    let settled = false
    const verification = verifyMacLaunch(appPath, {
      launch(executable, args, options) {
        const smokeRoot = dirname(options.env.VELAROS_DATA_ROOT)
        const child = spawn(
          process.execPath,
          [
            '-e',
            `
          process.on('message', message => {
            if (message === 'close') process.exit(0)
            else process.send(message)
          })
          process.send('ready')
        `,
          ],
          {
            ...options,
            cwd: appPath,
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
            windowsHide: true,
          }
        )
        const ready = once(child, 'message')
        let rootPresentAtClose
        const closed = new Promise((resolveClose) => {
          child.once('close', () => {
            rootPresentAtClose = existsSync(smokeRoot)
            resolveClose()
          })
        })
        const kill = child.kill.bind(child)
        t.mock.method(child, 'kill', (signal) => {
          assert.equal(signal, 'SIGKILL')
          child.send('stop')
          return true
        })
        started.resolve({
          child,
          ready,
          closed,
          kill,
          smokeRoot,
          executable,
          args,
          options,
          rootPresentAtClose: () => rootPresentAtClose,
        })
        return child
      },
    }).then(
      () => {
        settled = true
        return null
      },
      (error) => {
        settled = true
        return error
      }
    )
    const { child, ready, closed, kill, smokeRoot, executable, args, options, rootPresentAtClose } =
      await started.promise
    try {
      assert.equal((await ready)[0], 'ready')
      assert.equal(executable, join(appPath, 'Contents/MacOS/VelarOS'))
      assert.equal(options.env.VELAROS_DATA_ROOT, join(smokeRoot, 'data'))
      assert.equal(options.env.VELAROS_SHARED_DATA_ROOT, join(smokeRoot, 'shared-data'))
      assert.equal(options.env.VELAR_HOOKS_PORT, '0')
      assert.ok(args.includes(`--user-data-dir=${join(smokeRoot, 'user-data')}`))
      if (failure === 'error') child.emit('error', launchError)
      const checkpoint = once(child, 'message')
      if (failure === 'timeout') t.mock.timers.tick(20_000)
      else child.send('checkpoint')
      assert.equal((await checkpoint)[0], failure === 'timeout' ? 'stop' : 'checkpoint')
      assert.equal(settled, false)
      assert.equal(existsSync(smokeRoot), true)
      child.send('close')
      await closed
      const error = await verification
      assert.equal(rootPresentAtClose(), true)
      assert.equal(existsSync(smokeRoot), false)
      if (failure === 'timeout') assert.match(error.message, /20 秒未完成/u)
      else assert.equal(error, launchError)
    } finally {
      if (child.exitCode === null && child.signalCode === null) kill('SIGKILL')
      await closed
      await verification
    }
  })
}

async function esmArchiveFixture() {
  const runtime = {
    name: '@velaros-ai/velaros',
    version: '1.0.0',
    type: 'module',
    exports: { '.': { import: './dist/index.js' } },
    files: ['dist', 'runtime'],
    dependencies: { '@velaros-ai/context': '*' },
  }
  const context = {
    name: '@velaros-ai/context',
    version: '1.0.0',
    type: 'module',
    exports: { '.': { import: './dist/index.js' } },
    files: ['dist'],
    dependencies: { 'gpt-tokenizer': '*' },
  }
  const sources = {
    'scripts/build/mainExternalEsmPlatformPackages.json': JSON.stringify(['@velaros-ai/velaros']),
    'node_modules/@velaros-ai/velaros/package.json': JSON.stringify(runtime),
    'node_modules/@velaros-ai/velaros/dist/index.js':
      "export { value } from '@velaros-ai/context'; export { run } from './worker.js'",
    'node_modules/@velaros-ai/velaros/dist/worker.js':
      "export const run = () => new URL('../runtime/template.js', import.meta.url)",
    'node_modules/@velaros-ai/velaros/runtime/template.js': "export default 'template'",
    'node_modules/@velaros-ai/velaros/runtime/requirements.txt': 'pillow',
    'node_modules/@velaros-ai/velaros/runtime/instructions.md': '# Instructions',
    'node_modules/@velaros-ai/context/package.json': JSON.stringify(context),
    'node_modules/@velaros-ai/context/dist/index.js':
      "import { encode } from 'gpt-tokenizer'; export const value = encode('hello')",
    'node_modules/gpt-tokenizer/package.json': JSON.stringify({
      name: 'gpt-tokenizer',
      version: '1.0.0',
      main: './index.js',
    }),
    'node_modules/gpt-tokenizer/index.js': 'exports.encode = () => []',
    'node_modules/typescript/package.json': JSON.stringify({
      name: 'typescript',
      version: '1.0.0',
      main: './lib/typescript.js',
    }),
    'node_modules/typescript/lib/typescript.js': 'module.exports={}',
    'build/electron/main/index.mjs':
      "import { run } from '@velaros-ai/velaros'; import ts from 'typescript'; import { app } from 'electron'",
  }
  const root = await fixture(sources)
  const archive = new Map(
    Object.entries(sources)
      .filter(([path]) => !path.startsWith('scripts/'))
      .map(([path, content]) => [`/${path}`, content])
  )
  return {
    root,
    archive,
    check: () =>
      assertExternalEsmArchive({
        root,
        entries: [...archive.keys()],
        read: (path) => archive.get(path),
      }),
  }
}

test('packages native ESM imports, transitive platform dependencies, tokenizer and package resources', async () => {
  const f = await esmArchiveFixture()
  assert.equal(f.check(), 2)
  const config = await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  assert.doesNotMatch(config, /['"]!node_modules\/@velaros-ai\/\*\*['"]/u)
  assert.doesNotMatch(config, /!node_modules\/gpt-tokenizer\/\*\*/u)
})

test('leaves the ScriptAct module imports in templates to the script runtime', async () => {
  const f = await esmArchiveFixture()
  f.archive.set(
    '/node_modules/@velaros-ai/velaros/runtime/template.js',
    "import { ask } from 'velaros:interaction'\nimport { run } from 'velaros'\nexport default [ask, run]"
  )
  assert.equal(f.check(), 2)
})

test('rejects missing external package resources even when its main entry is present', async () => {
  const f = await esmArchiveFixture()
  f.archive.delete('/node_modules/@velaros-ai/velaros/runtime/requirements.txt')
  assert.throws(f.check, /requirements\.txt/u)
  f.archive.set('/node_modules/@velaros-ai/velaros/runtime/requirements.txt', 'pillow')
  f.archive.delete('/node_modules/@velaros-ai/velaros/runtime/instructions.md')
  assert.throws(f.check, /instructions\.md/u)
})

test('rejects a missing actual static dependency or unexported subpath in the packaged main', async () => {
  const f = await esmArchiveFixture()
  const original = f.archive.get('/node_modules/typescript/lib/typescript.js')
  f.archive.delete('/node_modules/typescript/lib/typescript.js')
  assert.throws(f.check, /typescript/u)
  f.archive.set('/node_modules/typescript/lib/typescript.js', original)
  f.archive.set('/build/electron/main/index.mjs', "import '@velaros-ai/velaros/private'")
  assert.throws(f.check, /未导出 ESM/u)
})

test('rejects substituted or missing transitive platform package versions', async () => {
  const f = await esmArchiveFixture()
  const path = '/node_modules/@velaros-ai/context/package.json'
  const manifest = JSON.parse(f.archive.get(path))
  f.archive.set(path, JSON.stringify({ ...manifest, version: '0.9.0' }))
  assert.throws(f.check, /身份不匹配/u)
  f.archive.delete(path)
  assert.throws(f.check, /缺少运行依赖/u)
})

test('rejects two installed dependency versions collapsed into one archive package', async () => {
  const f = await esmArchiveFixture()
  const second = {
    name: '@velaros-ai/second',
    version: '1.0.0',
    type: 'module',
    files: ['dist'],
    exports: { '.': { import: './dist/index.js' } },
    dependencies: { '@velaros-ai/context': '2.0.0' },
  }
  const nested = {
    ...JSON.parse(f.archive.get('/node_modules/@velaros-ai/context/package.json')),
    version: '2.0.0',
  }
  const additions = {
    'node_modules/@velaros-ai/second/package.json': JSON.stringify(second),
    'node_modules/@velaros-ai/second/dist/index.js': "export { value } from '@velaros-ai/context'",
    'node_modules/@velaros-ai/second/node_modules/@velaros-ai/context/package.json':
      JSON.stringify(nested),
    'node_modules/@velaros-ai/second/node_modules/@velaros-ai/context/dist/index.js':
      'export const value = 2',
  }
  for (const [path, content] of Object.entries(additions)) {
    await mkdir(join(f.root, path, '..'), { recursive: true })
    await writeFile(join(f.root, path), content)
    if (!path.includes('/second/node_modules/')) f.archive.set(`/${path}`, content)
  }
  await writeFile(
    join(f.root, 'scripts/build/mainExternalEsmPlatformPackages.json'),
    JSON.stringify(['@velaros-ai/velaros', '@velaros-ai/second'])
  )
  assert.throws(f.check, /身份不匹配/u)
})

for (const platform of ['linux', 'win32']) {
  test(`requires the complete ${platform} terminal backend without a macOS helper`, async () => {
    const prefix = `node_modules/@lydell/node-pty-${platform}-x64/prebuilds/${platform}-x64`
    const files =
      platform === 'win32'
        ? ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe']
        : ['pty.node']
    const root = await fixture(
      Object.fromEntries(files.map((name) => [`${prefix}/${name}`, 'native']))
    )
    const entries = files
      .filter((name) => name.endsWith('.node'))
      .map((name) => `/${prefix}/${name}`)
    const options = { platform, arch: 'x64' }
    await assert.doesNotReject(assertPackagedTerminalBackend(entries, root, options))
    await assert.rejects(
      assertPackagedTerminalBackend(entries, root, { platform, arch: 'arm64' }),
      /当前平台/u
    )
    for (const name of files) {
      const file = join(root, prefix, name)
      await rm(file)
      await assert.rejects(assertPackagedTerminalBackend(entries, root, options), /没有解包/u)
      await writeFile(file, 'native')
    }
  })
}

test('macOS terminal requires its executable spawn helper', {
  skip: process.platform === 'win32',
}, async () => {
  const prefix = 'node_modules/@lydell/node-pty-darwin-arm64/prebuilds/darwin-arm64'
  const root = await fixture({ [`${prefix}/pty.node`]: 'native' })
  const entries = [`/${prefix}/pty.node`]
  const options = { platform: 'darwin', arch: 'arm64' }
  await assert.rejects(
    assertPackagedTerminalBackend(entries, root, options),
    /缺少解包的 spawn-helper/u
  )
  const helper = join(root, prefix, 'spawn-helper')
  await writeFile(helper, 'native')
  await chmod(helper, 0o644)
  await assert.rejects(assertPackagedTerminalBackend(entries, root, options), /不可执行/u)
  await chmod(helper, 0o755)
  await assert.doesNotReject(assertPackagedTerminalBackend(entries, root, options))
})
