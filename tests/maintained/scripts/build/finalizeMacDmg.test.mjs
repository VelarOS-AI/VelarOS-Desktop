// 用途：锁定 Desktop 最终 DMG 的签名、公证、装订、Gatekeeper 和更新元数据门禁。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import {
  currentDmgFileName,
  ensureDeveloperIdSignature,
  finalizeMacDmg,
  refreshDmgUpdateMetadata,
  resolveMacReleaseAssets,
  resolveNotarizationCredentials,
  verifyFinalizedDmg,
  writeMacReleaseAttestations,
} from '../../../../scripts/build/finalizeMacDmg.mjs'

const repoRoot = join(import.meta.dirname, '../../../..')
const cleanupRoots = []
const expectedAuthority = 'Developer ID Application: zhenglian zhang (BQLV66VD9C)'

afterEach(async () => {
  await Promise.all(
    cleanupRoots.splice(0).map((root) => rm(root, { force: true, recursive: true }))
  )
})

test('selects only the current arm64 Desktop DMG name', () => {
  assert.equal(currentDmgFileName('0.1.58', 'arm64'), 'VelarOS-Desktop-0.1.58-arm64.dmg')
  assert.throws(() => currentDmgFileName('0.1.58', 'x64'), /arm64/u)
  assert.throws(() => currentDmgFileName('../0.1.58', 'arm64'), /版本无效/u)
})

test('maps complete notarization credentials and defaults to the saved profile', () => {
  assert.deepEqual(resolveNotarizationCredentials({}), {
    tool: 'notarytool',
    keychainProfile: 'velaros-notary',
  })
  assert.deepEqual(
    resolveNotarizationCredentials({
      APPLE_KEYCHAIN_PROFILE: ' custom-profile ',
      APPLE_KEYCHAIN: ' login.keychain-db ',
    }),
    {
      tool: 'notarytool',
      keychainProfile: 'custom-profile',
      keychain: 'login.keychain-db',
    }
  )
  assert.deepEqual(
    resolveNotarizationCredentials({
      APPLE_ID: ' release@example.com ',
      APPLE_APP_SPECIFIC_PASSWORD: ' app-password ',
      APPLE_TEAM_ID: ' TEAM ',
    }),
    {
      tool: 'notarytool',
      appleId: 'release@example.com',
      appleIdPassword: 'app-password',
      teamId: 'TEAM',
    }
  )
  assert.throws(
    () => resolveNotarizationCredentials({ APPLE_API_KEY_ID: 'KEY' }),
    /API 公证凭据不完整/u
  )
})

test('keeps an existing expected Developer ID signature without resigning', async () => {
  const calls = []
  const execute = async (command, args) => {
    calls.push([command, ...args])
    if (args[0] === '-dv') {
      return `Authority=${expectedAuthority}\nTeamIdentifier=BQLV66VD9C`
    }
    return ''
  }

  assert.equal(await ensureDeveloperIdSignature('/tmp/desktop.dmg', execute), 'existing')
  assert.equal(calls.filter((call) => call.includes('--sign')).length, 0)
  assert.deepEqual(
    calls.map((call) => call.slice(0, 2)),
    [
      ['codesign', '--verify'],
      ['codesign', '--verify'],
      ['codesign', '-dv'],
    ]
  )
})

test('signs an unsigned DMG and verifies the expected identity', async () => {
  const calls = []
  let firstVerification = true
  const execute = async (command, args) => {
    calls.push([command, ...args])
    if (args[0] === '--verify' && firstVerification) {
      firstVerification = false
      throw new Error('code object is not signed at all')
    }
    if (args[0] === '-dv') {
      return `Authority=${expectedAuthority}\nTeamIdentifier=BQLV66VD9C`
    }
    return ''
  }

  assert.equal(await ensureDeveloperIdSignature('/tmp/desktop.dmg', execute), 'created')
  const signingCall = calls.find((call) => call.includes('--sign'))
  assert.deepEqual(signingCall, [
    'codesign',
    '--force',
    '--timestamp',
    '--sign',
    expectedAuthority,
    '/tmp/desktop.dmg',
  ])
})

test('notarizes an unstapled DMG before rebuilding metadata and final verification', async () => {
  const calls = []
  const dmgPath = '/tmp/VelarOS-Desktop-0.1.58-arm64.dmg'
  const result = await finalizeMacDmg({
    environment: { APPLE_KEYCHAIN_PROFILE: 'test-profile' },
    host: { platform: 'darwin', arch: 'arm64' },
    resolveDmg: async () => {
      calls.push('resolve')
      return dmgPath
    },
    ensureSignature: async (path) => {
      calls.push(`sign:${path}`)
      return 'existing'
    },
    checkStapledTicket: async (path) => {
      calls.push(`ticket:${path}`)
      return false
    },
    notarizeDmg: async (options) => {
      calls.push(`notarize:${options.appPath}:${options.keychainProfile}`)
    },
    refreshMetadata: async (path) => {
      calls.push(`metadata:${path}`)
      return { metadataPath: '/tmp/latest-mac.yml' }
    },
    verifyDmg: async (path) => {
      calls.push(`verify:${path}`)
    },
    verifyReleaseAssets: async (path) => {
      calls.push(`assets:${path}`)
      return { dmgPath: path }
    },
    writeAttestations: async ({ dmgPath: path }) => {
      calls.push(`attest:${path}`)
      return '/tmp/mac-release-attestations.json'
    },
  })

  assert.deepEqual(calls, [
    'resolve',
    `sign:${dmgPath}`,
    `ticket:${dmgPath}`,
    `notarize:${dmgPath}:test-profile`,
    `metadata:${dmgPath}`,
    `verify:${dmgPath}`,
    `assets:${dmgPath}`,
    `attest:${dmgPath}`,
  ])
  assert.equal(result.signatureAction, 'existing')
  assert.equal(result.notarizationAction, 'created')
})

