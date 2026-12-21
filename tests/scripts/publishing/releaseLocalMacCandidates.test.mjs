// 用途：验证 macOS 发布入口、Keychain attestation 装载和 Actions 固定提交边界。
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'

import {
  loadLocalCatalogSigning,
  parseArguments,
  preflight,
  run,
  verifyReleaseSource,
} from '../../../scripts/publishing/releaseLocalMacCandidates.mjs'
import {
  assertMacPackagingHost,
  attachSoftwareReleaseNote,
  isMacInstallerAsset,
  isMacInstallerAssetForVersion,
  preflightMacCandidateLayout,
} from '../../../scripts/publishing/stageMacReleaseCandidates.mjs'

function testSigningMaterial() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    keyId: 'release-test-local',
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  }
}

test('Actions accepts a detached checkout of the dispatched commit without fetching branch tips', async () => {
  const calls = []
  const environment = {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'VelarOS-AI/VelarOS-Desktop',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: 'b'.repeat(40),
  }
  const execute = async (command, args) => {
    calls.push([command, ...args])
    return environment.GITHUB_SHA
  }
  assert.deepEqual(await verifyReleaseSource({ execute, environment }), {
    branch: 'refs/heads/main',
    localHead: environment.GITHUB_SHA,
  })
  assert.deepEqual(calls, [['git', 'rev-parse', 'HEAD']])
  for (const overrides of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_SHA: 'c'.repeat(40) },
    { GITHUB_SHA: '' },
    { GITHUB_REF: 'refs/pull/1/merge' },
    { GITHUB_REPOSITORY: '' },
  ]) {
    await assert.rejects(
      verifyReleaseSource({ execute, environment: { ...environment, ...overrides } }),
      /固定 source commit/u
    )
  }
})

test('local releases still reject commits that have not reached upstream', async () => {
  await assert.rejects(
    verifyReleaseSource({
      environment: {},
      execute: async (_command, args) => (args.includes('HEAD') ? 'a'.repeat(40) : 'b'.repeat(40)),
    }),
    /先 push/u
  )
})

test('parses local mac release options without changing versions', () => {
  assert.deepEqual(parseArguments(['--channel', 'canary', '--dry-run']), {
    channel: 'canary',
    dryRun: true,
    checkOnly: false,
    stageOnly: false,
    replaceExisting: false,
  })
  assert.deepEqual(parseArguments(['--check-only']), {
    channel: 'stable',
    dryRun: false,
    checkOnly: true,
    stageOnly: false,
    replaceExisting: false,
  })
  assert.deepEqual(parseArguments(['--channel', 'canary', '--replace-existing']), {
    channel: 'canary',
    dryRun: false,
    checkOnly: false,
    stageOnly: false,
    replaceExisting: true,
  })
  assert.throws(() => parseArguments(['--channel', 'production']), /只支持/u)
  assert.equal(parseArguments(['--stage-only']).stageOnly, true)
})

test('loads the local catalog signing identity from the dedicated Keychain entries', async () => {
  const signing = testSigningMaterial()
  const calls = []
  const execute = async (command, args) => {
    calls.push([command, ...args])
    const service = args[args.indexOf('-s') + 1]
    if (service === 'com.velaros.release.attestation.key-id') return signing.keyId
    if (service === 'com.velaros.release.attestation.private-key') return signing.privateKey
    if (service === 'com.velaros.release.attestation.public-key') return signing.publicKey
    throw new Error('unexpected service')
  }

  const keychainPath = '/test/login.keychain-db'
  const result = await loadLocalCatalogSigning({
    environment: { VELAROS_RELEASE_KEYCHAIN_PATH: keychainPath },
    execute,
  })

  assert.equal(result.verification.currentKeyId, signing.keyId)
  assert.equal(result.verification.trustedKeys.size, 1)
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.deepEqual(call.slice(0, 5), [
      'security',
      'find-generic-password',
      '-a',
      'mac-local-release',
      '-s',
    ])
    assert.equal(call.at(-2), '-w')
    assert.equal(call.at(-1), keychainPath)
  }
})

