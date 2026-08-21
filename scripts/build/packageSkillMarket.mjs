#!/usr/bin/env node
// 用途：把 resources/skills 内容打包成应用内技能市场分发产物。
// 把 resources/skills/ 下的技能 md 打成可分发市场：
//   dist-skills/<id>.md + skills-manifest.json（name/description/version/sha256）
//
// 供应用内技能市场运行时下载：
//   - 生产：上传到 GitHub Releases（SkillMarketClient 的默认 market base）
//   - 本地验证：VELAROS_SKILL_MARKET_BASE=file:///…/dist-skills 启动应用
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = join(repoRoot, 'resources/skills')
const outputRoot = join(repoRoot, 'dist-skills')

/** 与主进程 SkillFileStore.parseFrontmatter 同规则的简化解析。 */
function parseFrontmatter(raw) {
  if (!raw.startsWith('---')) return {}
  const end = raw.indexOf('\n---', 3)
  if (end < 0) return {}
  const data = {}
  for (const line of raw.slice(3, end).split('\n')) {
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    const value = line
      .slice(separator + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    if (key && value) data[key] = value
  }
  return data
}

function parseFrontmatterList(value) {
  const trimmed = value?.trim()
  if (!trimmed) return []
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed
  return inner
    .split(',')
    .map((entry) => entry.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}

const DesktopSkillSpaces = new Set(['system', 'project', 'browser', 'engine'])

await mkdir(outputRoot, { recursive: true })

const skills = []
for (const entry of (await readdir(sourceRoot)).filter((name) => name.endsWith('.md'))) {
  const sourcePath = join(sourceRoot, entry)
  const content = await readFile(sourcePath, 'utf8')
  const frontmatter = parseFrontmatter(content)
  if (!frontmatter.name) {
    console.warn(`skip ${entry}: frontmatter missing "name"`)
    continue
  }
  const spaces = parseFrontmatterList(frontmatter.spaces)
  if (spaces.length === 0) {
    throw new Error(`${entry}: frontmatter "spaces" must be present and non-empty`)
  }
  const unknownSpaces = spaces.filter((space) => !DesktopSkillSpaces.has(space))
  if (unknownSpaces.length > 0) {
    throw new Error(`${entry}: frontmatter contains unknown spaces: ${unknownSpaces.join(', ')}`)
  }

  const id = basename(entry, '.md')
  await copyFile(sourcePath, join(outputRoot, entry))
  skills.push({
    id,
    name: frontmatter.name,
    description: frontmatter.description ?? '',
    version: frontmatter.version ?? '0.0.0',
    file: entry,
    sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
  })
  console.log(`packaged skill: ${id} (${frontmatter.version ?? '0.0.0'})`)
}

await writeFile(
  join(outputRoot, 'skills-manifest.json'),
  `${JSON.stringify({ generatedAt: Date.now(), skills }, null, 2)}\n`
)
console.log(`manifest written: ${join(outputRoot, 'skills-manifest.json')}`)
