// 用途：锁定完整同版本候选跳过构建，缺失/半成品候选仍会构建。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { GitHubReleaseProbe, githubOutputs } from './planReleaseBuilds.mjs'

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
      software_platform_keys: '',
      software_matrix: '{"include":[]}',
      plugins_needed: 'true',
      plugin_ids: 'whisper',
      plugin_matrix:
        '{"include":[{"plugin_id":"whisper","platform_key":"darwin-arm64","runner":"macos-14"},{"plugin_id":"whisper","platform_key":"win32-x64","runner":"windows-latest"},{"plugin_id":"whisper","platform_key":"linux-x64","runner":"ubuntu-latest"}]}',
      plugin_publish_matrix: '{"include":[{"plugin_id":"whisper"}]}',
      all_existing: 'false',
    }
  )
})

test('workflow outputs only missing Desktop platform builds', () => {
  const outputs = githubOutputs({
    software: {
      needed: true,
      platforms: [
        {
          platform_key: 'darwin-arm64',
          runner: 'macos-14',
          package_command: 'package:mac',
          needed: false,
        },
        {
          platform_key: 'linux-x64',
          runner: 'ubuntu-latest',
          package_command: 'package:linux',
          needed: true,
        },
      ],
    },
    plugins: [],
  })
  assert.equal(outputs.software_platform_keys, 'linux-x64')
  assert.deepEqual(JSON.parse(outputs.software_matrix), {
    include: [
      {
        platform_key: 'linux-x64',
        runner: 'ubuntu-latest',
        package_command: 'package:linux',
        needed: true,
      },
    ],
  })
})