test('reuses a valid stapled ticket without another Apple submission', async () => {
  let notarizeCalls = 0
  const result = await finalizeMacDmg({
    dmgPath: '/tmp/VelarOS-Desktop-0.1.58-arm64.dmg',
    host: { platform: 'darwin', arch: 'arm64' },
    ensureSignature: async () => 'existing',
    checkStapledTicket: async () => true,
    notarizeDmg: async () => {
      notarizeCalls += 1
    },
    refreshMetadata: async () => ({}),
    verifyDmg: async () => {},
    verifyReleaseAssets: async (path) => ({ dmgPath: path }),
    writeAttestations: async () => '/tmp/mac-release-attestations.json',
  })

  assert.equal(notarizeCalls, 0)
  assert.equal(result.notarizationAction, 'reused')
})

test('runs disk-image, signature, ticket, and Gatekeeper checks on the finalized DMG', async () => {
  const calls = []
  const execute = async (command, args) => {
    calls.push([command, ...args])
    if (args[0] === '-dv') {
      return `Authority=${expectedAuthority}\nTeamIdentifier=BQLV66VD9C`
    }
    return ''
  }

  await verifyFinalizedDmg('/tmp/desktop.dmg', execute)
  assert.deepEqual(
    calls.map((call) => `${call[0]} ${call[1]}`),
    ['hdiutil verify', 'codesign --verify', 'codesign -dv', 'xcrun stapler', 'spctl --assess']
  )
})

test('rebuilds the DMG blockmap and latest-mac identity after stapling', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-desktop-dmg-metadata-'))
  cleanupRoots.push(root)
  const dmgName = 'VelarOS-Desktop-0.1.58-arm64.dmg'
  const dmgPath = join(root, dmgName)
  const blockmapPath = `${dmgPath}.blockmap`
  const metadataPath = join(root, 'latest-mac.yml')
  const zipSha512 = 'zip-sha512-is-preserved'
  const dmgBody = Buffer.from('final signed, notarized, and stapled Desktop DMG fixture')

  await Promise.all([
    writeFile(dmgPath, dmgBody),
    writeFile(blockmapPath, 'stale-blockmap'),
    writeFile(
      metadataPath,
      [
        'version: 0.1.58',
        'files:',
        '  - url: VelarOS-Desktop-0.1.58-arm64-mac.zip',
        `    sha512: ${zipSha512}`,
        '    size: 10',
        `  - url: ${dmgName}`,
        '    sha512: stale-dmg-sha512',
        '    size: 1',
        'path: VelarOS-Desktop-0.1.58-arm64-mac.zip',
        `sha512: ${zipSha512}`,
        '',
      ].join('\n')
    ),
  ])

  const result = await refreshDmgUpdateMetadata(dmgPath)
  const expectedSha512 = createHash('sha512').update(dmgBody).digest('base64')
  const metadataBody = await readFile(metadataPath, 'utf8')

  assert.equal(result.size, dmgBody.length)
  assert.equal(result.sha512, expectedSha512)
  assert.ok(metadataBody.includes(`url: ${dmgName}\n    sha512: ${expectedSha512}\n`))
  assert.match(metadataBody, new RegExp(`path: VelarOS-Desktop-0\\.1\\.58-arm64-mac\\.zip`, 'u'))
  assert.match(metadataBody, new RegExp(`sha512: ${zipSha512}`, 'u'))
  assert.ok((await stat(blockmapPath)).size > 0)
  assert.notEqual(await readFile(blockmapPath, 'utf8'), 'stale-blockmap')
})

test('writes hash-bound attestations for every macOS release asset', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-desktop-mac-attestations-'))
  cleanupRoots.push(root)
  const dmgPath = join(root, 'VelarOS-Desktop-0.1.58-arm64.dmg')
  const assets = resolveMacReleaseAssets(dmgPath)
  await Promise.all(
    Object.values(assets).map(async (path) => {
      await writeFile(path, `verified:${path}`)
    })
  )
  const outputPath = join(root, 'mac-release-attestations.json')

  await writeMacReleaseAttestations(assets, { outputPath })
  const document = JSON.parse(await readFile(outputPath, 'utf8'))

  assert.equal(document.schemaVersion, 1)
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(document.artifacts).map(([fileName, entry]) => [
        fileName,
        entry.signatureStatus,
      ])
    ),
    {
      'VelarOS-Desktop-0.1.58-arm64.dmg': 'notarized',
      'VelarOS-Desktop-0.1.58-arm64-mac.zip': 'notarized',
      'VelarOS-Desktop-0.1.58-arm64.dmg.blockmap': 'verified',
      'VelarOS-Desktop-0.1.58-arm64-mac.zip.blockmap': 'verified',
      'latest-mac-0.1.58.yml': 'verified',
    }
  )
  for (const entry of Object.values(document.artifacts)) {
    assert.match(entry.sha256, /^[a-f0-9]{64}$/u)
  }
})

test('wires signed DMGs and finalization into the local package command', async () => {
  const [builderConfig, packageScripts] = await Promise.all([
    readFile(join(repoRoot, 'electron-builder.yml'), 'utf8'),
    readFile(join(repoRoot, 'scripts/package-scripts/full-root-scripts.mjs'), 'utf8'),
  ])

  assert.match(builderConfig, /^dmg:\n {2}#.*\n {2}sign: true$/mu)
  assert.match(
    packageScripts,
    /runElectronBuilder\.mjs --mac --publish never && node scripts\/build\/verifyMacLaunch\.mjs && node scripts\/build\/finalizeMacDmg\.mjs/u
  )
})
