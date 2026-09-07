#!/usr/bin/env bun
// 用途：构造级探针——守住模型面工具描述的软预算与 companion skill 指向。
/**
 * 工具复杂度预算门（docs/design-principles.md §8）。
 *
 * ## 为什么落在 Desktop 的构建期检查，而不是运行时注册断言
 *
 * 两条判据：
 *  1. **技能目录是宿主产物**。`usageSkillId` 指向 `resources/skills/<id>.md`，Platform 包在定义期
 *     看不到它，只能由宿主侧回答「这个 id 有没有对应技能」。
 *  2. **运行时 fail-closed 会砖化工具面**。在 `ToolRegistry.register` 里因为「技能不存在」拒绝注册，
 *     等于让一条指路信息把工具本体一起干掉——按拦截三分法这不是「不可逆安全边界」，不该走运行时
 *     硬门（docs/design-principles.md §7）。写错 id 的正确后果是**开发者的门变红**，不是用户的工具消失。
 *
 * ## 这道门验的是「可达」，不是「文件在」（2026-08-08 修）
 *
 * 上一版判据是 `existsSync(resources/skills/<id>.md)`。那时随包技能根本没有送达通道——目录既不打进
 * 应用包也不播种，运行时只扫 `<userData>/storage/skills`——于是门全绿而默认路径上每个指针都 404。
 * **门给了错误的安全感**：它验的是仓库里有没有这份文书，模型问的是运行时拿不拿得到。
 *
 * 现在改成走**运行时同一个枚举器**：直接 import 随包技能供应方的纯扫描函数
 * （`src/main/agent/skills/BundledSkillCatalog.ts`，刻意不 import electron，
 * 因此 bun 能直接跑），问它「这个 id 会不会出现在随包目录的枚举结果里」。文件被挪走/改名、
 * frontmatter 掉了 `name`（枚举器与打包器都会跳过）、目录整个不见——三种断法都让它变红。
 * 再加第⑤步核对打包纳入：`electron-builder.yml` 少了那一行，开发版仍然能跑但打包版全 404，
 * 这正是本次事故那一类「两种形态行为不同」的断链，必须由门而不是由用户发现。
 *
 * 软预算本身的闸在 Platform 的 `buildToolContractDescription`（定义期即抛），所以本探针的第①步
 * 只要**把全部一方工具集合 import 进来**，那道闸就会真的响——否则它只在 app 启动时才生效，
 * CI 看不见。第②③④步做宿主侧才能做的事：契约字段与内嵌指针两条技能指路的存在性、豁免清单可见性。
 *
 * ## 为什么第③步要单独扫「内嵌 `skill:<id>` 指针」
 *
 * `usageSkillId` 是**契约字段**，第②步查得到它。但同一条指路信息还有两个**内嵌**出口——
 * 提示词段正文（`能力已开启，先读取 skill:x`）和工具描述正文（`复杂 widget 先读取 skill:x`）——
 * 它们只是普通字符串，契约层看不见。真实事故：`skill:html-artifact-output` 与
 * `skill:widget-visual-output` 被这两个出口引用了很久，`resources/skills/` 里却根本没有对应文书，
 * 模型照着提示词去 `tooling:read` 稳定拿 404。第②步全绿，因为这两个指针一个 `usageSkillId`
 * 都没占。**指针写在哪不改变它是指针这件事**，所以门按「模型能看到的文本」扫，不按字段扫。
 *
 * 只认 `skill:<kebab-id>` 这一种形态；`skill:<scope>:<id>`（如 `skill:global:coding-style`）是
 * 工具面技能页 id 的另一套命名空间，不指向 `resources/skills/`，按前瞻的冒号排除掉。
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BundledSkillsDirectoryName,
  scanBundledSkills,
} from '../../src/main/agent/skills/BundledSkillCatalog.ts'
import { DesktopBundledModCatalog } from '../../src/mods/catalog.ts'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const RootDirectory = resolve(ScriptDirectory, '../..')
const SkillMarketDirectory = resolve(RootDirectory, BundledSkillsDirectoryName)

/** 与 Platform `ToolDescriptionBudgetChars` 同值；改一处必须改两处（这里是宿主侧的报表口径）。 */
const ToolDescriptionBudgetChars = 1_800

