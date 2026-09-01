// 用途：验证一键 Release 入口的通道、dry-run 和只预检参数合同。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildDispatchInputs,
  dispatchWorkflow,
  parseArguments,
  preflight,
} from '../../../../scripts/publishing/dispatchReleaseCandidates.mjs'
import {
  attachSoftwareReleaseNote,
  assertMacPackagingHost,
  isMacInstallerAsset,
  isMacInstallerAssetForVersion,
  preflightMacCandidateLayout,
} from '../../../../scripts/publishing/stageMacReleaseCandidates.mjs'

test('parses one-click dispatch options without changing versions', () => {
  assert.deepEqual(parseArguments(['--channel', 'canary', '--dry-run']), {
    channel: 'canary',
    dryRun: true,
    checkOnly: false,
    replaceExisting: false,
  })
  assert.deepEqual(parseArguments(['--check-only']), {
    channel: 'stable',
    dryRun: false,
    checkOnly: true,
    replaceExisting: false,
  })
  assert.deepEqual(parseArguments(['--channel', 'canary', '--replace-existing']), {
    channel: 'canary',
    dryRun: false,
    checkOnly: false,
    replaceExisting: true,
  })
  assert.throws(() => parseArguments(['--channel', 'production']), /只支持/u)
})

test('requires explicit upload confirmation only for a real one-click release', () => {
  assert.deepEqual(buildDispatchInputs({ channel: 'stable', dryRun: false }), {
    channel: 'stable',
    dry_run: 'false',
    confirm_upload: 'true',
    replace_existing: 'false',
  })
  assert.deepEqual(buildDispatchInputs({ channel: 'canary', dryRun: true }), {
    channel: 'canary',
    dry_run: 'true',
    confirm_upload: 'false',
    replace_existing: 'false',
  })
  assert.deepEqual(
    buildDispatchInputs({ channel: 'canary', dryRun: false, replaceExisting: true }),
    {
      channel: 'canary',
      dry_run: 'false',
      confirm_upload: 'true',
      replace_existing: 'true',
    }
  )
})

test('dispatches Desktop and plugin workflows without leaking Desktop-only inputs', async () => {
  const calls = []
  const context = { sourceRepository: 'owner/source', branch: 'main' }
  const inputs = buildDispatchInputs({
    channel: 'canary',
    dryRun: false,
    replaceExisting: true,
  })
  const execute = async (command, args) => calls.push([command, ...args])

  await dispatchWorkflow({ workflow: 'release.yml', context, inputs, execute })
  await dispatchWorkflow({ workflow: 'release-plugins.yml', context, inputs, execute })

  assert.equal(calls.length, 2)
  assert.ok(calls[0].includes('replace_existing=true'))
  assert.equal(calls[1].includes('replace_existing=true'), false)
  assert.ok(calls[0].includes('release.yml'))
  assert.ok(calls[1].includes('release-plugins.yml'))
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
  assert.equal(
    isMacInstallerAssetForVersion('VelarOS-Desktop-0.1.29-arm64.dmg', '0.1.29'),
    true
  )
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

test('build-only dry-run preflight does not require target repo variable or write secret', async () => {
  const calls = []
  const execute = async (executable, args) => {
    calls.push([executable, ...args])
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'VelarOS-AI/VelarOS-Desktop'
    return ''
  }

  const context = await preflight({ requirePublishConfig: false, execute })

  assert.equal(context.targetRepository, null)
  assert.equal(
    calls.some((call) => call.includes('VELAROS_RELEASE_REPOSITORY')),
    false
  )
  assert.equal(
    calls.some((call) => call.includes('secret')),
    false
  )
})

test('publish preflight requires only the release publisher secret in Actions', async () => {
  const calls = []
  const execute = async (executable, args) => {
    calls.push([executable, ...args])
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'VelarOS-AI/VelarOS-Desktop'
    if (key.includes('variable get VELAROS_RELEASE_REPOSITORY'))
      return 'VelarOS-AI/VelarOS-Releases'
    if (key.includes('repo view VelarOS-AI/VelarOS-Releases')) return 'PUBLIC'
    if (key.includes('secret list'))
      return JSON.stringify([{ name: 'VELAROS_RELEASE_REPO_TOKEN' }])
    if (key === 'gh auth token') return 'local-release-token'
    return ''
  }

  await preflight({ execute })

  assert.ok(
    calls.some(
      (call) =>
        call.join(' ') ===
        'gh secret list --env release-candidates --repo VelarOS-AI/VelarOS-Desktop --json name'
    )
  )
})

test('publish preflight reports a missing remote publisher token before dispatch', async () => {
  const execute = async (executable, args) => {
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'VelarOS-AI/VelarOS-Desktop'
    if (key.includes('variable get VELAROS_RELEASE_REPOSITORY'))
      return 'VelarOS-AI/VelarOS-Releases'
    if (key.includes('repo view VelarOS-AI/VelarOS-Releases')) return 'PUBLIC'
    if (key.includes('secret list')) return JSON.stringify([])
    return ''
  }

  await assert.rejects(preflight({ execute }), /VELAROS_RELEASE_REPO_TOKEN/u)
})
