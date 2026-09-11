// 用途：锁定正式构建门禁会拒绝源码、source map 文件和内嵌 sourceMappingURL。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import {
  assertMacWebAuthnProvisioningProfile,
  assertNoExternalizedVelarosPackages,
  assertPackagedTypeScriptStandardLibrary,
  assertSafeFileTree,
  assertSafeUnpackedTree,
  assertWindowsSetupConfiguration,
  describeAsarEntry,
  normalizeAsarEntry,
} from '../../../../scripts/build/releaseSecurity.mjs'
import { assertSuccessfulMacLaunchSmoke } from '../../../../scripts/build/verifyMacLaunch.mjs'

const repoRoot = join(import.meta.dirname, '../../../..')

const cleanupRoots = []

afterEach(async () => {
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })))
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
    'main/index.js': 'const value=1;export{value};',
    'renderer/index.css': '.app{display:block}',
  })
  const files = await assertSafeFileTree(root, 'fixture')
  assert.equal(files.length, 2)
})

test('rejects source map and TypeScript files', async () => {
  const root = await fixture({ 'main/index.js.map': '{}', 'preload/index.ts': 'export {}' })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /源码或 source map/u)
})

test('rejects hidden sourceMappingURL directives inside bundles', async () => {
  const root = await fixture({ 'main/index.js': '(()=>{})();\n//# sourceMappingURL=index.js.map\n' })
  await assert.rejects(assertSafeFileTree(root, 'fixture'), /sourceMappingURL/u)
})

test('does not confuse compiler sourceMappingURL templates with bundle metadata', async () => {
  const root = await fixture({
    'main/index.js': 'const compilerTemplate=`//# sourceMappingURL=${url}`;export{compilerTemplate};',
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

test('rejects internal ESM workspaces externalized from the main-process bundle', async () => {
  const safeRoot = await fixture({ 'index.js': 'const value=require("electron")' })
  await assert.doesNotReject(assertNoExternalizedVelarosPackages(safeRoot))

  const brokenRoot = await fixture({
    'index.js': 'const artifacts=require("@velaros-ai/html-artifacts")',
  })
  await assert.rejects(
    assertNoExternalizedVelarosPackages(brokenRoot),
    /@velaros-ai\/html-artifacts/u
  )
})

test('carries the complete TypeScript standard library as packaged resources', async () => {
  const builderConfig = await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8')
  assert.match(
    builderConfig,
    /^extraResources:\s*\n\s+- from: node_modules\/typescript\/lib\s*\n\s+to: typescript\/lib\s*\n\s+filter:\s*\n\s+- lib\*\.d\.ts\s*$/mu
  )

  const source = await fixture({
    'lib.d.ts': '/// <reference lib="es5" />',
    'lib.es5.d.ts': 'interface Array<T> {}',
    'typescript.js': 'module.exports={}',
  })
  const complete = await fixture({
    'lib.d.ts': '/// <reference lib="es5" />',
    'lib.es5.d.ts': 'interface Array<T> {}',
  })
  assert.equal(await assertPackagedTypeScriptStandardLibrary(complete, source), 2)

  const incomplete = await fixture({ 'lib.d.ts': '/// <reference lib="es5" />' })
  await assert.rejects(
    assertPackagedTypeScriptStandardLibrary(incomplete, source),
    /不完整，缺少：lib\.es5\.d\.ts/u
  )

  const smuggled = await fixture({
    'lib.d.ts': '/// <reference lib="es5" />',
    'lib.es5.d.ts': 'interface Array<T> {}',
    'index.ts': 'export {}',
  })
  await assert.rejects(
    assertPackagedTypeScriptStandardLibrary(smuggled, source),
    /只能包含 lib\*\.d\.ts：index\.ts/u
  )

  await assert.rejects(
    assertPackagedTypeScriptStandardLibrary(join(complete, 'missing'), source),
    /缺少 TypeScript 标准库目录/u
  )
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
  assert.deepEqual(
    describeAsarEntry('\\build\\electron\\main\\index.js'),
    {
      path: '/build/electron/main/index.js',
      lookupPath: 'build\\electron\\main\\index.js',
    }
  )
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
  artifactName: VelarOS-Desktop-Setup-\${version}-\${arch}.\${ext}
  oneClick: false
  perMachine: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  createStartMenuShortcut: true
  shortcutName: VelarOS Desktop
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
  assert.match(
    entitlements,
    /<string>BQLV66VD9C\.com\.velaros\.desktop\.webauthn<\/string>/u
  )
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
  const launchVerifier = await readFile(
    join(repoRoot, 'scripts/build/verifyMacLaunch.mjs'),
    'utf8'
  )
  const mainEntry = await readFile(join(repoRoot, 'src/main/index.ts'), 'utf8')

  assert.match(launchVerifier, /cwd: '\/'/u)
  assert.match(launchVerifier, /VELAROS_SHARED_DATA_ROOT: join\(smokeRoot, 'shared-data'\)/u)
  assert.match(launchVerifier, /--user-data-dir=\$\{join\(smokeRoot, 'user-data'\)\}/u)
  assert.match(mainEntry, /await new MainBootstrap\(\)\.start\(\)/u)
  assert.match(mainEntry, /process\.stdout\.write\(`\$\{MacLaunchSmokeSuccessMarker\}\\n`\)/u)
})
