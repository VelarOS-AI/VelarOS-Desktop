// 按约定目录读取技能摘要。只保留已解析的根与相对入口，调用者不能用模型参数拼接路径。
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { JSON_SCHEMA, load } from 'js-yaml'
import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'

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
  const paths: string[] = scope === 'global' ? [] : ['SKILL.md']
  for (const folder of skillFolders) {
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
