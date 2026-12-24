// 用途：约定双规格原生发布的物理文件、Cloud 产品归属与共享核心包的逻辑记录。
import { basename, extname } from 'node:path'
import { coreArtifactName, releaseFiles } from '../build/desktopProfile.mjs'

export const desktopEditions = [
  { profile: 'pro', softwareProduct: 'desktop' },
  { profile: 'lite', softwareProduct: 'desktop-lite' },
]
export const nativePlatformKeys = ['darwin-arm64', 'win32-x64', 'linux-x64']

export const softwareArtifactRules = new Map([
  ['.dmg', { platform: 'darwin', artifactRole: 'installer', format: 'dmg' }],
  ['.exe', { platform: 'win32', artifactRole: 'installer', format: 'exe' }],
  ['.AppImage', { platform: 'linux', artifactRole: 'installer', format: 'appimage' }],
  ['.zip', { platform: null, artifactRole: 'update-package', format: 'zip' }],
  ['.yml', { platform: null, artifactRole: 'update-metadata', format: 'yml' }],
  ['.blockmap', { platform: null, artifactRole: 'update-metadata', format: 'blockmap' }],
])

export function softwareArtifactRule(filePath) {
  const rule = softwareArtifactRules.get(extname(filePath))
  if (!rule) throw new Error(`不支持的软件发布资产：${filePath}`)
  if (basename(filePath).startsWith('VelarOS-Core-') && rule.format === 'appimage')
    return { ...rule, artifactRole: 'update-package' }
  return rule
}

export function macReleaseStatus(format) {
  return format === 'dmg' || format === 'zip' ? 'notarized' : 'verified'
}

export function desktopPlatformFiles(platform, arch, version) {
  const productsByFile = new Map()
  for (const { profile, softwareProduct } of desktopEditions) {
    for (const name of releaseFiles(platform, arch, version, profile, 'core')) {
      const products = productsByFile.get(name) ?? []
      products.push(softwareProduct)
      productsByFile.set(name, products)
    }
  }
  return productsByFile
}

// 同一物理文件只校验和上传一次；回执与 Cloud 目录显式登记每个可消费的产品。
export function productRecords(artifact, record) {
  return artifact.softwareProducts
    ? artifact.softwareProducts.map((softwareProduct) => ({ ...record, softwareProduct }))
    : [record]
}

export function physicalDesktopArtifacts(rows, platform, arch, version) {
  const expected = desktopPlatformFiles(platform, arch, version)
  const core = coreArtifactName(platform, arch, version)
  const physical = new Map()
  const remaining = new Map([...expected].map(([name, products]) => [name, new Set(products)]))
  for (const { softwareProduct, ...artifact } of rows) {
    const { fileName } = artifact
    if (
      artifact.platform !== platform ||
      artifact.arch !== arch ||
      artifact.version !== version ||
      !remaining.get(fileName)?.delete(softwareProduct)
    )
      throw new Error(
        `${platform}-${arch} v${version} 发布文件不属于该规格或重复：${softwareProduct}/${fileName}`
      )
    const rule = softwareArtifactRule(fileName)
    if (artifact.artifactRole !== rule.artifactRole || artifact.format !== rule.format) {
      throw new Error(`发布文件角色或格式不符：${fileName}`)
    }
    const previous = physical.get(fileName)
    if (
      previous &&
      (fileName !== core ||
        ['sha256', 'sizeBytes', 'signatureStatus', 'artifactRole', 'format', 'assetId'].some(
          (key) => previous[key] !== artifact[key]
        ))
    ) {
      throw new Error(`共享核心包的两条记录不一致：${fileName}`)
    }
    physical.set(fileName, { ...artifact, softwareProducts: expected.get(fileName) })
  }
  for (const [name, products] of remaining) {
    if (products.size)
      throw new Error(
        `${platform}-${arch} v${version} 缺少发布文件：${[...products].join(', ')}/${name}`
      )
  }
  return [...physical.values()]
}
