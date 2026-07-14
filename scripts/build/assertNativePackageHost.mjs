// 用途：阻止在错误的宿主平台或架构上生成包含原生资源的正式安装包。
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TargetPlatforms = {
  darwin: { platform: 'darwin', arch: 'arm64', label: 'macOS arm64' },
  win32: { platform: 'win32', arch: 'x64', label: 'Windows x64' },
  linux: { platform: 'linux', arch: 'x64', label: 'Linux x64' },
}

function assertNativePackageHost(target, host = { platform: process.platform, arch: process.arch }) {
  const expected = TargetPlatforms[target]
  if (!expected) {
    throw new Error(`未知打包目标：${target}。可用目标：${Object.keys(TargetPlatforms).join(', ')}`)
  }

  if (host.platform !== expected.platform || host.arch !== expected.arch) {
    throw new Error(
      `拒绝在 ${host.platform}-${host.arch} 上生成 ${expected.label} 正式包。` +
      '原生模块、Whisper 和资源插件必须在目标系统原生构建，请改用对应系统或发布 CI。'
    )
  }

  return `${expected.platform}-${expected.arch}`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const target = process.argv[2]
  try {
    const platformKey = assertNativePackageHost(target)
    console.log(`✓ 原生打包宿主匹配：${platformKey}`)
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export { assertNativePackageHost }
