// 用途：约定同一 Desktop 身份的首装规格、安装介质文件名和单套更新目录。
export function desktopProfile(value = process.env.VELAROS_DESKTOP_PROFILE ?? 'pro') {
  if (value !== 'lite' && value !== 'pro') throw new Error(`无效的 Desktop profile：${value}`)
  return value
}

export function editionName(profile) {
  return desktopProfile(profile) === 'lite' ? 'Lite' : 'Pro'
}

function artifactsForEdition(platform, arch, version, edition) {
  if (!/^[0-9][0-9A-Za-z.+_-]*$/u.test(version)) throw new Error(`Desktop 版本无效：${version}`)
  const prefix = `VelarOS-${edition}-${version}`
  switch (`${platform}-${arch}`) {
    case 'darwin-arm64':
      return {
        installer: `${prefix}-${arch}.dmg`,
        update: `${prefix}-${arch}-mac.zip`,
        metadata: 'latest-mac.yml',
      }
    case 'win32-x64':
      return {
        installer: `VelarOS-Setup-${edition}-${version}-${arch}.exe`,
        update: `${prefix}-win-${arch}.zip`,
        metadata: 'latest.yml',
      }
    case 'linux-x64':
      return { installer: `${prefix}-${arch}.AppImage`, metadata: 'latest-linux.yml' }
    default:
      throw new Error(`不支持的安装包目标：${platform}-${arch}`)
  }
}

export function nativeArtifacts(platform, arch, version, profile) {
  return artifactsForEdition(platform, arch, version, editionName(profile))
}

// 原生更新器使用固定的 latest 名称，同时保留规格专属快照，顺序构建两版不会串用。
export function updatePayload(value = process.env.VELAROS_DESKTOP_UPDATES ?? 'release') {
  if (value !== 'release' && value !== 'core') throw new Error(`无效的更新模式：${value}`)
  return value
}

export function coreArtifactName(platform, arch, version) {
  const { installer, update } = artifactsForEdition(platform, arch, version, 'Core')
  return update ?? installer
}

export function releaseMetadataName(metadata, version, profile, mode = 'release') {
  return metadata.replace(
    /\.yml$/u,
    `-${updatePayload(mode) === 'core' ? 'Core-' : ''}${editionName(profile)}-${version}.yml`
  )
}

export function releaseFiles(platform, arch, version, profile, mode = updatePayload()) {
  const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
  const files = [installer, releaseMetadataName(metadata, version, profile, mode)]
  if (mode === 'core') files.push(coreArtifactName(platform, arch, version))
  if (update) files.push(update, `${installer}.blockmap`)
  if (platform === 'darwin') files.push(`${update}.blockmap`)
  return files
}

// 核心更新独立输出。Windows 替换程序目录时从已核验种子恢复卸载与更新助手的引导程序。
export function coreBuilderConfig(base, platform) {
  const config = structuredClone(base)
  config.directories.output = 'artifacts/core'
  const key = { darwin: 'mac', win32: 'win', linux: 'linux' }[platform]
  if (!key) throw new Error(`不支持的核心更新平台：${platform}`)
  if (platform === 'win32') config.files.push('!node_modules/node-win-x64/bin/node.exe')
  config[key].artifactName = config[key].artifactName.replace(
    '${env.VELAROS_DESKTOP_EDITION}',
    'Core'
  )
  // AppImage expands its architecture placeholder to x86_64, while the
  // update catalog uses the same x64 target name as the full installers.
  if (platform === 'linux')
    config[key].artifactName = config[key].artifactName.replace('${arch}', 'x64')
  config[key].target = config[key].target.filter(
    ({ target }) => target === (platform === 'linux' ? 'AppImage' : 'zip')
  )
  return config
}
