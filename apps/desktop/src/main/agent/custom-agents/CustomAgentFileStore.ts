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
import { basename, join } from 'node:path'

import { parseFrontmatter } from '@velaros-ai/agent'
import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'
import type { ThinkingDepth, ToolCategoryId } from '@velaros-ai/core/types'
import type {
  CustomSubAgentDefinition,
  CustomSubAgentDescriptor,
} from '@velaros-ai/core/types/subAgentTask'

import { storagePathService } from '../../storage/core/PathService'
import { AllDesktopToolCategoryIds, isDesktopSubAgentTypeId } from '../DesktopAgentRuntimePolicy'

interface CustomAgentFileStoreDependencies {
  agentsDir?: () => string
}

/** 从名称派生文件 slug（与 SkillFileStore 同规则：中英文保留，其余折叠成 -）。 */
function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9一-龥]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

function parseToolCategories(raw: LooseOptional<string>): Nullable<ToolCategoryId[]> {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const known = new Set<string>(AllDesktopToolCategoryIds)
  const categories = trimmed
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item): item is ToolCategoryId => known.has(item))
  return isEmpty(categories) ? null : [...new Set(categories)]
}

function parseReadonly(raw: LooseOptional<string>): Nullable<boolean> {
  const normalized = raw?.trim().toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  return null
}

const EffortValues = new Set<string>(['fast', 'balanced', 'deep'])

function isThinkingDepth(value: string): value is ThinkingDepth {
  return EffortValues.has(value)
}

/** 解析 reasoning effort（思考力度档）；无效/缺省返回 null（继承会话 effort）。 */
function parseEffort(raw: LooseOptional<string>): Nullable<ThinkingDepth> {
  const normalized = raw?.trim().toLowerCase()
  return normalized && isThinkingDepth(normalized) ? normalized : null
}

/**
 * 文件式自定义子智能体仓库：`storage/agents/<slug>.md`。
 *
 * frontmatter：name（必填）、description（必填——它是主 Agent 判断"何时该派"的
 * 唯一依据，缺失即不生效，防止无边界的派发诱饵）、base（内置类型，缺省 general）、
 * tools（逗号分隔工具分类，覆盖 base 默认）、model、effort（fast/balanced/deep 思考力度）、
 * readonly。正文 = 子 Agent 提示词。
 *
 * 与 SkillFileStore 同语义：文件在即已安装，删除即卸载；手动放文件同样生效。
 */
class CustomAgentFileStore {
  private readonly log = logRuntime.tag('CustomAgentFileStore')
  private readonly agentsDir: () => string
  /**
   * 解析缓存。失效键是 **mtime + size**，与 {@link version} 判变用的键同源——
   * 只看 mtime 会在"同一时间刻度内覆写"时读回上一版解析（文件系统 mtime 粒度可粗到秒级），
   * 表现为改完 agent 文件后行为没变、重启才生效。
   */
  private readonly parseCache = new Map<
    string,
    { fingerprint: string; record: CustomSubAgentDefinition }
  >()
  private readonly listeners = new Set<() => void>()

