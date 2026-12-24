import { createHash } from 'node:crypto'
import { dump } from 'js-yaml'

import {
  coreArtifactName,
  nativeArtifacts,
  releaseMetadataName,
} from '../../../../../scripts/build/desktopProfile.mjs'
import type {
  CurrentSoftwareReleaseArtifact,
  DesktopUpdateProfile,
  ResolvedSoftwareReleaseCatalog,
} from '../../../../../src/main/domain/types/UpdatesTypes'

export const version = '1.2.3'
export const seedId = 'a'.repeat(64)
export const sha512 = (body: Buffer) => createHash('sha512').update(body).digest('base64')
export type ReleasePlatform = 'darwin' | 'win32' | 'linux'

/** 取构建层的实际名称。Windows 的顶层 path 为 EXE，应用内完整更新仍取 ZIP。 */
export function coreRelease(platform: ReleasePlatform, profile: DesktopUpdateProfile) {
  const arch = platform === 'darwin' ? 'arm64' : 'x64'
  const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
  const fullName = update ?? installer
  const coreName = coreArtifactName(platform, arch, version)
  const metaName = releaseMetadataName(metadata, version, profile, 'core')
  const bodies = new Map<string, Buffer>()
  function record(url: string) {
    const body = Buffer.from(url)
    bodies.set(url, body)
    return { url, size: body.length, sha512: sha512(body) }
  }
  const files = [...new Set([installer, fullName])].map(record)
  const primary = platform === 'darwin' ? files.at(-1)! : files[0]!
  const info = {
    version,
    files,
    path: primary.url,
    sha512: primary.sha512,
    velarosCore: { profile, seedId, ...record(coreName) },
    releaseDate: '2026-01-01T00:00:00Z',
  }
  const original = Buffer.from(dump(info))
  bodies.set(metaName, original)
  const artifacts: CurrentSoftwareReleaseArtifact[] = [...bodies].map(([fileName, body]) => ({
    id: fileName,
    softwareProduct: profile === 'lite' ? 'desktop-lite' : 'desktop',
    artifactRole:
      fileName === metaName
        ? 'update-metadata'
        : fileName === installer
          ? 'installer'
          : 'update-package',
    format: fileName.split('.').at(-1)!.toLowerCase(),
    version,
    channel: 'stable',
    platform,
    arch,
    fileName,
    sha256: createHash('sha256').update(body).digest('hex'),
    sizeBytes: body.length,
    signatureStatus:
      platform === 'darwin' ? (fileName === metaName ? 'verified' : 'notarized') : 'unsigned',
    attestationVerified: true,
    isCurrent: true,
    downloadPath: `/v1/releases/download/${fileName}`,
  }))
  const releases: ResolvedSoftwareReleaseCatalog = {
    baseUrl: 'https://update.invalid',
    catalog: {
      product: 'desktop',
      profile,
      channel: 'stable',
      updatePolicy: 'optional',
      artifacts,
    },
  }
  return {
    releases,
    artifacts,
    info,
    original,
    bodies,
    arch,
    metadata,
    metaName,
    coreName,
    fullName,
  }
}
