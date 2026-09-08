// 用途：锁定完整同版本候选跳过构建，缺失/半成品候选仍会构建。
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'

import {
  createBuildPlan,
  githubOutputs,
  GitHubReleaseProbe,
  parseArguments,
  parseCatalogVerificationConfig,
} from '../../../../scripts/publishing/planReleaseBuilds.mjs'

function response(status, payload) {
  return new Response(payload === null ? null : JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalize(value[key])])
  )
}

function attestCatalog(payload, keyId, privateKey) {
  return {
    ...payload,
    attestation: {
      algorithm: 'ed25519',
      keyId,
      signature: sign(
        null,
        Buffer.from(JSON.stringify(canonicalize(payload))),
        privateKey
      ).toString('base64url'),
    },
  }
}

test('completion requires a matching catalog and verified remote asset digest', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const bytes = Buffer.from('appimage')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const artifact = {
    kind: 'software',
    version: '1.2.3',
    platform: 'linux',
    arch: 'x64',
    fileName: 'VelarOS-1.2.3.AppImage',
    sha256,
    sizeBytes: bytes.length,
    signatureStatus: 'unsigned',
    artifactRole: 'installer',
    format: 'appimage',
  }
  const completion = {
    schemaVersion: 1,
    state: 'candidate',
    kind: 'software',
    version: '1.2.3',
    channel: 'canary',
    artifacts: [artifact],
  }
  const catalog = attestCatalog(
    {
      schemaVersion: 2,
      artifacts: [
        {
          ...artifact,
          softwareProduct: 'desktop',
          channel: 'canary',
          assetId: '1',
          githubTag: 'desktop-v1.2.3',
          sourceCommit: 'a'.repeat(40),
        },
      ],
    },
    'fixture-key',
    privateKey
  )
  const request = async (url) => {
    if (url.includes('/releases/tags/desktop-v1.2.3'))
      return response(200, { id: 7, draft: false, prerelease: true })
    if (url.includes('/releases/7/assets'))
      return response(200, [
        { id: 1, name: artifact.fileName, size: bytes.length, digest: `sha256:${sha256}` },
        { id: 2, name: 'candidate-desktop-v1.2.3-canary.json', url: 'https://assets/marker' },
        { id: 3, name: 'catalog-desktop-v1.2.3-canary.json', url: 'https://assets/catalog' },
      ])
    if (url === 'https://assets/marker') return response(200, completion)
    if (url === 'https://assets/catalog') return response(200, catalog)
    throw new Error(`unexpected ${url}`)
  }
  const probe = new GitHubReleaseProbe({
    repository: 'owner/releases',
    token: 'token',
    request,
    trustedCatalogKeys: new Map([['fixture-key', publicKey]]),
  })
  assert.equal(
    await probe.hasCompleteCandidate(
      'desktop-v1.2.3',
      /^candidate-desktop-v1\.2\.3-(?:stable|beta|canary)\.json$/u
    ),
    true
  )
})

