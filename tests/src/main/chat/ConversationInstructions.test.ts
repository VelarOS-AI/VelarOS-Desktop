import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createConversationBuiltinWorkflow } from '@main/application/runtime/ConversationBuiltinWorkflow'
import {
  buildHostInstructionManifest,
  buildHostInstructions,
} from '@main/domain/rules/ConversationRules'

void test('Desktop 只保留产品规则，不重复注入 Platform 默认执行策略', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    const manifest = buildHostInstructionManifest({ locale })
    assert.match(manifest.text, /你是 VelarOS 助手/)
    assert.doesNotMatch(manifest.text, /执行策略|委派策略|默认由当前 agent|全量验证/)
    assert(manifest.blocks.every((item) => !item.id.startsWith('desktop.delegation.')))
    assert.doesNotMatch(manifest.text, /当前启用计划模式|velaros:long-term-memory/)
  }
})

void test('主任务派发和续做时都要求提供符合界面语言的标题', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    const instructions = buildHostInstructions({ locale })
    assert.match(instructions, /velaros:agents 的 start 或 resume 时，必须传 title/)
    assert.ok(
      instructions.includes(locale === 'zh-CN' ? '用简体中文简短概括' : '用English简短概括')
    )
    assert.match(instructions, /完整要求写入 task 或 input/)
    for (const audience of ['worker', 'auxiliary'] as const)
      assert.doesNotMatch(buildHostInstructions({ locale }, audience), /velaros:agents/)
  }
})

void test('宿主固定指令保留目标模式和回复语言', () => {
  const instructions = buildHostInstructions({
    locale: 'en-US',
    executionModes: ['goal'],
  })
  assert.match(instructions, /面向用户的回复使用English/)
  assert.match(instructions, /当前启用目标模式/)
  assert.doesNotMatch(instructions, /当前启用计划模式/)
  assert.doesNotMatch(instructions, /velaros:long-term-memory/)
})

void test('structured manifest identifies every enabled block and excludes specialist rules', () => {
  const manifest = buildHostInstructionManifest({ locale: 'zh-CN' })
  const enabled = manifest.blocks.filter((block) => block.enabled)
  assert.equal(new Set(enabled.map((block) => block.id)).size, enabled.length)
  for (const block of enabled) {
    assert.equal(block.chars, block.text.length)
    assert.ok(manifest.text.includes(block.text))
    assert.ok(block.source.endsWith('ConversationInstructions.ts'))
    assert.ok(block.enabledReason)
  }
  assert.doesNotMatch(manifest.text, /内联 JavaScript|浏览器 v 标志|共享页单人操作|子任务说明首行/)
  assert(!enabled.some((block) => block.id === 'desktop.mode.plan'))
})

void test('显式启用计划模式时只有主任务收到可见计划指令', () => {
  const options = { executionModes: ['goal', 'plan'] as ['goal', 'plan'] }
  assert.match(buildHostInstructions(options), /执行选项 plan 创建可见的任务步骤/)
  for (const audience of ['worker', 'auxiliary'] as const)
    assert.doesNotMatch(buildHostInstructions(options, audience), /当前启用计划模式/)
})

void test('用户有明确选择时提供可点击选项，授权仍通过独立确认操作', async () => {
  const workflow = createConversationBuiltinWorkflow()
  for (const language of ['zh', 'en'] as const) {
    const branches = await workflow(
      { sessionId: 'choice', audience: 'main', language },
      new AbortController().signal
    )
    const ask = branches.find((branch) => branch.id === 'desktop.interaction/ask')
    assert.match(
      ask?.guidance ?? '',
      language === 'zh'
        ? /有明确选项时提供可点击的选项/
        : /Provide selectable choices when the options are known/
    )
    const confirm = branches.find((branch) => branch.id === 'desktop.interaction/confirm')
    assert.deepEqual(confirm?.use, { module: 'velaros:interaction', operation: 'confirm' })
  }
})

void test('worker manifest records the worker audience', () => {
  const manifest = buildHostInstructionManifest({ locale: 'zh-CN' }, 'worker')
  assert.ok(manifest.blocks.every((block) => block.audience === 'worker'))
  assert.doesNotMatch(manifest.text, /audience=|enabledReason=|<!--/)
})

void test('model text contains only enabled rule bodies, not audit metadata', () => {
  for (const audience of ['main', 'worker'] as const) {
    const manifest = buildHostInstructionManifest({}, audience)
    assert.equal(
      manifest.text,
      manifest.blocks
        .filter((block) => block.enabled)
        .map((block) => block.text)
        .join('\n')
    )
    assert.doesNotMatch(manifest.text, /<!--|enabledReason=|revision=|source=|### desktop\./)
    assert.doesNotMatch(manifest.text, /最小充分检查|必要检查通过即收尾/)
    assert.match(manifest.text, /每段执行脚本.*必须用首行注释.*执行卡片标题.*具体动作和对象/)
    assert.match(manifest.text, /Bash、Python 用 #，Node 用 \/\//)
    assert.equal(
      manifest.text.includes('首次调用前先用正文回复用户，后续不逐步播报'),
      audience === 'main'
    )
    assert.doesNotMatch(manifest.text, /首行注释可作为|30 字内/)
  }
})

void test('instruction revisions follow content without manual version maintenance', () => {
  const zh = buildHostInstructionManifest({ locale: 'zh-CN' })
  const en = buildHostInstructionManifest({ locale: 'en-US' })
  const again = buildHostInstructionManifest({ locale: 'zh-CN' })
  assert.deepEqual(zh, again)
  for (const block of zh.blocks) {
    assert.match(block.revision, /^[a-f0-9]{64}$/)
    const other = en.blocks.find((item) => item.id === block.id)!
    assert.equal(block.revision === other.revision, block.text === other.text)
  }
})

void test('only the main agent can request missing tools through the host', () => {
  assert.match(buildHostInstructions({}, 'main'), /requestTool/)
  for (const audience of ['worker', 'auxiliary'] as const)
    assert.doesNotMatch(buildHostInstructions({}, audience), /requestTool/)
  for (const audience of ['main', 'worker', 'auxiliary'] as const)
    assert.doesNotMatch(
      buildHostInstructions({}, audience),
      /velaros:environment|rgPath|@vscode\/ripgrep/
    )
})
