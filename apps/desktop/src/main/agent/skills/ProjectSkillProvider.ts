import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { isBlank } from '@velaros/core'
import { AgentSkillRoleIds } from '@velaros/core/constants/skills'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { logRuntime } from '@velaros/core/logger'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'
import { listSkillDirResources, parseFrontmatter, parseFrontmatterList } from './SkillFileStore'

/**
 * 项目技能默认优先级：低于用户全局(60)与内置(100)——项目内随仓库走的 runbook
 * 意图最具体，索引截断时最先展示。frontmatter `priority:` 可覆盖。
 */
const ProjectSkillDefaultPriority = 50

/**
 * 项目级技能供应方：`<projectRoot>/.velaros/skills/*.md`，随仓库走的团队 runbook
 * （构建口令、发布流程等）。Claude Code 项目级 skills 的对等物。
 *
 * v1 作用域说明：扫描**所有已注册项目根**的并集，靠 workspaceSpaces=[Project] 挡住
 * 系统/浏览器空间；同一 project 空间会看到其他已注册项目的技能（根级精筛需要把
 * workspaceRoot 穿进 listSkillsForRole 调用方，留下一批）。同 id 时项目技能覆盖全局技能
 * （provider 注册顺序在 FileSkillProvider 之后）。
 */
class ProjectSkillProvider implements AgentSkillProvider {
  readonly id = 'project-skill-files'
  readonly kind: AgentSkillProvider['kind'] = 'project'
  readonly label = '项目技能文件'
  private readonly log = logRuntime.tag('ProjectSkillProvider')

  constructor(private readonly listProjectRoots: () => string[]) {}

  public listSkills(): AgentSkillDefinition[] {
    const definitions: AgentSkillDefinition[] = []
    for (const { root, filePath } of this.scanEntries()) {
      try {
        const { data, body } = parseFrontmatter(readFileSync(filePath, 'utf8'))
        if (isBlank(body.trim())) continue
        const isDirStyle = basename(filePath) === 'SKILL.md'
        const baseDir = isDirStyle ? dirname(filePath) : null
        const id = isDirStyle ? basename(dirname(filePath)) : basename(filePath, '.md')
        const parsedPriority = Number.parseInt(data.priority ?? '', 10)
        definitions.push(
          createSkillDefinition({
            id,
            label: data.name?.trim() || id,
            description: data.description?.trim(),
            provider: this,
            roleIds: [...AgentSkillRoleIds],
            priority: Number.isFinite(parsedPriority) ? parsedPriority : ProjectSkillDefaultPriority,
            markdown: body.trim(),
            workspaceSpaces: [WorkspaceSpaceKind.Project],
            argumentHint: data['argument-hint']?.trim(),
            baseDir,
            resourcePaths: baseDir ? listSkillDirResources(baseDir) : undefined,
            projectRoot: root,
            allowedTools: parseFrontmatterList(data['allowed-tools']),
          })
        )
      } catch (error) {
        this.log.warn('解析项目技能文件失败，忽略', { filePath, error })
      }
    }
    return definitions
  }

  /** 任一项目根下技能文件的增删改都会改变指纹，repository 据此失效重载。 */
  public getVersion(): string {
    return this.scanEntries()
      .map(({ filePath }) => {
        const stats = statSync(filePath, { throwIfNoEntry: false })
        const resourceVersion =
          basename(filePath) === 'SKILL.md'
            ? listSkillDirResources(dirname(filePath))
                .map((rel) => {
                  const resourceStats = statSync(join(dirname(filePath), rel), {
                    throwIfNoEntry: false,
                  })
                  return `${rel}:${resourceStats?.mtimeMs ?? 0}`
                })
                .join(',')
            : ''
        return `${filePath}:${stats?.mtimeMs ?? 0}:${stats?.size ?? 0}:${resourceVersion}`
      })
      .join('|')
  }

  public readSkillResource(skill: AgentSkillDefinition, resourcePath: string): Nullable<string> {
    const normalized = resourcePath.trim()
    if (!skill.baseDir || !skill.resourcePaths?.includes(normalized)) return null
    try {
      return readFileSync(join(skill.baseDir, normalized), 'utf8')
    } catch (error) {
      this.log.warn('读取项目技能资源失败', { skillId: skill.id, resourcePath: normalized, error })
      return null
    }
  }

  private scanEntries(): Array<{ root: string; filePath: string }> {
    const entries: Array<{ root: string; filePath: string }> = []
    for (const root of this.uniqueRoots()) {
      const dir = join(root, '.velaros', 'skills')
      if (!existsSync(dir)) continue
      try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue
          if (entry.isFile() && entry.name.endsWith('.md')) {
            entries.push({ root, filePath: join(dir, entry.name) })
            continue
          }
          if (entry.isDirectory() && existsSync(join(dir, entry.name, 'SKILL.md'))) {
            entries.push({ root, filePath: join(dir, entry.name, 'SKILL.md') })
          }
        }
      } catch (error) {
        this.log.warn('扫描项目技能目录失败', { dir, error })
      }
    }
    return entries.sort((a, b) => a.filePath.localeCompare(b.filePath))
  }

  private uniqueRoots(): string[] {
    try {
      return [...new Set(this.listProjectRoots().filter((root) => !!root?.trim()))]
    } catch (error) {
      this.log.warn('读取项目根列表失败', { error })
      return []
    }
  }
}

export { ProjectSkillProvider }
