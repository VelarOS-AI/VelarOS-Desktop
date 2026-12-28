// 用途：核验一次共享核心包，将同一资产与各规格已验证的完整更新分别配对。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { coreArtifactName, nativeArtifacts, releaseMetadataName } from './desktopProfile.mjs'
import { readMacCoreUpdateReuse } from '@velaros-ai/host-runtime/macCoreUpdateReuse.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function pairWithFullRelease(
  { profile, seedId: fullSeedId, attestationsPath },
  { releaseDirectory, platform, arch, version, seedId, record, coreSha256, coreReuse }
) {
  assert.equal(fullSeedId, seedId, `${profile} 完整包和核心包的目标 seed 必须一致`)
  const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
  const originalName = releaseMetadataName(metadata, version, profile)
  const original = await readFile(join(releaseDirectory, originalName))
  const full = yaml.load(original.toString('utf8'), { schema: yaml.JSON_SCHEMA })
  assert.equal(full.version, version)
  const fallback = update ?? installer
  const allowed = new Set([installer, fallback])
  assert(
    Array.isArray(full.files) &&
      full.files.every((item) => allowed.has(item.url)) &&
      full.files.some((item) => item.url === fallback) &&
      full.files.some((item) => item.url === full.path && item.sha512 === full.sha512),
    `${profile} 元数据与本规格的完整更新包不匹配`
  )
  const name = releaseMetadataName(metadata, version, profile, 'core')
  const { frameworkReplacement, ...reuse } = coreReuse ?? {}
  const bytes = yaml.dump(
    {
      ...full,
      velarosCore: { profile, seedId, ...record },
      ...(coreReuse ? { velarosCoreReuse: reuse } : {}),
      ...(frameworkReplacement ? { velarosFrameworkReplacement: frameworkReplacement } : {}),
    },
    { lineWidth: -1 }
  )
  const files = [{ path: join(releaseDirectory, name), bytes }]
  if (platform === 'darwin') {
    const receipt = JSON.parse(await readFile(attestationsPath, 'utf8'))
    assert.deepEqual(
      receipt.artifacts[originalName],
      {
        sha256: sha256(original),
        signatureStatus: 'verified',
      },
      `${profile} 完整包元数据 attestation 不匹配`
    )
    delete receipt.artifacts[originalName]
    receipt.artifacts[name] = { sha256: sha256(bytes), signatureStatus: 'verified' }
    receipt.artifacts[record.url] = { sha256: coreSha256, signatureStatus: 'notarized' }
    files.push({
      path: attestationsPath.replace(/\.json$/u, '-core.json'),
      bytes: `${JSON.stringify(receipt, null, 2)}\n`,
    })
  }
  return files
}

export async function finalizeCoreUpdate({
  output,
  releaseDirectory,
  version,
  platform,
  arch,
  seedId,
  fullBuilds = [],
  verifyMacZip,
}) {
  const url = coreArtifactName(platform, arch, version)
  const path = join(output, url)
  const size = (await stat(path)).size
  assert(size > 0 && /^[a-f0-9]{64}$/u.test(seedId), '核心包大小或目标种子无效')
  if (platform === 'darwin') await verifyMacZip(path)
  const catalogHash = createHash('sha256')
  const nativeHash = createHash('sha512')
  for await (const chunk of createReadStream(path)) {
    catalogHash.update(chunk)
    nativeHash.update(chunk)
  }
  const record = { url, size, sha512: nativeHash.digest('base64') }
  const coreReuse =
    platform === 'darwin' ? await readMacCoreUpdateReuse(path, 'VelarOS.app') : undefined
  if (platform === 'darwin') {
    assert.equal(coreReuse?.version, 2, 'macOS 核心 ZIP 必须生成块级复用清单')
  }
  const targets = {
    releaseDirectory,
    platform,
    arch,
    version,
    seedId,
    record,
    coreSha256: catalogHash.digest('hex'),
    coreReuse,
  }
  // 两份原始 metadata 与 seed 都已匹配才写入配对结果，保留完整包快照可供重试。
  const paired = await Promise.all(fullBuilds.map((build) => pairWithFullRelease(build, targets)))
  const { metadata } = nativeArtifacts(platform, arch, version, 'pro')
  await writeFile(
    join(output, metadata),
    yaml.dump(
      {
        version,
        files: [record],
        path: url,
        sha512: record.sha512,
        velarosSeedId: seedId,
      },
      { lineWidth: -1 }
    )
  )
  if (!fullBuilds.length) return
  await copyFile(path, join(releaseDirectory, url))
  await Promise.all(paired.flat().map((file) => writeFile(file.path, file.bytes)))
}