/**
 * 一方工具集合的显式清单。
 *
 * 刻意不做「扫描所有导出、猜哪个是工具集合」的启发式：门要么明确知道自己在守什么，
 * 要么就会在某个包换了导出名之后静默漏掉半个工具面还继续报绿。新增工具包时在这里加一行。
 */
const ToolCollectionSources = [
  ['@velaros-ai/agent', ['activeDirectiveTools', 'agentWorkflowTools', 'backgroundJobTools', 'categoriesTools', 'confirmationTools', 'contextDistillTools', 'contextRetrievalTools', 'dispatchAgentTools', 'goalTools', 'plansTools']],
  ['@velaros-ai/browser/tools', ['browserTools']],
  ['@velaros-ai/computer/tools', ['computerTools']],
  ['@velaros-ai/memory', ['memoryTools']],
  ['@velaros-ai/memory/knowledge', ['knowledgeTools']],
  ['@velaros-ai/office/tools', ['officeTools']],
  ['@velaros-ai/project/agent', ['projectFileTools', 'projectCodeTools', 'projectChangeTools', 'projectExecutionTools']],
  ['@velaros-ai/system', ['systemFileTools', 'systemExecutionTools', 'systemProcessTools', 'systemDesktopTools']],
  ['../../src/main/tools/collections/builtin/Collection.ts', ['interactionTools', 'planningTools']],
  ['../../src/mods/flagged-tasks/main/tools/FlagTask.tool.ts', ['flagTaskTools']],
  ['../../src/mods/scheduled-tasks/main/tools/ScheduledTask.tool.ts', ['scheduledTaskProposalTools', 'scheduledTaskManagementTools']],
  ['../../src/main/tools/collections/richOutput/Collection.ts', ['richOutputTools']],
  ['../../src/main/tools/collections/Widget.tool.ts', ['widgetTools']],
]

console.log('toolDescriptionBudget: 模型面工具描述软预算与 companion skill 探针')

// ① 把全部一方工具集合 import 进来——Platform 的定义期软预算闸在这一步真的执行。
const tools = new Map()
for (const [specifier, exportNames] of ToolCollectionSources) {
  const target = specifier.startsWith('.')
    ? new URL(specifier, import.meta.url).href
    : specifier
  const module = await import(target)
  for (const exportName of exportNames) {
    const collection = module[exportName]
    if (!collection) {
      console.error(`toolDescriptionBudget: ${specifier} 没有导出 ${exportName}；清单已经与实现漂移。`)
      process.exit(1)
    }

    for (const [name, tool] of Object.entries(collection)) {
      // 同一个工具可能被多个集合复导出（例如 project 的三个职责包）；描述同源，取一次即可。
      if (!tools.has(name)) tools.set(name, tool)
      for (const [profileId, surface] of Object.entries(tool.surfaces ?? {})) {
        if (surface) tools.set(`${name}.${profileId}`, surface)
      }
    }
  }
}

console.log(`  ok - ① ${tools.size} 个模型面描述全部通过定义期预算闸`)

/**
 * 随包技能目录的**运行时枚举结果**——门与产品共用同一个扫描器，不在这里另写一套 existsSync。
 * 另写一套的代价就是上一版事故：门按自己那套判据全绿，运行时按另一套拿 404。
 */
const bundledScan = scanBundledSkills(SkillMarketDirectory)
const bundledSkillIds = new Set(bundledScan.records.map((record) => record.id))
const officialModSkillIds = new Set(
  DesktopBundledModCatalog.flatMap(({ createDefinition }) =>
    Object.keys(createDefinition().bindings.skills ?? {})
  )
)
const bundledDefectByFile = new Map(
  bundledScan.defects.map((defect) => [defect.file, defect.reason])
)

