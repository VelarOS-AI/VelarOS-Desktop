import { JSON_SCHEMA, load } from 'js-yaml'
import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { CurrentSoftwareReleaseArtifact, DesktopUpdateProfile } from '../types/UpdatesTypes'
import {
  type CoreUpdateReuseEntry,
  readCoreUpdateReuse,
} from '@velaros-ai/host-runtime/CoreUpdateReuse'
import { isCompleteUpdatePackage, matchesReleaseProfile } from './UpdatesRules'

const NativeFile = z
  .object({
    url: z.string(),
    sha512: z.string().min(1),
    size: z.number().int().positive().optional(),
  })
  .passthrough()
const Metadata = z
  .object({
    version: z.string(),
    files: z.array(NativeFile).min(1),
    path: z.string(),
    sha512: z.string().min(1),
  })
  .passthrough()
const Core = z.strictObject({
  profile: z.enum(['lite', 'pro']),
  seedId: z.string().regex(/^[a-f0-9]{64}$/u),
  url: z.string(),
  size: z.number().int().positive(),
  sha512: z.string().regex(/^[A-Za-z0-9+/]{85}[AQgw]==$/u),
})

const coreSuffixes = new Map([
  ['darwin-arm64', 'arm64-mac.zip'],
  ['win32-x64', 'win-x64.zip'],
  ['linux-x64', 'x64.AppImage'],
])

/** 输入已经过 Cloud 目录的 SHA-256 校验。旧原生客户端只看到顶层的完整更新。 */
export async function selectCoreMetadata(
  bytes: Buffer,
  artifacts: readonly CurrentSoftwareReleaseArtifact[],
  profile: DesktopUpdateProfile,
  canReuse: (id: string) => Promise<boolean>
): Promise<{
  bytes: Buffer
  seedId?: string
  fileName?: string
  reuse?: readonly CoreUpdateReuseEntry[]
}> {
  const original = Metadata.parse(load(bytes.toString('utf8'), { schema: JSON_SCHEMA }))
  const current = artifacts.filter(
    (file) =>
      file.isCurrent && file.version === original.version && matchesReleaseProfile(file, profile)
  )
  const metadata = current.find(
    (file) => file.artifactRole === 'update-metadata' && file.format === 'yml'
  )
  if (!metadata) throw new AppError('SECURITY', 'Update metadata does not belong to this release.')
  const packages = new Map(
    current
      .filter(
        (file) =>
          file.platform === metadata.platform &&
          file.arch === metadata.arch &&
          file.channel === metadata.channel
      )
      .map((file) => [file.fileName, file])
  )
  const defaults = original.files.map(({ url, size }) => {
    const file = packages.get(url)
    if (
      !file ||
      url.startsWith('VelarOS-Core-') ||
      (file.artifactRole !== 'installer' && !isCompleteUpdatePackage(file)) ||
      (size !== undefined && size !== file.sizeBytes)
    ) {
      throw new AppError('SECURITY', 'Default update file does not match the complete release.')
    }
    return file
  })
  if (
    !defaults.some(isCompleteUpdatePackage) ||
    !original.files.some((file) => file.url === original.path && file.sha512 === original.sha512)
  ) {
    throw new AppError('SECURITY', 'Update metadata is missing its complete update.')
  }
  const candidate = Core.safeParse(original.velarosCore)
  if (!candidate.success || candidate.data.profile !== profile || !metadata.attestationVerified)
    return { bytes }
  const { seedId, url, size, sha512 } = candidate.data
  const suffix = coreSuffixes.get(`${metadata.platform}-${metadata.arch}`)
  const pkg = packages.get(url)
  if (
    !suffix ||
    url !== `VelarOS-Core-${original.version}-${suffix}` ||
    pkg?.artifactRole !== 'update-package' ||
    pkg.sizeBytes !== size ||
    !pkg.attestationVerified ||
    pkg.format !== (metadata.platform === 'linux' ? 'appimage' : 'zip') ||
    !(await canReuse(seedId))
  )
    return { bytes }
  const extendedReuse =
    metadata.platform === 'darwin'
      ? readCoreUpdateReuse(
          {
            reuse: original.velarosCoreReuse,
            frameworkReplacement: original.velarosFrameworkReplacement,
          },
          size
        )
      : []
  const reuse =
    metadata.platform === 'darwin' && extendedReuse.length === 0
      ? readCoreUpdateReuse(original.velarosCoreReuse, size)
      : extendedReuse
  const {
    velarosCoreReuse: _reuse,
    velarosFrameworkReplacement: _replacement,
    ...nativeMetadata
  } = original
  return {
    bytes: Buffer.from(
      JSON.stringify({ ...nativeMetadata, files: [{ url, sha512, size }], path: url, sha512, size })
    ),
    seedId,
    fileName: url,
    ...(reuse.length ? { reuse } : {}),
  }
}
