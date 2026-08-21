import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { parseFrontmatter, parseFrontmatterList } from '@velaros-ai/agent'
import { isEmpty, toNullable } from '@velaros-ai/core'

import { isWorkspaceSpaceKind } from '../../../shared/capabilities/DesktopCapabilityScopes'

/**
 * 随包内置技能目录的**目录名**——仓库里是 `resources/skills/`，打进 asar 后仍是 `resources/skills/`。
 *
 * 两种形态共用同一个名字不是巧合，是刻意的：`electron-builder.yml` 的 `files:` 直接把仓库根的
 * `resources/skills/**` 收进 asar，落点保持相对路径不变，于是 `app.getAppPath()` 拼上这一个常量在
 * 开发（仓库根）与打包（app.asar 内）两种形态下都命中，运行时不需要分支。改这个名字必须同时改
 * `electron-builder.yml` 的 files 条目——`scripts/checks/toolDescriptionBudget.mjs` 的第⑤步机械核对。
 */
const BundledSkillsDirectoryName = 'resources/skills'

/**
 * 随包内置技能的默认排序优先级：与"内置 catalog"同档（100，升序=靠前）。
 *
 * 故意排在用户手写文件技能（60）与 mod 技能（70）之后：索引截断时先让用户显式装的那些露头，
 * 泛化内置排最后。这与技能库装配序里的重名裁决是**同一条价值观的两面**（见 BundledSkillProvider）。
 */
const BundledSkillDefaultPriority = 100

/** 单个随包技能的解析结果（只读；没有 enabled 位——启停状态不住在这里，见 BundledSkillProvider）。 */
interface BundledSkillRecord {
  /** slug = 文件名（不含 .md），也是全链路引用的 skill id。 */
  id: string
  name: string
  description: string
  version: Nullable<string>
  /** 去掉 frontmatter 的正文。 */
  markdown: string
  argumentHint: Nullable<string>
  /** frontmatter `spaces:`；必填且非空。 */
  spaces: string[]
  priority: Nullable<number>
  /** frontmatter `allowed-tools:`，空 = 不限制。 */
  allowedTools: string[]
  filePath: string
  updatedAt: number
}

/** 一个被跳过的文件及原因；调用方负责记日志/报红——本模块自己不吞错也不打日志。 */
interface BundledSkillDefect {
  file: string
  reason: string
}

interface BundledSkillScan {
  records: BundledSkillRecord[]
  defects: BundledSkillDefect[]
  /** 内容指纹：文件增删或 mtime/大小变化都会改变（asar 内 mtime 恒定，因此打包后天然稳定）。 */
  fingerprint: string
}

/**
 * 扫描随包内置技能目录。
 *
 * ## 只认平铺 `<id>.md`
 * 与 `scripts/build/packageSkillMarket.mjs` 的枚举面**逐字对齐**：那个打包器也只认平铺 md。
 * 两边同形是有意的——技能市场分发的产物与随包内置的产物是同一批文件的两个出口，出口口径
 * 不一致就会出现"市场里有、随包没有"（或反过来）的静默差集。将来要支持目录式随包技能，
 * 必须两个出口一起改。
 *
 * ## 缺 name 视同不存在
 * 打包器遇到 frontmatter 缺 `name` 会 `skip`，跳过 = 用户下不到。这里同样跳过并记一条 defect，
 * 让"能被枚举出来"在两个出口下是同一个判据——门（第④步）正是照着这个判据验可达性的。
 *
 * ## 失败方向
 * 目录不可读、单个文件读坏，一律降级成"这一项缺席 + 一条 defect"，绝不抛：随包目录一旦在某个
 * 打包形态下缺位，代价应该是少几个技能加一行警告，不是整条技能链路瘫痪。
 */
function scanBundledSkills(root: Nullable<string>): BundledSkillScan {
  if (!root || !existsSync(root)) return {
      records: [],
      defects: root ? [{ file: root, reason: '随包技能目录不存在' }] : [],
      fingerprint: 'absent',
    }

  const records: BundledSkillRecord[] = []
  const defects: BundledSkillDefect[] = []
  const fingerprintParts: string[] = []

  let entries: string[]
  try {
    entries = readdirSync(root).filter((name) => name.endsWith('.md') && !name.startsWith('.'))
  } catch (error) {
    return {
      records: [],
      defects: [{ file: root, reason: `读取随包技能目录失败：${String(error)}` }],
      fingerprint: 'unreadable',
    }
  }

  for (const entry of entries.sort()) {
    const filePath = join(root, entry)
    const stats = statSync(filePath, { throwIfNoEntry: false })
    fingerprintParts.push(`${entry}:${stats?.mtimeMs ?? 0}:${stats?.size ?? 0}`)

    let raw: string
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch (error) {
      defects.push({ file: entry, reason: `读取失败：${String(error)}` })
      continue
    }

    const { data, body } = parseFrontmatter(raw)
    const name = data.name?.trim()
    if (!name) {
      defects.push({ file: entry, reason: 'frontmatter 缺 name，打包器会跳过它' })
      continue
    }

    const priority = Number.parseInt(data.priority ?? '', 10)
    const spaces = parseFrontmatterList(data.spaces).map((space) => space.toLowerCase())
    if (isEmpty(spaces)) {
      defects.push({ file: entry, reason: 'frontmatter 缺必填的 spaces' })
      continue
    }
    const unknownSpaces = spaces.filter((space) => !isWorkspaceSpaceKind(space))
    if (!isEmpty(unknownSpaces)) {
      defects.push({
        file: entry,
        reason: `frontmatter 含未知 spaces：${unknownSpaces.join(', ')}`,
      })
      continue
    }
    records.push({
      id: basename(entry, '.md'),
      name,
      description: data.description?.trim() ?? '',
      version: toNullable(data.version?.trim()),
      markdown: body.trimStart(),
      argumentHint: toNullable(data['argument-hint']?.trim()),
      spaces,
      priority: Number.isFinite(priority) ? priority : null,
      allowedTools: parseFrontmatterList(data['allowed-tools']),
      filePath,
      updatedAt: stats?.mtimeMs ?? 0,
    })
  }

  return { records, defects, fingerprint: fingerprintParts.join('|') }
}

export { BundledSkillDefaultPriority, BundledSkillsDirectoryName, scanBundledSkills }
export type { BundledSkillDefect, BundledSkillRecord }