/**
 * 一个 skill id 在**默认路径上**（不做任何手动安装）能不能真的被模型读到；能则返回 null。
 *
 * 判据只有一条，且是运行时口径：随包技能供应方枚举得出来吗。枚举不出来的三种断法——文件不在、
 * 文件名对不上、frontmatter 缺 `name`（枚举器与市场打包器都跳过）——在这里是同一种红。
 */
function resolveSkillDocumentDefect(skillId) {
  if (bundledSkillIds.has(skillId) || officialModSkillIds.has(skillId)) return null

  const skipped = bundledDefectByFile.get(`${skillId}.md`)
  if (skipped) return `随包技能枚举跳过了 ${BundledSkillsDirectoryName}/${skillId}.md：${skipped}`

  return (
    `随包技能供应方在 ${BundledSkillsDirectoryName}/ 与官方 Mod bindings 中都枚举不到 ${skillId}`
    + `（默认路径上模型 tooling:read 会拿 404）`
  )
}

// ② usageSkillId 必须指向真实技能文书。
const skillViolations = []
const declaredSkillIds = new Set()
for (const [name, tool] of tools) {
  const skillId = tool.usageSkillId
  if (!skillId) continue

  declaredSkillIds.add(skillId)
  const defect = resolveSkillDocumentDefect(skillId)
  if (defect) skillViolations.push(`${name}: usageSkillId="${skillId}" ${defect}。`)
}

