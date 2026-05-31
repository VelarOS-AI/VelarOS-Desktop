import { GROUP_LABELS } from './test-catalog.overrides.mjs'
import { normalizePath } from './common.mjs'

function testPathSegments(relativePath) {
  const underTest = relativePath.replace(/^src\/test\//, '')
  return underTest
    .split('/')
    .filter((segment) => !/\.test\.(ts|mjs)$/.test(segment) && !/\.eval\.test\.ts$/.test(segment))
}

function inferAppGroup(relativePath) {
  const segments = testPathSegments(relativePath)
  const top = segments[0]

  if (top === 'archGuard') return 'arch-guard'
  if (top === 'packageScripts') return 'meta'
  if (top === 'quality') return 'quality'

  for (let index = segments.length - 1; index >= 1; index--) {
    const candidate = segments.slice(0, index + 1).join('/')
    if (GROUP_LABELS[candidate]) return candidate
  }

  return top
}

function classifyTestFile(relativePath) {
  const normalized = normalizePath(relativePath)

  if (normalized.startsWith('tests/eval/')) {
    return { tab: 'agent', area: 'eval', group: 'eval', runner: 'bun', needsBuild: false }
  }

  if (normalized.startsWith('packages/')) {
    const segments = normalized.split('/')
    const packageDir = segments[1]
    const packageName = `@velaros/${packageDir}`
    return {
      tab: 'pkg-test',
      area: 'packages',
      group: packageName,
      runner: 'node',
      needsBuild: true,
      packageDir: `packages/${packageDir}`,
    }
  }

  const group = inferAppGroup(normalized)
  const area = group.split('/')[0]
  return { tab: 'app-test', area, group, runner: 'bun', needsBuild: false }
}

function parseTestMetaBlock(content) {
  const blockMatch = content.match(/\/\*\*[\s\S]*?@test-meta([\s\S]*?)\*\//)
  if (!blockMatch?.[1]) return {}

  const meta = {}
  for (const line of blockMatch[1].split('\n')) {
    const trimmed = line.replace(/^\s*\*\s?/, '').trim()
    const kv = trimmed.match(/^([a-zA-Z]+)\s*:\s*(.+)$/)
    if (kv) meta[kv[1]] = kv[2].trim()
  }
  return meta
}

export { classifyTestFile, inferAppGroup, parseTestMetaBlock }
