import { isAbsolute, join, normalize, relative, sep } from 'node:path'

import { isBlank, isNumber, isPresent, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

import type {
  AppResourcePluginCapability,
  AppResourcePluginId,
  AppResourcePluginInstallSource,
  AppResourcePluginRuntime,
} from '@velaros/ipc'

import type { AppResourcePluginDescriptor, PluginArtifact } from '../types/ResourcesTypes'

// 闭集目录：键类型即 id 闭集，少一条编译红、多一条也编译红——`PluginDescriptors[id]` 因此
// 永远拿得到 descriptor，describePlugin 不必再对 undefined 设防。
export const PluginDescriptors: Record<AppResourcePluginId, AppResourcePluginDescriptor> = {
  codegraph: {
    id: 'codegraph',
    category: 'development-code',
    upstreamUrl: 'https://github.com/colbymchenry/codegraph',
    publisher: 'CodeGraph',
    enhancedCapabilities: ['workbench-code-graph', 'project-codegraph-actions'],
    fallbackCapability: 'language-service-fallback',
    fallbackReason: 'built-in-language-services',
    missingReason: 'codegraph-resource-missing',
  },
  markitdown: {
    id: 'markitdown',
    category: 'document',
    upstreamUrl: 'https://github.com/microsoft/markitdown',
    publisher: 'Microsoft',
    enhancedCapabilities: ['convert-document-to-markdown'],
    missingReason: 'markitdown-resource-missing',
  },
  computeruse: {
    id: 'computeruse',
    category: 'desktop-control',
    upstreamUrl: 'https://github.com/asweigart/pyautogui',
    publisher: 'PyAutoGUI',
    enhancedCapabilities: ['desktop-control'],
    systemPermissions: ['screenRecording', 'accessibility'],
    // 无兜底：未安装 = 桌面控制整体不可用（由权限网关引导安装）。
    missingReason: 'computeruse-resource-missing',
  },
  whisper: {
    id: 'whisper',
    category: 'speech',
    upstreamUrl: 'https://github.com/ggml-org/whisper.cpp',
    publisher: 'whisper.cpp',
    enhancedCapabilities: ['local-speech-to-text'],
    systemPermissions: ['microphone'],
    fallbackCapability: 'chromium-web-speech',
    fallbackReason: 'chromium-web-speech',
    missingReason: 'whisper-resource-missing',
  },
  lancedb: {
    id: 'lancedb',
    category: 'memory',
    upstreamUrl: 'https://github.com/lancedb/lancedb',
    publisher: 'LanceDB',
    enhancedCapabilities: ['memory-vector-search'],
    fallbackCapability: 'memory-text-search',
    fallbackReason: 'sqlite-fts',
    missingReason: 'lancedb-resource-missing',
  },
  'claude-agent': {
    id: 'claude-agent',
    category: 'external-agent',
    upstreamUrl: 'https://github.com/anthropics/claude-agent-sdk-typescript',
    publisher: 'Anthropic',
    enhancedCapabilities: ['claude-agent-runtime'],
    missingReason: 'claude-agent-resource-missing',
  },
  'codex-agent': {
    id: 'codex-agent',
    category: 'external-agent',
    upstreamUrl: 'https://github.com/openai/codex',
    publisher: 'OpenAI',
    enhancedCapabilities: ['codex-agent-runtime'],
    missingReason: 'codex-agent-resource-missing',
  },
  chatgpt: {
    id: 'chatgpt',
    category: 'external-agent',
    upstreamUrl: 'https://chatgpt.com',
    publisher: 'OpenAI',
    enhancedCapabilities: ['chatgpt-web-session-bridge'],
    missingReason: 'chatgpt-resource-missing',
  },
}

/** 根据物理安装与启停状态生成能力目录。 */
export function describeCapabilities(
  descriptor: AppResourcePluginDescriptor,
  state: { installed: boolean; enabled: boolean }
): AppResourcePluginCapability[] {
  const enhanced = descriptor.enhancedCapabilities.map(
    (capabilityId): AppResourcePluginCapability => {
      if (state.enabled) return { id: capabilityId, status: 'available' }

      return {
        id: capabilityId,
        status: 'disabled',
        reason: state.installed ? 'disabled-by-user' : descriptor.missingReason,
      }
    }
  )

  if (!descriptor.fallbackCapability) return enhanced

  return [...enhanced, { id: descriptor.fallbackCapability, status: 'fallback' }]
}

/** 按目录边界识别资源安装来源。 */
export function detectInstallSource(
  packageRoot: string,
  userRoot: string
): AppResourcePluginInstallSource {
  const normalized = normalize(packageRoot)
  const userInstallRoot = userRoot.trim()
  if (userInstallRoot && isContainedResourcePath(relative(userInstallRoot, normalized)))
    return 'user-data'

  const resourceMarkers = [
    join('build', 'electron', 'resources'),
    `${sep}Resources${sep}`,
    `${sep}resources${sep}`,
    `${sep}app.asar.unpacked${sep}`,
  ]
  if (resourceMarkers.some((marker) => normalized.includes(marker))) return 'app-resource'

  return 'node-package'
}

/** 相对路径必须落在同一目录的子树内。 */
function isContainedResourcePath(path: string): boolean {
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

/** 目录只暴露产品合同中的运行信息。 */
export function describeResourceRuntime(spec: AppResourcePluginRuntime): AppResourcePluginRuntime {
  return {
    packageRoot: spec.packageRoot,
    command: spec.command,
    moduleEntry: spec.moduleEntry,
    version: spec.version,
  }
}

/** 各插件在安装根下的目录，与资源包构建和定位器一致。 */
export const PluginToolDirs: Record<AppResourcePluginId, string> = {
  codegraph: 'codegraph',
  markitdown: 'markitdown',
  computeruse: 'computer-use',
  whisper: 'whisper',
  lancedb: 'lancedb',
  'claude-agent': 'claude-agent',
  'codex-agent': 'codex-agent',
  chatgpt: 'chatgpt',
}

/** 核对远端清单形状和产物路径，产物只能是基址下的一个压缩包文件。 */
export function resolvePluginArtifact(
  raw: unknown,
  id: AppResourcePluginId,
  platformKey: string,
  base: URL
): PluginArtifact {
  const plugins = asRecord(asRecord(raw)?.plugins)
  if (!plugins) throw new AppError('VALIDATION', 'manifest-invalid')
  const entry = asRecord(plugins[id])
  if (!entry) throw new AppError('VALIDATION', 'manifest-missing-plugin')
  const platforms = asRecord(entry.platforms)
  if (!platforms || !isString(entry.version) || isBlank(entry.version))
    throw new AppError('VALIDATION', 'manifest-invalid')
  const artifact = asRecord(platforms[platformKey])
  if (!artifact) throw new AppError('VALIDATION', 'artifact-unavailable-for-platform')
  const { file, sha256, size } = artifact
  if (
    !isString(file) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.gz$/u.test(file) ||
    !isString(sha256) ||
    !/^[a-fA-F0-9]{64}$/u.test(sha256) ||
    !isNumber(size) ||
    !Number.isSafeInteger(size) ||
    size <= 0
  )
    throw new AppError('VALIDATION', 'manifest-invalid')
  return {
    file,
    sha256: sha256.toLowerCase(),
    size,
    version: entry.version,
    url: new URL(file, base),
  }
}

/** 透传下载字节并累计进度，超过清单大小立即停止写入。 */
export async function* countArtifactBytes(
  chunks: AsyncIterable<Buffer>,
  expected: number,
  onProgress: (percent: number) => void
): AsyncGenerator<Buffer> {
  let received = 0
  let lastPercent = -1
  for await (const chunk of chunks) {
    received += chunk.byteLength
    if (received > expected) throw new AppError('VALIDATION', 'artifact-size-mismatch')
    const percent = Math.floor((received / expected) * 100)
    if (percent !== lastPercent) {
      lastPercent = percent
      onProgress(percent)
    }
    yield chunk
  }
  if (received !== expected) throw new AppError('VALIDATION', 'artifact-size-mismatch')
}