if (skillViolations.length > 0) {
  console.error('toolDescriptionBudget: companion skill 指向失败：')
  for (const violation of skillViolations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log(`  ok - ② ${declaredSkillIds.size} 个 companion skill 在默认路径上全部可达`)

// ③ 内嵌 `skill:<id>` 指针必须指向真实技能文书（见文件头「为什么第③步要单独扫」）。
//    两个已知内嵌源：内置提示词段正文 + 工具描述正文。
const EmbeddedSkillPointerPattern = /\bskill:([a-z0-9][a-z0-9-]*)(?![:\w-])/g

function collectEmbeddedSkillPointers(text, origin, sink) {
  if (typeof text !== 'string' || !text) return

  for (const match of text.matchAll(EmbeddedSkillPointerPattern)) {
    const origins = sink.get(match[1]) ?? new Set()
    origins.add(origin)
    sink.set(match[1], origins)
  }
}

/**
 * 内置提示词段的**渲染文本**（不是源码）——门守的是「模型真会看到的那句话」。
 *
 * 段的 `render(context)` 只读 `facts` / `chatConfig`，给一份空上下文即可拿到全部谓词无关的正文；
 * 谓词（`when`）刻意不执行：一条指针写在「能力开启时才注入」的段里，它照样是指针。
 *
 * 扫描面**只有内置段**（`createBuiltInPromptSegments`）：运行态段与宿主贡献的段需要一整份
 * 会话快照才能构造，本探针不装配运行时。写这行时全仓的内嵌指针都在内置段与工具描述里；
 * 若哪天宿主侧的提示词贡献者也开始写 `skill:x`，在这里加一个来源，别把门当成已经扫全了。
 */
async function collectBuiltInPromptSegmentText() {
  const { createBuiltInPromptSegments } = await import('@velaros-ai/agent')
  const renderContext = { chatConfig: {}, facts: {}, overrides: [] }

  return createBuiltInPromptSegments().map((segment) => ({
    origin: `prompt 段 ${segment.id}`,
    text: segment.render(renderContext) ?? '',
  }))
}

const embeddedPointers = new Map()
for (const { origin, text } of await collectBuiltInPromptSegmentText())
  collectEmbeddedSkillPointers(text, origin, embeddedPointers)
for (const [name, tool] of tools)
  collectEmbeddedSkillPointers(tool.description, `工具 ${name} 描述`, embeddedPointers)
// 第三个内嵌源：**技能正文自己**。技能之间互相指路（「写 update 之前先读 skill:x」）与工具描述
// 指路是同一件事——都是模型会照着去 tooling:read 的文本。漏掉这一源的代价刚被实测过：
// 技能间引用只被另一份技能正文消费时，把目标文件挪走也必须让门禁报错。
for (const record of bundledScan.records)
  collectEmbeddedSkillPointers(record.markdown, `技能 ${record.id} 正文`, embeddedPointers)

const pointerViolations = []
for (const [skillId, origins] of [...embeddedPointers].sort(([left], [right]) =>
  left.localeCompare(right)
)) {
  const defect = resolveSkillDocumentDefect(skillId)
  if (defect) pointerViolations.push(`skill:${skillId}（引用自 ${[...origins].sort().join('、')}）${defect}。`)
}

if (pointerViolations.length > 0) {
  console.error('toolDescriptionBudget: 内嵌 skill 指针指向失败（模型会照着它 tooling:read 拿 404）：')
  for (const violation of pointerViolations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log(`  ok - ③ ${embeddedPointers.size} 个内嵌 skill 指针在默认路径上全部可达`)

// ④ 超预算清单必须留在明面上。能走到这一步说明它们都带了合法豁免（否则第①步就抛了），
//    但豁免是判决的例外，不是默认值——把它印出来，让每次门跑都能看见例外集合有没有变大。
const overBudget = [...tools]
  .filter(([, tool]) => tool.description.length > ToolDescriptionBudgetChars)
  .sort(([, left], [, right]) => right.description.length - left.description.length)

for (const [name, tool] of overBudget) {
  console.log(`  waived - ${name}（${tool.description.length} 字符，已声明 descriptionBudgetWaiver）`)
}

// ⑤ 随包技能必须真的被打进应用包。
//    开发形态下第②③步已经证明「运行时枚举得到」，但打包形态多一跳：`electron-builder.yml` 的
//    `files:` 收不收这个目录。少了那一行，开发版照常绿、打包版每个指针全 404——正是本次事故
//    那一类「两种形态行为不同」的断链，只能由门抓。
const builderConfigPath = resolve(RootDirectory, 'electron-builder.yml')
const builderConfig = readFileSync(builderConfigPath, 'utf8').replace(/\r\n?/gu, '\n')
const builderFilesBlock = /\nfiles:\n((?:[ \t]+.*\n|\n)*)/u.exec(builderConfig)
const bundledSkillsGlob = `${BundledSkillsDirectoryName}/**`
const packagedGlobPattern = new RegExp(
  `^[ \\t]*-[ \\t]*['"]?${BundledSkillsDirectoryName}/\\*\\*['"]?[ \\t]*$`,
  'mu'
)

if (!builderFilesBlock) {
  console.error(`toolDescriptionBudget: electron-builder.yml 里找不到 files: 块，无法核对随包技能纳入。`)
  process.exit(1)
}
if (!packagedGlobPattern.test(builderFilesBlock[1])) {
  console.error(
    `toolDescriptionBudget: electron-builder.yml 的 files: 没有收录 ${bundledSkillsGlob}；`
      + `打包版拿不到任何随包技能，模型照着 usageSkillId 去 tooling:read 会全部 404。`
  )
  process.exit(1)
}

console.log(
  `  ok - ⑤ ${bundledSkillIds.size} 个随包技能已被 electron-builder files: 收录（${bundledSkillsGlob}）`
)

const totalChars = [...tools.values()].reduce((sum, tool) => sum + tool.description.length, 0)
console.log(
  `OK: toolDescriptionBudget 全绿——${tools.size} 个描述、共 ${totalChars} 字符、`
    + `${overBudget.length} 个豁免、${declaredSkillIds.size} 个 companion skill。`
)
