#!/usr/bin/env bun
// 用途：构造级探针——守住模型面工具描述的软预算与 companion skill 指向。
/**
 * 工具复杂度预算门（docs/design-principles.md §8）。
 *
 * ## 为什么落在 Desktop 的构建期检查，而不是运行时注册断言
 *
 * 两条判据：
 *  1. **技能目录是宿主产物**。`usageSkillId` 指向 `skills-market/<id>.md`，Platform 包在定义期
 *     看不到它，只能由宿主侧回答「这个 id 有没有对应技能」。
 *  2. **运行时 fail-closed 会砖化工具面**。用户可能压根没装那份技能（技能市场是按需下载的），
 *     在 `ToolRegistry.register` 里因为「技能不存在」拒绝注册，等于让一条指路信息把工具本体
 *     一起干掉——按拦截三分法这不是「不可逆安全边界」，不该走运行时硬门（docs/design-principles.md §7）。
 *     写错 id 的正确后果是**开发者的门变红**，不是用户的工具消失。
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
 * `skill:widget-visual-output` 被这两个出口引用了很久，`skills-market/` 里却根本没有对应文书，
 * 模型照着提示词去 `tooling:read` 稳定拿 404。第②步全绿，因为这两个指针一个 `usageSkillId`
 * 都没占。**指针写在哪不改变它是指针这件事**，所以门按「模型能看到的文本」扫，不按字段扫。
 *
 * 只认 `skill:<kebab-id>` 这一种形态；`skill:<scope>:<id>`（如 `skill:global:coding-style`）是
 * 工具面技能页 id 的另一套命名空间，不指向 `skills-market/`，按前瞻的冒号排除掉。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const RootDirectory = resolve(ScriptDirectory, '../..')
const SkillMarketDirectory = resolve(RootDirectory, 'skills-market')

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
  ['@velaros-ai/development', ['developmentTools']],
  ['@velaros-ai/game/tools', ['gameTools']],
  ['@velaros-ai/memory', ['memoryTools']],
  ['@velaros-ai/memory/knowledge', ['knowledgeTools']],
  ['@velaros-ai/office/tools', ['officeTools']],
  ['@velaros-ai/project/agent', ['projectFileTools', 'projectChangeTools', 'projectExecutionTools']],
  ['@velaros-ai/system', ['systemFileTools', 'systemExecutionTools', 'systemProcessTools', 'systemDesktopTools']],
  ['../../apps/desktop/src/main/tools/collections/builtin/Collection.ts', ['interactionTools', 'planningTools']],
  ['../../apps/desktop/src/main/tools/collections/builtin/PetButler.tool.ts', ['petButlerTools']],
  ['../../apps/desktop/src/main/tools/collections/builtin/ScheduledTask.tool.ts', ['scheduledTaskProposalTools', 'scheduledTaskManagementTools']],
  ['../../apps/desktop/src/main/tools/collections/richOutput/Collection.ts', ['richOutputTools']],
  ['../../apps/desktop/src/main/tools/collections/Widget.tool.ts', ['widgetTools']],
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
 * 一个 skill id 能不能真的被用户拿到；能则返回 null，不能则返回缺陷说明。
 *
 * 判据只有两条，且都是「用户下得到吗」而不是「文件在不在」：文件缺失，或 frontmatter 缺 `name`
 * ——打包器（scripts/build/packageSkillMarket.mjs）会跳过后者，跳过 = 进不了市场 = 用户下不到，
 * 与文件缺失同罪。
 */
function resolveSkillDocumentDefect(skillId) {
  const skillPath = resolve(SkillMarketDirectory, `${skillId}.md`)
  if (!existsSync(skillPath)) return `在 skills-market/ 里没有对应的 ${skillId}.md`
  if (!/^---[\s\S]*?\nname:\s*\S/.test(readFileSync(skillPath, 'utf8')))
    return `技能 ${skillId}.md 的 frontmatter 缺 name，打包器会跳过它`

  return null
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

console.log(`  ok - ② ${declaredSkillIds.size} 个 companion skill 全部存在且可打包`)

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

console.log(`  ok - ③ ${embeddedPointers.size} 个内嵌 skill 指针全部存在且可打包`)

// ④ 超预算清单必须留在明面上。能走到这一步说明它们都带了合法豁免（否则第①步就抛了），
//    但豁免是判决的例外，不是默认值——把它印出来，让每次门跑都能看见例外集合有没有变大。
const overBudget = [...tools]
  .filter(([, tool]) => tool.description.length > ToolDescriptionBudgetChars)
  .sort(([, left], [, right]) => right.description.length - left.description.length)

for (const [name, tool] of overBudget) {
  console.log(`  waived - ${name}（${tool.description.length} 字符，已声明 descriptionBudgetWaiver）`)
}

const totalChars = [...tools.values()].reduce((sum, tool) => sum + tool.description.length, 0)
console.log(
  `OK: toolDescriptionBudget 全绿——${tools.size} 个描述、共 ${totalChars} 字符、`
    + `${overBudget.length} 个豁免、${declaredSkillIds.size} 个 companion skill。`
)
