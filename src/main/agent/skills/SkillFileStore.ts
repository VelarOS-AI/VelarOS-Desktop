import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, extname, join } from 'node:path'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'

import { storagePathService } from '../../storage/core/PathService'

/** 单个技能文件的解析结果（frontmatter + 正文）。 */
interface SkillFileRecord {
  /** slug = 文件名（不含 .md），也是全链路引用的 skill id。 */
  id: string
  name: string
  description: string
  version: Nullable<string>
  filePath: string
  updatedAt: number
  enabled: boolean
  /** 去掉 frontmatter 的正文。 */
  markdown: string
}

interface SkillFrontmatter {
  data: Record<string, string>
  body: string
}

interface SkillFileStoreDependencies {
  skillsDir?: () => string
}

const DisabledSkillStateFileName = '.disabled-skills.json'

/**
 * 解析 markdown 头部的 `---` frontmatter。
 * 只支持 `key: value` 字符串标量——技能元数据（name/description/version）足够。
 */
function parseFrontmatter(raw: string): SkillFrontmatter {
  const normalized = raw.replace(/^\uFEFF/, '')
  if (!normalized.startsWith('---')) return { data: {}, body: normalized }

  const end = normalized.indexOf('\n---', 3)
  if (end < 0) return { data: {}, body: normalized }

  const data: Record<string, string> = {}
  for (const line of normalized.slice(3, end).split('\n')) {
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    const value = line
      .slice(separator + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    if (key && value) data[key] = value
  }

  const bodyStart = normalized.indexOf('\n', end + 4)
  return { data, body: bodyStart < 0 ? '' : normalized.slice(bodyStart + 1) }
}

function formatSkillDisplayMarkdown(raw: string): string {
  return parseFrontmatter(raw).body.trimStart()
}

/** 从名称派生文件 slug（中英文保留，其余折叠成 -）。 */
function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9一-龥]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

/**
 * 文件式技能仓库：`storage/skills/<slug>.md`（frontmatter: name/description/version）。
 *
 * Claude Code 同款语义——文件在即已安装，删除即卸载；手动放文件同样生效。
 * list() 每次扫目录（小目录、同步 fs），按 path+mtime 缓存解析结果；
 * version() 随任何文件增删改变化，供 AgentSkillRepository 判断缓存失效。
 */
class SkillFileStore {
  private readonly log = logRuntime.tag('SkillFileStore')
  private readonly skillsDir: () => string
  private readonly parseCache = new Map<string, { mtimeMs: number; record: SkillFileRecord }>()
  private readonly listeners = new Set<() => void>()

