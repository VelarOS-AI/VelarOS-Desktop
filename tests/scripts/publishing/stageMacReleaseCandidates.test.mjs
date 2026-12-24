// 用途：锁定本机 macOS staged 上传只接受 finalizer 真实生成且覆盖全部资产的 attestation。
import assert from 'node:assert/strict'
import { basename } from 'node:path'
import { test } from 'node:test'

import {
  applyMacReleaseAttestations,
  preflightMacCandidateLayout,
} from '../../../scripts/publishing/stageMacReleaseCandidates.mjs'

function softwarePlan() {
  const plan = preflightMacCandidateLayout({ version: '0.3.48', channel: 'stable' })
  for (const artifact of plan.artifacts) {
    artifact.sha256 = artifact.fileName.padEnd(64, '0').slice(0, 64)
    artifact.signatureStatus = 'unsigned'
  }
  return plan
}

function reports(plan) {
  const byName = new Map()
  for (const [profile, product] of [
    ['pro', 'desktop'],
    ['lite', 'desktop-lite'],
  ]) {
    const artifacts = plan.artifacts.filter((artifact) =>
      artifact.softwareProducts.includes(product)
    )
    byName.set(`mac-${profile}-release-attestations-core.json`, {
      schemaVersion: 1,
      artifacts: Object.fromEntries(
        artifacts.map(({ fileName, sha256, format }) => [
          fileName,
          {
            sha256,
            signatureStatus: ['dmg', 'zip'].includes(format) ? 'notarized' : 'verified',
          },
        ])
      ),
    })
  }
  return byName
}

test('requires separate full notarization reports and verifies the shared physical core in both', async () => {
  const plan = softwarePlan()
  const byName = reports(plan)
  const used = []
  await applyMacReleaseAttestations(plan, {
    read: async (path) => {
      used.push(basename(path))
      return JSON.stringify(byName.get(basename(path)))
    },
  })
  assert.deepEqual(used, [...byName.keys()])
  assert.ok(
    plan.artifacts.every(
      (a) => a.signatureStatus === (['dmg', 'zip'].includes(a.format) ? 'notarized' : 'verified')
    )
  )
})

test('rejects missing or mismatched evidence for the Lite copy of a shared core even after Pro passed', async () => {
  for (const mismatch of [false, true]) {
    const plan = softwarePlan()
    const byName = reports(plan)
    const report = byName.get('mac-lite-release-attestations-core.json')
    const name = plan.artifacts.find((a) => a.softwareProducts.length === 2).fileName
    if (mismatch) report.artifacts[name].sha256 = 'a'.repeat(64)
    else delete report.artifacts[name]
    await assert.rejects(
      applyMacReleaseAttestations(plan, {
        read: async (path) => JSON.stringify(byName.get(basename(path))),
      }),
      mismatch ? /sha256 与当前文件不一致/u : /缺少真实校验 attestation/u
    )
  }
})