test('preflight uses only local credentials and the static Release API target', async () => {
  const signing = testSigningMaterial()
  const calls = []
  const execute = async (command, args) => {
    calls.push([command, ...args])
    const key = [command, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view VelarOS-AI/VelarOS-Releases')) return 'PUBLIC'
    if (key.includes('repo view --json nameWithOwner')) return 'VelarOS-AI/VelarOS-Desktop'
    if (key.includes('auth token')) return 'local-gh-token'
    if (key.includes('com.velaros.release.attestation.key-id')) return signing.keyId
    if (key.includes('com.velaros.release.attestation.private-key')) return signing.privateKey
    if (key.includes('com.velaros.release.attestation.public-key')) return signing.publicKey
    return ''
  }

  const result = await preflight({ execute, environment: {} })
  assert.ok(
    calls.some(
      (call) =>
        call.includes('scripts/publishing/platformSnapshot.mjs') && call.includes('--installed')
    )
  )

  assert.equal(result.targetRepository, 'VelarOS-AI/VelarOS-Releases')
  assert.equal(result.catalogSigning.verification.currentKeyId, signing.keyId)
  assert.equal(
    calls.some((call) => call.includes('workflow')),
    false
  )
  assert.equal(
    calls.some((call) => call.includes('secret')),
    false
  )
  assert.equal(
    calls.some((call) => call.includes('variable')),
    false
  )
})

test('stages darwin-arm64 software locally and rejects other hosts before staging', async () => {
  const calls = []
  const context = {
    localHead: 'b'.repeat(40),
    sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
    targetRepository: 'VelarOS-AI/VelarOS-Releases',
    releaseToken: 'local-gh-token',
    version: '0.1.58',
    catalogSigning: {
      verification: { currentKeyId: 'release-test-local', trustedKeys: new Map() },
      environment: {
        VELAROS_RELEASE_ATTESTATION_KEY_ID: 'release-test-local',
        VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY: 'fixture',
      },
    },
  }
  const stageMac = async (options) => {
    calls.push({ type: 'stage', options })
    return { softwareBuilt: true }
  }
  const runCommand = async (command, args, options) => {
    calls.push({ type: 'command', command, args, options })
  }

  const running = run(
    { channel: 'stable', dryRun: false, checkOnly: false, replaceExisting: false },
    {
      runPreflight: async () => context,
      stageMac,
      runCommand,
    }
  )

  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    await assert.rejects(running, /darwin-arm64/u)
    assert.deepEqual(calls, [])
    return
  }
  const result = await running

  assert.equal(result.stage.softwareBuilt, true)
  assert.equal(calls[0].options.dryRun, false)
  assert.equal(calls[0].options.catalogVerification.currentKeyId, 'release-test-local')
  assert.equal(calls[1].command, 'node')
  assert.ok(calls[1].args.includes('--finalize-staged'))
  assert.equal(
    calls[1].args.some((argument) => argument.includes('workflow')),
    false
  )
})

test('local release accepts only the native Apple Silicon host and macOS installer assets', () => {
  assert.doesNotThrow(() => assertMacPackagingHost({ platform: 'darwin', arch: 'arm64' }))
  assert.throws(() => assertMacPackagingHost({ platform: 'linux', arch: 'x64' }), /darwin-arm64/u)
  assert.equal(isMacInstallerAsset('VelarOS-Desktop-0.1.0-arm64.dmg'), true)
  assert.equal(isMacInstallerAsset('VelarOS-Desktop-0.1.0-arm64-mac.zip'), true)
  assert.equal(isMacInstallerAsset('latest-mac.yml'), true)
  assert.equal(isMacInstallerAsset('VelarOS-0.1.0.exe'), false)
})

test('local release selects only the requested Desktop version from retained artifacts', () => {
  assert.equal(isMacInstallerAssetForVersion('VelarOS-Desktop-0.1.29-arm64.dmg', '0.1.29'), true)
  assert.equal(
    isMacInstallerAssetForVersion('VelarOS-Desktop-0.1.28-arm64-mac.zip', '0.1.29'),
    false
  )
  assert.equal(isMacInstallerAssetForVersion('latest-mac.yml', '0.1.29'), true)
})

test('validates the complete macOS candidate layout before the notarized build starts', async () => {
  const plan = await preflightMacCandidateLayout({ version: '0.1.0', channel: 'canary' })
  assert.equal(plan.artifacts.length, 5)
  assert.equal(plan.artifacts.filter(({ format }) => format === 'blockmap').length, 2)
})

test('attaches the matching Desktop release note before staging a macOS plan', async () => {
  const plan = { kind: 'software', version: '0.1.18' }
  const releaseNote = {
    version: '0.1.18',
    title: { zh: '更新', en: 'Update' },
  }
  const loadedVersions = []

  const result = await attachSoftwareReleaseNote(plan, async (version) => {
    loadedVersions.push(version)
    return releaseNote
  })

  assert.equal(result, plan)
  assert.deepEqual(loadedVersions, ['0.1.18'])
  assert.equal(plan.releaseNote, releaseNote)
})
