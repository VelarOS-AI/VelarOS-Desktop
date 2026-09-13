// 用途：打包 Desktop 时取得校验过的官方 Extension Release；运行中的 Desktop 不走这条下载。
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { ChatGptPlugin } from './chatGptPluginPackager.mjs'

const ReleaseSha256 = 'd49377aa732f9d5323412c8b6a9e3391513ef5834eca5d03366bb7ee6df59461'
const ReleaseFileName = `VelarOS-Extension-${ChatGptPlugin.version}.zip`
const ReleaseMetadataUrl = new URL(
  `https://api.github.com/repos/VelarOS-AI/VelarOS-Releases/releases/tags/extension-v${ChatGptPlugin.version}`
)
const execFileAsync = promisify(execFile)

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

export async function resolveChatGptPluginReleaseArtifact({
  repositoryRoot,
  fetchImpl = fetch,
  token = process.env.VELAROS_RELEASE_REPO_TOKEN?.trim() ||
    process.env.GH_TOKEN?.trim() ||
    process.env.GITHUB_TOKEN?.trim() ||
    null,
}) {
  const cacheRoot = resolveGeneratedPath(repositoryRoot, 'buildCache', 'chatgpt-plugin')
  const artifactPath = join(cacheRoot, ReleaseFileName)
  const cached = await readFile(artifactPath).catch(() => null)
  if (cached && sha256(cached) === ReleaseSha256) {
    return { kind: 'artifact', path: artifactPath }
  }

  const resolvedToken = token || (await resolveGhToken())
  // 请求头里写 undefined 会被当成字符串 "undefined" 发出去：没有令牌就不带这个头。
  const requestHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'VelarOS-Desktop-build',
  }
  if (resolvedToken) requestHeaders.Authorization = `Bearer ${resolvedToken}`
  const metadataResponse = await fetchImpl(ReleaseMetadataUrl, { headers: requestHeaders })
  if (!metadataResponse.ok) {
    throw new Error(`读取网页 Agent 桥正式制品失败：HTTP ${metadataResponse.status}`)
  }
  const metadata = await metadataResponse.json()
  const asset = Array.isArray(metadata?.assets)
    ? metadata.assets.find((candidate) => candidate?.name === ReleaseFileName)
    : null
  if (typeof asset?.url !== 'string') {
    throw new Error(`ChatGPT 插件 Release 缺少资产：${ReleaseFileName}`)
  }
  const response = await fetchImpl(asset.url, {
    headers: { ...requestHeaders, Accept: 'application/octet-stream' },
  })
  if (!response.ok) {
    throw new Error(`下载 ChatGPT 插件制品失败：HTTP ${response.status}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = sha256(bytes)
  if (actual !== ReleaseSha256) {
    bytes.fill(0)
    throw new Error(`ChatGPT 插件制品 SHA-256 不匹配：${actual}`)
  }
  await mkdir(cacheRoot, { recursive: true })
  await writeFile(artifactPath, bytes)
  return { kind: 'artifact', path: artifactPath }
}

async function resolveGhToken() {
  try {
    const { stdout } = await execFileAsync('gh', ['auth', 'token'])
    return stdout.trim() || null
  } catch {
    return null
  }
}

export { ReleaseFileName, ReleaseMetadataUrl, ReleaseSha256 }
