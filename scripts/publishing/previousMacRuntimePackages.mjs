// 用途：从上一份完整的 macOS 候选中提取已验签的运行时包，供构建复用原始签名字节。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lt, rcompare, valid } from 'semver'
import { x as extract } from 'tar'

import { nativeArtifacts } from '../build/desktopProfile.mjs'
import { verifyNotarizedUpdateZip } from '../build/finalizeMacDmg.mjs'

const releaseNotes = new URL('../../resources/release-notes/desktop.json', import.meta.url)

async function findPreviousUpdate({ versions, channel, client, probe }) {
  for (const version of versions) {
    const tag = `desktop-v${version}`
    const release = await client.getReleaseByTag(tag)
    if (!release?.prerelease || release.draft !== (channel === 'canary')) continue

    const assets = await client.listReleaseAssets(release.id)
    const receipt = assets.find((asset) => asset.name === `candidate-${tag}-${channel}.json`)
    const manifest = assets.find((asset) => asset.name === `catalog-${tag}-${channel}.json`)
    if (!receipt || !manifest) continue

    const [completion, catalog] = await Promise.all([
      client.readJsonAsset(receipt),
      client.readJsonAsset(manifest),
    ])
    assert.equal(completion.channel, channel)
    if (!(await probe.assertCompleteCandidate({ tag, completion, catalog, assets, paired: true })))
      continue

    const { update } = nativeArtifacts('darwin', 'arm64', version, 'lite')
    const row = catalog.artifacts.find((artifact) => artifact.fileName === update)
    if (!row) continue
    assert.equal(row.signatureStatus, 'notarized')
    return { asset: assets.find((asset) => asset.name === update), sha256: row.sha256, tag }
  }
  return null
}

export async function withPreviousMacRuntimePackages(
  { version, channel, client, probe },
  build,
  { notes = releaseNotes, verifyZip = verifyNotarizedUpdateZip } = {}
) {
  const { releases } = JSON.parse(await readFile(notes, 'utf8'))
  const versions = releases
    .map((release) => release.version)
    .filter((candidate) => valid(candidate) && lt(candidate, version))
    .sort(rcompare)
  const prior = await findPreviousUpdate({ versions, channel, client, probe })
  if (!prior) return build()

  const directory = await mkdtemp(join(tmpdir(), 'velaros-signed-runtime-'))
  try {
    const bytes = await client.downloadAssetBytes(prior.asset)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), prior.sha256)
    const zip = join(directory, prior.asset.name)
    await writeFile(zip, bytes)
    await verifyZip(zip, undefined, async (app) => {
      await extract({
        file: join(app, 'Contents/Resources/runtime-seed.tar.gz'),
        cwd: directory,
        filter: (path) => path === 'node-runtime' || path.startsWith('node-runtime/'),
        strict: true,
      })
    })
    const packages = join(directory, 'node-runtime')
    assert((await lstat(packages)).isDirectory())
    console.log(`macOS 运行时种子复用来源：${prior.tag}`)
    return await build(packages)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
