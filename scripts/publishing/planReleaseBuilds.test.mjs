// 用途：锁定完整同版本候选跳过构建，缺失/半成品候选仍会构建。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createBuildPlan,
  GitHubReleaseProbe,
  githubOutputs,
  parseArguments,
} from './planReleaseBuilds.mjs'

function response(status, payload) {
  return new Response(payload === null ? null : JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('complete marker manifest is the immutable version completion boundary', async () => {
  const request = async (url) => {
    if (url.includes('/releases/tags/desktop-v1.2.3')) {
      return response(200, { id: 7, draft: false, prerelease: true })
    }
    if (url.includes('/releases/7/assets')) {
      return response(200, [
        { name: 'VelarOS-1.2.3.dmg' },
        { name: 'candidate-desktop-v1.2.3-beta.json' },
      ])
    }
    throw new Error(`unexpected ${url}`)
  }
  const probe = new GitHubReleaseProbe({ repository: 'owner/releases', token: 'token', request })
  assert.equal(
    await probe.hasCompleteCandidate(
      'desktop-v1.2.3',
      /^candidate-desktop-v1\.2\.3-(?:stable|beta|canary)\.json$/u
    ),
    true
  )
})

test('partial release without final manifest must be rebuilt and resumed', async () => {
  const request = async (url) => {
    if (url.includes('/releases/tags/plugin-codegraph-v0.9.7')) {
      return response(200, { id: 8, draft: false, prerelease: true })
    }
    if (url.includes('/releases/8/assets')) {
      return response(200, [{ name: 'codegraph-darwin-arm64-0.9.7.tar.gz' }])
    }
    throw new Error(`unexpected ${url}`)
  }
  const probe = new GitHubReleaseProbe({ repository: 'owner/releases', token: 'token', request })
  assert.equal(
    await probe.hasCompleteCandidate(
      'plugin-codegraph-v0.9.7',
      /^candidate-plugin-codegraph-v0\.9\.7-(?:stable|beta|canary)\.json$/u
    ),
    false
  )
})

test('workflow outputs only missing plugin ids', () => {
  assert.deepEqual(
    githubOutputs({
      software: { needed: false },
      plugins: [
        { id: 'codegraph', needed: false },
        { id: 'whisper', needed: true },
      ],
    }),
    {
      software_needed: 'false',
      plugins_needed: 'true',
      plugin_ids: 'whisper',
      all_existing: 'false',
    }
  )
})

test('explicit replacement forces only Desktop to rebuild under the same version', async () => {
  const probe = {
    assertPrivateRepository: async () => {},
    hasCompleteCandidate: async () => true,
  }
  const plan = await createBuildPlan({ dryRun: false, probe, replaceExisting: true })
  assert.equal(plan.software.needed, true)
  assert.equal(plan.software.replaceExisting, true)
  assert.equal(
    plan.plugins.every(({ needed }) => !needed),
    true
  )
  assert.equal(parseArguments(['--dry-run', '--replace-existing']).replaceExisting, true)
})