test('completion marker without its catalog remains resumable', async () => {
  const request = async (url) => {
    if (url.includes('/releases/tags/desktop-v1.2.3')) {
      return response(200, { id: 7, draft: false, prerelease: true })
    }
    if (url.includes('/releases/7/assets')) {
      return response(200, [
        { id: 2, name: 'candidate-desktop-v1.2.3-canary.json', url: 'https://assets/marker' },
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
    false
  )
})

test('completion verifies the signed catalog when trusted release keys are configured', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const bytes = Buffer.from('signed-dmg')
  const artifact = {
    kind: 'software',
    version: '1.2.4',
    platform: 'darwin',
    arch: 'arm64',
    fileName: 'VelarOS-1.2.4.dmg',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
    signatureStatus: 'notarized',
    artifactRole: 'installer',
    format: 'dmg',
  }
  const payload = {
    schemaVersion: 2,
    artifacts: [
      {
        ...artifact,
        softwareProduct: 'desktop',
        channel: 'stable',
        assetId: '41',
        githubTag: 'desktop-v1.2.4',
        sourceCommit: 'b'.repeat(40),
      },
    ],
  }
  const catalog = attestCatalog(payload, 'fixture-key', privateKey)
  const completion = {
    schemaVersion: 1,
    state: 'candidate',
    kind: 'software',
    version: '1.2.4',
    channel: 'stable',
    artifacts: [artifact],
  }
  const probe = new GitHubReleaseProbe({
    repository: 'owner/releases',
    token: 'token',
    request: async () => {
      throw new Error('unexpected network access')
    },
    trustedCatalogKeys: new Map([['fixture-key', publicKey]]),
  })
  const assets = [
    {
      id: 41,
      name: artifact.fileName,
      size: bytes.length,
      digest: `sha256:${artifact.sha256}`,
    },
  ]
  await probe.assertCompleteCandidate({
    tag: 'desktop-v1.2.4',
    completion,
    catalog,
    assets,
  })
  catalog.attestation.signature = 'A'.repeat(86)
  await assert.rejects(
    probe.assertCompleteCandidate({
      tag: 'desktop-v1.2.4',
      completion,
      catalog,
      assets,
    }),
    /验签失败/u
  )
})

test('planner derives the current verification key and treats rotation keys as extensions', () => {
  const current = generateKeyPairSync('ed25519')
  const rotated = generateKeyPairSync('ed25519')
  const config = parseCatalogVerificationConfig({
    privateKeyBase64: current.privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .toString('base64'),
    keyId: 'current-key',
    publicKeys: `old-key:${rotated.publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('base64')}`,
  })

  assert.equal(config.currentKeyId, 'current-key')
  assert.deepEqual(
    config.trustedKeys.get('current-key').export({ format: 'der', type: 'spki' }),
    current.publicKey.export({ format: 'der', type: 'spki' })
  )
  assert.deepEqual(
    config.trustedKeys.get('old-key').export({ format: 'der', type: 'spki' }),
    rotated.publicKey.export({ format: 'der', type: 'spki' })
  )
  assert.throws(
    () =>
      parseCatalogVerificationConfig({
        privateKeyBase64: current.privateKey
          .export({ format: 'der', type: 'pkcs8' })
          .toString('base64'),
        keyId: 'current-key',
        publicKeys: `current-key:${rotated.publicKey
          .export({ format: 'der', type: 'spki' })
          .toString('base64')}`,
      }),
    /公钥 current-key/u
  )
})

test('planner without the held current key leaves a signed receipt incomplete', async () => {
  const old = generateKeyPairSync('ed25519')
  const probe = new GitHubReleaseProbe({
    repository: 'owner/releases',
    token: 'token',
    request: async () => {
      throw new Error('unexpected network access')
    },
    catalogVerification: {
      currentKeyId: null,
      trustedKeys: new Map([['old-key', old.publicKey]]),
    },
  })
  const artifact = {}
  const payload = {
    schemaVersion: 2,
    artifacts: [
      {
        softwareProduct: 'desktop',
        channel: 'stable',
        assetId: '1',
        githubTag: 'desktop-v1.2.5',
        sourceCommit: 'c'.repeat(40),
        ...artifact,
      },
    ],
  }
  assert.equal(
    await probe.assertCompleteCandidate({
      tag: 'desktop-v1.2.5',
      completion: {
        schemaVersion: 1,
        state: 'candidate',
        kind: 'software',
        version: '1.2.5',
        channel: 'stable',
        artifacts: [artifact],
      },
      catalog: attestCatalog(payload, 'old-key', old.privateKey),
      assets: [],
    }),
    false
  )
})

test('rejects a Desktop channel mismatch before any native rebuild', async () => {
  const probe = {
    assertPublicRepository: async () => {},
    hasCompleteCandidate: async (_tag, pattern) => pattern.source.includes('(?:beta|canary)'),
  }

  await assert.rejects(
    createBuildPlan({ channel: 'stable', dryRun: false, probe }),
    /已固定为其他 Desktop 更新通道/u
  )
})

test('keeps the same Desktop channel resumable while another native platform is missing', async () => {
  const probe = {
    assertPublicRepository: async () => {},
    hasCompleteCandidate: async (_tag, pattern, options) => {
      if (options?.requireAllNativePlatforms) return false
      return pattern.source.includes('stable')
    },
  }

  const plan = await createBuildPlan({ channel: 'stable', dryRun: false, probe })
  assert.equal(plan.software.needed, true)
})

test('partial release without final manifest must be rebuilt and resumed', async () => {
  const request = async (url) => {
    if (url.includes('/releases/tags/plugin-codegraph-v0.9.7'))
      return response(200, { id: 8, draft: false, prerelease: true })
    if (url.includes('/releases/8/assets'))
      return response(200, [{ name: 'codegraph-darwin-arm64-0.9.7.tar.gz' }])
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

test('checks remote plugin versions independently and skips only unchanged ids', async () => {
  const unchanged = new Set(['codegraph', 'whisper'])
  const probe = {
    assertPublicRepository: async () => {},
    hasCompleteCandidate: async (tag) => {
      if (tag.startsWith('desktop-v')) return true
      return [...unchanged].some((pluginId) => tag.startsWith(`plugin-${pluginId}-v`))
    },
  }

  const plan = await createBuildPlan({ dryRun: false, probe })
  assert.deepEqual(
    plan.plugins.filter(({ needed }) => !needed).map(({ id }) => id),
    ['codegraph', 'whisper']
  )
  assert.deepEqual(githubOutputs(plan).plugin_ids.split(' '), [
    'markitdown',
    'computeruse',
    'lancedb',
    'claude-agent',
    'codex-agent',
    'chatgpt',
  ])
})

test('skips the entire plugin channel when every remote plugin version is complete', async () => {
  const probe = {
    assertPublicRepository: async () => {},
    hasCompleteCandidate: async () => true,
  }
  const outputs = githubOutputs(await createBuildPlan({ dryRun: false, probe }))
  assert.equal(outputs.plugins_needed, 'false')
  assert.equal(outputs.plugin_ids, '')
  assert.equal(outputs.all_existing, 'true')
})

test('explicit replacement forces only Desktop to rebuild under the same version', async () => {
  const probe = {
    assertPublicRepository: async () => {},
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