  constructor(dependencies: SkillFileStoreDependencies = {}) {
    this.skillsDir = dependencies.skillsDir ?? (() => storagePathService.getSkillsDir())
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public list(): SkillFileRecord[] {
    const records: SkillFileRecord[] = []
    for (const filePath of this.scanFiles()) {
      const record = this.parseFile(filePath)
      if (record) records.push(record)
    }
    return records.sort((left, right) => left.id.localeCompare(right.id))
  }

  /** 内容版本指纹：任何文件的增删或 mtime/大小变化都会改变。 */
  public version(): string {
    const fileVersion = this.scanFiles()
      .map((filePath) => {
        const stats = statSync(filePath, { throwIfNoEntry: false })
        return `${basename(filePath)}:${stats?.mtimeMs ?? 0}:${stats?.size ?? 0}`
      })
      .join('|')
    const disabledStats = statSync(this.disabledStatePath(), { throwIfNoEntry: false })
    return [
      fileVersion,
      `disabled:${disabledStats?.mtimeMs ?? 0}:${disabledStats?.size ?? 0}`,
    ].join('|')
  }

  public isSkillEnabled(id: string): boolean {
    const normalizedId = this.normalizeSkillId(id)
    if (!normalizedId) return true
    return !this.readDisabledSkillIds().has(normalizedId)
  }

  public setSkillEnabled(id: string, enabled: boolean): void {
    const normalizedId = this.normalizeSkillId(id)
    if (!normalizedId) {
      throw new AppError('VALIDATION', '缺少技能 id。')
    }

    const disabledSkillIds = this.readDisabledSkillIds()
    const changed = enabled
      ? disabledSkillIds.delete(normalizedId)
      : !disabledSkillIds.has(normalizedId)
    if (!enabled) disabledSkillIds.add(normalizedId)
    if (!changed) return

    this.writeDisabledSkillIds(disabledSkillIds)
    this.parseCache.clear()
    this.notify()
  }

  /** 读取单个技能的原始文件内容（含 frontmatter），导出用。 */
  public readRaw(id: string): string {
    const filePath = this.filePathOf(id)
    if (!existsSync(filePath)) {
      throw new AppError('VALIDATION', `技能不存在：${id}`)
    }
    return readFileSync(filePath, 'utf8')
  }

  public get(id: string): Nullable<SkillFileRecord> {
    const filePath = this.filePathOf(id)
    return existsSync(filePath) ? this.parseFile(filePath) : null
  }

  /**
   * 从原始内容安装/覆盖技能。
   * frontmatter 必须有 name；id 未指定时从 name 派生 slug。
   */
  public saveContent(content: string, options: { id?: string } = {}): SkillFileRecord {
    const { data, body } = parseFrontmatter(content)
    const name = data.name?.trim()
    if (!name) {
      throw new AppError('VALIDATION', 'skill-frontmatter-name-missing')
    }
    if (body.isBlank) {
      throw new AppError('VALIDATION', 'skill-body-empty')
    }

    const id = options.id?.trim() || slugify(name)
    if (!id) {
      throw new AppError('VALIDATION', 'skill-id-invalid')
    }

    const filePath = this.filePathOf(id)
    // 临时文件 + rename，避免半写状态被并发扫描读到。
    const stagingPath = `${filePath}.tmp-${Date.now()}`
    writeFileSync(stagingPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8')
    renameSync(stagingPath, filePath)
    this.notify()

    const record = this.parseFile(filePath)
    if (!record) {
      throw new AppError('INTERNAL', `技能写入后解析失败:${id}`)
    }
    return record
  }

  /** 导入本地 md 文件（复制进 skills 目录）。 */
  public importFile(sourcePath: string): SkillFileRecord {
    if (extname(sourcePath).toLowerCase() !== '.md') {
      throw new AppError('VALIDATION', 'skill-import-md-only')
    }

    let content: string
    try {
      content = readFileSync(sourcePath, 'utf8')
    } catch {
      throw new AppError('VALIDATION', 'skill-import-unreadable')
    }
    return this.saveContent(content)
  }

  public remove(id: string): void {
    const filePath = this.filePathOf(id)
    if (!existsSync(filePath)) return
    rmSync(filePath, { force: true })
    this.parseCache.delete(filePath)
    const disabledSkillIds = this.readDisabledSkillIds()
    if (disabledSkillIds.delete(this.normalizeSkillId(id))) {
      this.writeDisabledSkillIds(disabledSkillIds)
    }
    this.notify()
  }

  /**
   * 一次性迁移：把旧配置式 skill 条目落成文件。
   * 用 marker 文件防止重复导入；已存在同名文件时跳过（用户文件优先）。
   */
  public migrateLegacyEntries(
    entries: ReadonlyArray<{ label?: unknown; description?: unknown; markdown?: unknown }>
  ): number {
    const markerPath = join(this.dir(), '.migrated-config-skills')
    if (existsSync(markerPath)) return 0

    let migrated = 0
    for (const entry of entries) {
      const label = trimmedStringOrEmpty(entry.label)
      const markdown = trimmedStringOrEmpty(entry.markdown)
      if (label.isBlank || markdown.isBlank) continue

      const id = slugify(label)
      if (!id || existsSync(this.filePathOf(id))) continue

      const description = trimmedStringOrEmpty(entry.description)
      const frontmatter = [
        '---',
        `name: ${label}`,
        ...(description ? [`description: ${description}`] : []),
        '---',
        '',
      ].join('\n')
      try {
        this.saveContent(`${frontmatter}${markdown}\n`, { id })
        migrated += 1
      } catch (error) {
        this.log.warn('迁移旧配置技能失败，跳过', { label, error })
      }
    }

    writeFileSync(markerPath, `${new Date().toISOString()}\n`, 'utf8')
    if (migrated > 0) this.log.info('已迁移旧配置技能为文件', { migrated })
    return migrated
  }

  private dir(): string {
    const dir = this.skillsDir()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return dir
  }

  private filePathOf(id: string): string {
    // 只允许纯 slug，防目录穿越。
    const safe = this.normalizeSkillId(id)
    return join(this.dir(), `${safe}.md`)
  }

  private disabledStatePath(): string {
    return join(this.dir(), DisabledSkillStateFileName)
  }

  private normalizeSkillId(id: string): string {
    return basename(id.trim())
  }

  private readDisabledSkillIds(): Set<string> {
    const statePath = this.disabledStatePath()
    if (!existsSync(statePath)) return new Set()

    try {
      const parsed: unknown = JSON.parse(readFileSync(statePath, 'utf8'))
      if (!isArray(parsed)) return new Set()
      return new Set(
        parsed
          .filter((entry): entry is string => isString(entry) && !entry.trim().isBlank)
          .map((entry) => this.normalizeSkillId(entry))
          .filter((entry) => !entry.isBlank)
      )
    } catch (error) {
      this.log.warn('读取技能禁用状态失败，忽略该状态文件', { error })
      return new Set()
    }
  }

  private writeDisabledSkillIds(disabledSkillIds: ReadonlySet<string>): void {
    writeFileSync(
      this.disabledStatePath(),
      `${JSON.stringifyPretty([...disabledSkillIds].sort())}\n`,
      'utf8'
    )
  }

  private scanFiles(): string[] {
    try {
      return readdirSync(this.dir())
        .filter((entry) => entry.endsWith('.md') && !entry.startsWith('.'))
        .map((entry) => join(this.dir(), entry))
    } catch (error) {
      this.log.warn('扫描技能目录失败', { error })
      return []
    }
  }

  private parseFile(filePath: string): Nullable<SkillFileRecord> {
    const stats = statSync(filePath, { throwIfNoEntry: false })
    if (!stats) return null

    const cached = this.parseCache.get(filePath)
    if (cached && cached.mtimeMs === stats.mtimeMs) return cached.record

    try {
      const { data, body } = parseFrontmatter(readFileSync(filePath, 'utf8'))
      const id = basename(filePath, '.md')
      const record: SkillFileRecord = {
        id,
        name: data.name?.trim() || id,
        description: data.description?.trim() ?? '',
        version: data.version?.trim() || null,
        filePath,
        updatedAt: Math.round(stats.mtimeMs),
        enabled: this.isSkillEnabled(id),
        markdown: body.trim(),
      }
      if (record.markdown.isEmpty) return null

      this.parseCache.set(filePath, { mtimeMs: stats.mtimeMs, record })
      return record
    } catch (error) {
      this.log.warn('解析技能文件失败，忽略该文件', { filePath, error })
      return null
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('技能变更监听器异常', { error })
      }
    }
  }
}

export { formatSkillDisplayMarkdown, parseFrontmatter, type SkillFileRecord, SkillFileStore }
export const skillFileStore = new SkillFileStore()
