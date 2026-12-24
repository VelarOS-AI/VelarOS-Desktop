// 用途：在原生 stage 前逐项核对两份 updater YAML、完整包兜底及共用的核心包。
import { readFile } from 'node:fs/promises'
import yaml from 'js-yaml'
import { coreArtifactName, nativeArtifacts, releaseMetadataName } from '../build/desktopProfile.mjs'
import { desktopEditions } from './desktopReleaseLayout.mjs'

function matchesFile(record, artifact) {
  return (
    artifact &&
    record?.url === artifact.fileName &&
    record.size === artifact.sizeBytes &&
    record.sha512 === artifact.sha512
  )
}

export async function validateDesktopUpdateMetadata(artifacts, version) {
  const byName = new Map(artifacts.map((artifact) => [artifact.fileName, artifact]))
  const platforms = new Set(artifacts.map(({ platform, arch }) => `${platform}-${arch}`))
  for (const key of platforms) {
    const [platform, arch] = key.split('-')
    const core = byName.get(coreArtifactName(platform, arch, version))
    let seedId
    for (const { profile } of desktopEditions) {
      const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
      const name = releaseMetadataName(metadata, version, profile, 'core')
      const info = yaml.load(await readFile(byName.get(name).path, 'utf8'), {
        schema: yaml.JSON_SCHEMA,
      })
      const allowed = new Set([installer, update].filter(Boolean))
      if (
        info?.version !== version ||
        !Array.isArray(info.files) ||
        !info.files.some((file) => file?.url === (update ?? installer)) ||
        !info.files.every(
          (file) => allowed.has(file?.url) && matchesFile(file, byName.get(file.url))
        ) ||
        !info.files.some((file) => file?.url === info.path && file.sha512 === info.sha512)
      ) {
        throw new Error(`${name} 的完整更新与本规格产物不一致`)
      }
      const record = info.velarosCore
      if (
        !matchesFile(record, core) ||
        record.profile !== profile ||
        !/^[a-f0-9]{64}$/u.test(record.seedId) ||
        (seedId !== undefined && record.seedId !== seedId)
      ) {
        throw new Error(`${name} 的共享核心包、规格或目标 seed 不一致`)
      }
      seedId = record.seedId
    }
  }
}
