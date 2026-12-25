// 按约定目录读取技能摘要。只保留已解析的根与相对入口，调用者不能用模型参数拼接路径。
import { lstat, open, readdir, realpath, mkdir, writeFile, rmdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { JSON_SCHEMA, load } from 'js-yaml'
import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'

import { PersonTemplateImportLimits } from '../../domain/rules/PeopleRules'
import { sha256Hex } from '../../utils/storage'

export interface SkillDocument {
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly scope: 'person' | 'project' | 'global'
  readonly root: string
  readonly path: string
  readonly owner?: string
}

const headerSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
})
const missing = z.object({ code: z.enum(['ENOENT', 'ENOTDIR']) })
export const skillFolders = ['skills', '.agents/skills', '.claude/skills']
const maxEntries = 512
const headerBytes = 8192

async function document(
  root: string,
  path: string,
  scope: SkillDocument['scope'],
  owner?: string
): Promise<SkillDocument | undefined> {
  const file = join(root, path)
  const info = await lstat(file)
  if (!info.isFile() || info.size > 1024 * 1024 || (await realpath(file)) !== file) return
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(info.size, headerBytes))
    const { bytesRead } = await handle.read(buffer)
    const text = buffer.toString('utf8', 0, bytesRead)
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u)?.[1]
    const fields = header ? headerSchema.parse(load(header, { schema: JSON_SCHEMA })) : {}
    const name = (fields.name?.trim() || basename(join(root, path, '..'))).slice(0, 100)
    const description = fields.description?.trim() || text.match(/^#\s+(.+)$/mu)?.[1]
    const summary = [name, description, fields.tags?.join(' ')]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 320)
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/gu, '-')
      .slice(0, 48)
    const hash = sha256Hex(JSON.stringify([owner ?? root, path])).slice(0, 16)
    return {
      id: [scope, slug, hash].join(':'),
      scope,
      name,
      summary,
      root,
      path,
      owner: scope === 'global' ? owner : undefined,
    }
  } finally {
    await handle.close()
  }
}

// 人员仓库已在导入时限制文件总量。遍历受管快照以识别多级分类和 skills/.curated 等目录。
// 进入技能根后停止下钻，避免把其示例、配套脚本里的 SKILL.md 重复发布。
async function personSkillPaths(root: string, signal: AbortSignal): Promise<string[]> {
  const pending = ['']
  const paths: string[] = []
  for (let index = 0; index < pending.length && paths.length < maxEntries; index++) {
    signal.throwIfAborted()
    const folder = pending[index]!
    const location = join(root, folder)
    const prefix = folder ? folder + '/' : ''
    if ((await realpath(location)) !== location) continue
    const entries = await readdir(location, { withFileTypes: true })
    if (entries.some((entry) => entry.isFile() && entry.name === 'SKILL.md')) {
      paths.push(prefix + 'SKILL.md')
      if (folder) continue
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (
        !entry.isDirectory() ||
        ['.git', 'node_modules', '__MACOSX', '__pycache__'].includes(entry.name)
      )
        continue
      if (pending.length >= PersonTemplateImportLimits.files) break
      if (!['assets', 'references', 'scripts'].includes(entry.name))
        pending.push(prefix + entry.name)
    }
  }
  return paths
}

/** 每个执行上下文只索引一次。独立目录、隐藏技能目录及单文件入口都限制在当前来源内。 */
export async function indexSkillDocuments(
  directory: string,
  scope: SkillDocument['scope'],
  signal: AbortSignal,
  owner?: string
): Promise<SkillDocument[]> {
  signal.throwIfAborted()
  const documents: SkillDocument[] = []
  let root: string
  try {
    root = await realpath(directory)
  } catch (error) {
    if (!missing.safeParse(error).success)
      Log.tag('SkillDocuments').warn('无法读取技能根目录', error)
    return []
  }
  const paths =
    scope === 'person'
      ? await personSkillPaths(root, signal)
      : scope === 'global'
        ? []
        : ['SKILL.md']
  for (const folder of scope === 'person' ? [] : skillFolders) {
    signal.throwIfAborted()
    const location = join(root, folder)
    try {
      if ((await realpath(location)) !== location || !(await lstat(location)).isDirectory())
        continue
      const entries = await readdir(location, { withFileTypes: true })
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (paths.length >= maxEntries) break
        if (entry.isDirectory()) paths.push(folder + '/' + entry.name + '/SKILL.md')
        if (entry.isFile() && entry.name === 'SKILL.md') paths.push(folder + '/SKILL.md')
      }
    } catch (error) {
      if (!missing.safeParse(error).success)
        Log.tag('SkillDocuments').warn('跳过无法索引的技能目录', error)
    }
  }
  for (const path of paths) {
    signal.throwIfAborted()
    try {
      const item = await document(root, path, scope, owner)
      if (item) documents.push(item)
    } catch (error) {
      if (!missing.safeParse(error).success)
        Log.tag('SkillDocuments').warn('跳过无法索引的技能入口', error)
    }
  }
  return documents
}

/** 只创建新目录，避免覆盖手工文件或跟随同名链接。 */
export async function writeNewSkill(
  root: string,
  slug: string,
  markdown: string,
  allowed: () => boolean,
  signal: AbortSignal
) {
  if (!/^[a-z][a-z0-9-]{1,47}$/u.test(slug) || !allowed()) return false
  signal.throwIfAborted()
  const directory = join(await realpath(root), 'skills')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if ((await realpath(directory)) !== directory) return false
  const folder = join(directory, slug)
  if (!allowed()) return false
  signal.throwIfAborted()
  try {
    await mkdir(folder, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  let saved = false
  try {
    if ((await realpath(folder)) !== folder || !allowed()) return false
    signal.throwIfAborted()
    await writeFile(join(folder, 'SKILL.md'), markdown, { flag: 'wx', mode: 0o600 })
    saved = true
    return true
  } finally {
    if (!saved)
      await rmdir(folder).catch((error) =>
        Log.tag('SkillDocuments').debug('保留发生变化的技能目录', error)
      )
  }
}