  constructor(dependencies: CustomAgentFileStoreDependencies = {}) {
    this.agentsDir = dependencies.agentsDir ?? (() => storagePathService.getAgentsDir())
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public list(): CustomSubAgentDefinition[] {
    const records: CustomSubAgentDefinition[] = []
    for (const filePath of this.scanFiles()) {
      const record = this.parseFile(filePath)
      if (record) records.push(record)
    }
    return records.sort((left, right) => left.id.localeCompare(right.id))
  }

  public listDescriptors(): CustomSubAgentDescriptor[] {
    return this.list().map((record) => ({
      id: record.id,
      name: record.name,
      description: record.description,
      base: record.base,
      updatedAt: record.updatedAt,
    }))
  }

  /** 内容版本指纹：任何文件的增删或 mtime/大小变化都会改变。 */
  public version(): string {
    return this.scanFiles()
      .map((filePath) => {
        const stats = statSync(filePath, { throwIfNoEntry: false })
        return `${basename(filePath)}:${stats?.mtimeMs ?? 0}:${stats?.size ?? 0}`
      })
      .join('|')
  }

  /** 读取单个 agent 的原始文件内容（含 frontmatter），预览/导出用。 */
  public readRaw(id: string): string {
    const filePath = this.filePathOf(id)
    if (!existsSync(filePath)) {
      throw new AppError('VALIDATION', `自定义子智能体不存在：${id}`)
    }
    return readFileSync(filePath, 'utf8')
  }

  public get(id: string): Nullable<CustomSubAgentDefinition> {
    const filePath = this.filePathOf(id)
    return existsSync(filePath) ? this.parseFile(filePath) : null
  }

  /**
   * 从原始内容安装/覆盖自定义 agent。
   * frontmatter 必须有 name 和 description；id 未指定时从 name 派生 slug。
   */
  public saveContent(content: string, options: { id?: string } = {}): CustomSubAgentDefinition {
    const { data, body } = parseFrontmatter(content)
    const name = data.name?.trim()
    if (!name) {
      throw new AppError('VALIDATION', 'agent-frontmatter-name-missing')
    }
    if (!data.description?.trim()) {
      throw new AppError('VALIDATION', 'agent-frontmatter-description-missing')
    }
    if (data.base && !isDesktopSubAgentTypeId(data.base.trim())) {
      throw new AppError('VALIDATION', `agent-base-invalid: ${data.base}`)
    }
    if (body.trim() === '') {
      throw new AppError('VALIDATION', 'agent-body-empty')
    }

    const id = options.id?.trim() || slugify(name)
    if (!id) {
      throw new AppError('VALIDATION', 'agent-id-invalid')
    }
    if (isDesktopSubAgentTypeId(id)) {
      throw new AppError('VALIDATION', `agent-id-conflicts-builtin: ${id}`)
    }

    const filePath = this.filePathOf(id)
    // 临时文件 + rename，避免半写状态被并发扫描读到。
    const stagingPath = `${filePath}.tmp-${Date.now()}`
    writeFileSync(stagingPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8')
    renameSync(stagingPath, filePath)

    // 解析成功之后才广播：反过来写的话，写进一个解析不过的文件会先让订阅者刷新一遍，
    // 再把 INTERNAL 抛给调用方——世界已经动了，调用方却被告知失败。
    const record = this.parseFile(filePath)
    if (!record) {
      throw new AppError('INTERNAL', `自定义子智能体写入后解析失败：${id}`)
    }
    this.notify()
    return record
  }

  /** 导入本地 md 文件（复制进 agents 目录）。 */
  public importFile(sourcePath: string): CustomSubAgentDefinition {
    let content: string
    try {
      content = readFileSync(sourcePath, 'utf8')
    } catch {
      throw new AppError('VALIDATION', 'agent-import-unreadable')
    }
    return this.saveContent(content)
  }

  public remove(id: string): void {
    const filePath = this.filePathOf(id)
    if (!existsSync(filePath)) return
    rmSync(filePath, { force: true })
    this.parseCache.delete(filePath)
    this.notify()
  }

  private dir(): string {
    const dir = this.agentsDir()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return dir
  }

  private filePathOf(id: string): string {
    // 只允许纯 slug，防目录穿越。
    const safe = basename(id.trim())
    return join(this.dir(), `${safe}.md`)
  }

  private scanFiles(): string[] {
    try {
      return readdirSync(this.dir())
        .filter((entry) => entry.endsWith('.md') && !entry.startsWith('.'))
        .map((entry) => join(this.dir(), entry))
    } catch (error) {
      this.log.warn('扫描自定义子智能体目录失败', { error })
      return []
    }
  }

  private parseFile(filePath: string): Nullable<CustomSubAgentDefinition> {
    const stats = statSync(filePath, { throwIfNoEntry: false })
    if (!stats) return null

    const fingerprint = `${stats.mtimeMs}:${stats.size}`
    const cached = this.parseCache.get(filePath)
    if (cached?.fingerprint === fingerprint) return cached.record

    try {
      const { data, body } = parseFrontmatter(readFileSync(filePath, 'utf8'))
      const id = basename(filePath, '.md')
      // 与内置类型同名的文件直接忽略：内置语义永远优先，避免"影子内置类型"。
      if (isDesktopSubAgentTypeId(id)) {
        this.log.warn('自定义子智能体 id 与内置类型冲突，忽略该文件', { id })
        return null
      }
      const description = data.description?.trim() ?? ''
      const markdown = body.trim()
      // description 是主 Agent 的派发判据，缺失即视为未安装（防滥用闸门之一）。
      if (description === '' || markdown === '') return null

      const rawBase = data.base?.trim()
      const record: CustomSubAgentDefinition = {
        id,
        name: data.name?.trim() || id,
        description,
        base: rawBase && isDesktopSubAgentTypeId(rawBase) ? rawBase : 'general',
        toolCategories: parseToolCategories(data.tools),
        model: data.model?.trim() || null,
        effort: parseEffort(data.effort),
        readonly: parseReadonly(data.readonly),
        promptMarkdown: markdown,
        filePath,
        updatedAt: Math.round(stats.mtimeMs),
      }

      this.parseCache.set(filePath, { fingerprint, record })
      return record
    } catch (error) {
      this.log.warn('解析自定义子智能体文件失败，忽略该文件', { filePath, error })
      return null
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('自定义子智能体变更监听器异常', { error })
      }
    }
  }
}

export { CustomAgentFileStore }
export const customAgentFileStore = new CustomAgentFileStore()
