// 用途：验证一键 Release 入口的通道、dry-run 和只预检参数合同。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildDispatchInputs, parseArguments, preflight } from './dispatchReleaseCandidates.mjs'

test('parses one-click dispatch options without changing versions', () => {
  assert.deepEqual(parseArguments(['--channel', 'canary', '--dry-run']), {
    channel: 'canary',
    dryRun: true,
    checkOnly: false,
  })
  assert.deepEqual(parseArguments(['--check-only']), {
    channel: 'stable',
    dryRun: false,
    checkOnly: true,
  })
  assert.throws(() => parseArguments(['--channel', 'production']), /只支持/u)
})

test('requires explicit upload confirmation only for a real one-click release', () => {
  assert.deepEqual(buildDispatchInputs({ channel: 'stable', dryRun: false }), {
    channel: 'stable',
    dry_run: 'false',
    confirm_upload: 'true',
  })
  assert.deepEqual(buildDispatchInputs({ channel: 'canary', dryRun: true }), {
    channel: 'canary',
    dry_run: 'true',
    confirm_upload: 'false',
  })
})

test('build-only dry-run preflight does not require target repo variable or write secret', async () => {
  const calls = []
  const execute = async (executable, args) => {
    calls.push([executable, ...args])
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'Error-Zhang/VelarOS-Desktop'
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

test('publish preflight requires upload, signing, and notarization secrets', async () => {
  const calls = []
  const execute = async (executable, args) => {
    calls.push([executable, ...args])
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'Error-Zhang/VelarOS-Desktop'
    if (key.includes('variable get VELAROS_RELEASE_REPOSITORY'))
      return 'Error-Zhang/VelarOS-Releases'
    if (key.includes('repo view Error-Zhang/VelarOS-Releases')) return 'PRIVATE'
    if (key.includes('secret list'))
      return JSON.stringify(
        [
          'VELAROS_RELEASE_REPO_TOKEN',
          'CSC_LINK',
          'CSC_KEY_PASSWORD',
          'APPLE_ID',
          'APPLE_APP_SPECIFIC_PASSWORD',
          'APPLE_TEAM_ID',
        ].map((name) => ({ name }))
      )
    return ''
  }

  await preflight({ execute })

  assert.ok(
    calls.some(
      (call) =>
        call.join(' ') ===
        'gh secret list --env release-candidates --repo Error-Zhang/VelarOS-Desktop --json name'
    )
  )
})

test('publish preflight reports missing signing credentials before dispatch', async () => {
  const execute = async (executable, args) => {
    const key = [executable, ...args].join(' ')
    if (key.includes('status --porcelain')) return ''
    if (key.includes('symbolic-ref')) return 'main'
    if (key.includes('rev-parse')) return 'a'.repeat(40)
    if (key.includes('repo view --json nameWithOwner')) return 'Error-Zhang/VelarOS-Desktop'
    if (key.includes('variable get VELAROS_RELEASE_REPOSITORY'))
      return 'Error-Zhang/VelarOS-Releases'
    if (key.includes('repo view Error-Zhang/VelarOS-Releases')) return 'PRIVATE'
    if (key.includes('secret list')) return JSON.stringify([{ name: 'VELAROS_RELEASE_REPO_TOKEN' }])
    return ''
  }

  await assert.rejects(
    preflight({ execute }),
    /CSC_LINK, CSC_KEY_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID/u
  )
})
