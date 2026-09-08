// 用途：锁定本机 macOS staged 上传只接受 finalizer 真实生成且覆盖全部资产的 attestation。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyMacReleaseAttestations } from '../../../../scripts/publishing/stageMacReleaseCandidates.mjs'

function softwarePlan() {
  return {
    tag: 'desktop-v0.1.58',
    artifacts: [
      ['VelarOS-Desktop-0.1.58-arm64.dmg', 'dmg'],
      ['VelarOS-Desktop-0.1.58-arm64-mac.zip', 'zip'],
      ['VelarOS-Desktop-0.1.58-arm64.dmg.blockmap', 'blockmap'],
      ['VelarOS-Desktop-0.1.58-arm64-mac.zip.blockmap', 'blockmap'],
      ['latest-mac-0.1.58.yml', 'yml'],
    ].map(([fileName, format]) => ({
      fileName,
      format,
      sha256: fileName.padEnd(64, '0').slice(0, 64),
      signatureStatus: 'unsigned',
    })),
  }
}

test('applies a hash-bound status to every macOS release asset before staging', async () => {
  const plan = softwarePlan()
  const attestations = {
    schemaVersion: 1,
    artifacts: Object.fromEntries(
      plan.artifacts.map((artifact) => [
        artifact.fileName,
        {
          sha256: artifact.sha256,
          signatureStatus:
            artifact.format === 'dmg' || artifact.format === 'zip' ? 'notarized' : 'verified',
        },
      ])
    ),
  }

  await applyMacReleaseAttestations(plan, {
    read: async () => JSON.stringify(attestations),
  })

  assert.deepEqual(
    plan.artifacts.map(({ signatureStatus }) => signatureStatus),
    ['notarized', 'notarized', 'verified', 'verified', 'verified']
  )
})

test('rejects a macOS staged plan when any generated asset is unattested', async () => {
  const plan = softwarePlan()
  const [first] = plan.artifacts
  await assert.rejects(
    applyMacReleaseAttestations(plan, {
      read: async () =>
        JSON.stringify({
          schemaVersion: 1,
          artifacts: {
            [first.fileName]: {
              sha256: first.sha256,
              signatureStatus: 'notarized',
            },
          },
        }),
    }),
    /缺少真实校验 attestation/u
  )
})
