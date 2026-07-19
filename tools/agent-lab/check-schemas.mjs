#!/usr/bin/env bun
// 用途:工具 schema 完整性检查(check 链一环)——两道防线:
//  ① 零参数退化:带 transform 的 zod schema 若未走 io:'input' 转换会抛错,
//     运行时曾静默退化成零参数兜底工具(真实事故);此处在构建期硬拦。
//  ② browser 模型面保形:40 工具 inputSchema 哈希对 baselines/ 基线,防止重构静默改模型面。
// 有意的 schema 变化:SCHEMA_BASELINE_UPDATE=1 bun tools/agent-lab/check-schemas.mjs 重生成基线,
// 并在提交信息里说明差异。
import '../../src/shared/extensions'

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AgentWorkflowRuntime } from '../../packages/agent-runtime/src/workflow/AgentWorkflowRuntime'
import { browserTools } from '../../packages/browser-tools/src/Collection'
import { SubAgentBlockedToolNames } from '../../packages/core/src/constants/subAgent'
import { createToolSchemaBundle } from '../../packages/core/src/tool-contract/schema-bundle'
import { systemProjectTools, systemTools } from '../../packages/system-tools/src/Collection'
import { agentWorkflowSchema } from '../../src/main/tools/collections/builtin/AgentWorkflow'

const HERE = dirname(fileURLToPath(import.meta.url))
const BaselinePath = join(HERE, 'baselines', 'browser-input-schemas.json')
const WorkflowRuntimePath = join(
  HERE,
  '..',
  '..',
  'packages',
  'agent-runtime',
  'src',
  'workflow',
  'AgentWorkflowRuntime.ts'
)

function stableStringify(value) {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
    return val
  })
}

function bundleOf(collection) {
  const sources = Object.entries(collection).map(([name, tool]) => ({
    name,
    description: '',
    schema: tool.schema,
  }))
  return createToolSchemaBundle(sources)
}

let failed = false

// ── 防线①:全部包级工具集 bundle 构建不抛 + 无零参数退化
for (const [label, collection] of [
  ['browser-tools', browserTools],
  ['system-tools', systemTools],
  ['system-project-tools', systemProjectTools],
  ['agent-workflow', { run_agent_workflow: { schema: agentWorkflowSchema } }],
]) {
  let bundle
  try {
    bundle = bundleOf(collection)
  } catch (error) {
    console.error(`❌ ${label}: schema bundle 构建抛错(疑 transform 未走 io:'input'):${error.message}`)
    failed = true
    continue
  }
  for (const tool of bundle.tools) {
    const props = tool.inputSchema?.properties ?? {}
    const zodShape = collection[tool.name]?.schema?.shape ?? {}
    if (Object.keys(zodShape).length > 0 && Object.keys(props).length === 0) {
      console.error(`❌ ${label}/${tool.name}: zod 有 ${Object.keys(zodShape).length} 个字段但 JSON schema 零参数——退化事故形态`)
      failed = true
    }
  }
  console.info(`✓ ${label}: ${bundle.tools.length} 工具 bundle 完整`)
}

// ── 防线②:Workflow IR 解释器不得获得通用代码执行或宿主权限
const workflowRuntimeSource = readFileSync(WorkflowRuntimePath, 'utf8')
const forbiddenWorkflowRuntimePatterns = [
  /from\s+['"]node:(?:fs|net|process|child_process|module|vm)['"]/,
  /from\s+['"]electron['"]/,
  /\brequire\s*\(/,
  /\bimport\s*\(/,
]
for (const pattern of forbiddenWorkflowRuntimePatterns) {
  if (!pattern.test(workflowRuntimeSource)) continue
  console.error(`❌ agent-workflow:解释器命中禁用能力模式 ${pattern}`)
  failed = true
}
if (!SubAgentBlockedToolNames.includes('run_agent_workflow')) {
  console.error('❌ agent-workflow:run_agent_workflow 未加入 SubAgentBlockedToolNames，存在嵌套派发风险')
  failed = true
}
console.info('✓ agent-workflow:解释器无 fs/network/process/require/import/Electron 能力，且子 Agent 禁用入口')

// 纯 IR contract smoke 属于构建期 check，不创建 tests/：固定输入必须稳定得到相同控制流结果。
const reviewSchema = {
  type: 'object',
  properties: {
    verdict: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['verdict', 'confidence'],
  additionalProperties: false,
}
const fakeRuntime = new AgentWorkflowRuntime({
  dispatch: async ({ call, input, round }) => {
    let structured_output
    if (call.id.startsWith('review')) {
      structured_output = {
        verdict: call.id === 'review-c' ? 'reject' : 'approve',
        confidence: call.id === 'review-b' ? 0.9 : 0.8,
      }
    } else if (call.id.startsWith('stage')) {
      structured_output = { value: (input?.value ?? 0) + 1 }
    } else {
      structured_output = { items: [{ id: 'stable' }], round }
    }
    return { call_id: call.id, status: 'completed', summary: 'ok', structured_output }
  },
})

const voteRun = await fakeRuntime.run(agentWorkflowSchema.parse({
  name: 'check vote reducers',
  max_agents: 3,
  steps: [
    {
      id: 'reviews',
      operation: 'parallel',
      calls: ['review-a', 'review-b', 'review-c'].map((id) => ({ id, prompt: 'independent contract reviewer prompt', output_schema: reviewSchema })),
    },
    {
      id: 'confident',
      operation: 'filter',
      source: { step_id: 'reviews' },
      predicate: { path: ['structured_output', 'confidence'], op: 'gte', value: 0.8 },
    },
    {
      id: 'deduped',
      operation: 'dedupe',
      source: { step_id: 'confident' },
      key_paths: [['structured_output', 'verdict']],
      keep: 'highest_confidence',
      confidence_path: ['structured_output', 'confidence'],
    },
    {
      id: 'decision',
      operation: 'majority_vote',
      source: { step_id: 'reviews' },
      vote_path: ['structured_output', 'verdict'],
      quorum: 3,
    },
  ],
}), { runId: 'check:vote' })

const pipelineRun = await fakeRuntime.run(agentWorkflowSchema.parse({
  name: 'check pipeline',
  max_agents: 4,
  steps: [{
    id: 'pipeline',
    operation: 'pipeline',
    items: [{ value: 0 }, { value: 10 }],
    stages: ['stage-a', 'stage-b'].map((id) => ({ id, prompt: 'bounded pipeline contract stage', output_schema: reviewSchema })),
  }],
}), { runId: 'check:pipeline' })

const repeatRun = await fakeRuntime.run(agentWorkflowSchema.parse({
  name: 'check repeat',
  max_agents: 3,
  steps: [{
    id: 'repeat',
    operation: 'repeat',
    seed: { items: [] },
    call: { id: 'repeat-agent', prompt: 'bounded repeat contract worker', output_schema: reviewSchema },
    max_rounds: 3,
    convergence: { kind: 'no_new_items', items_path: ['items'], key_path: ['id'], patience: 1 },
  }],
}), { runId: 'check:repeat' })

const degradedRuntime = new AgentWorkflowRuntime({
  dispatch: async ({ call }) => {
    if (call.id === 'review-c') return { call_id: call.id, status: 'failed', summary: 'simulated provider failure' }
    return {
      call_id: call.id,
      status: 'completed',
      summary: 'ok',
      structured_output: { verdict: 'approve', confidence: 0.9 },
    }
  },
})
const degradedVoteRun = await degradedRuntime.run(agentWorkflowSchema.parse({
  name: 'check collected provider failure',
  max_agents: 3,
  steps: [
    {
      id: 'reviews',
      operation: 'parallel',
      failure_policy: 'collect',
      calls: ['review-a', 'review-b', 'review-c'].map((id) => ({ id, prompt: 'independent contract reviewer prompt', output_schema: reviewSchema })),
    },
    {
      id: 'decision',
      operation: 'majority_vote',
      source: { step_id: 'reviews' },
      vote_path: ['structured_output', 'verdict'],
      quorum: 2,
    },
  ],
}), { runId: 'check:degraded-vote' })

const voteWinner = voteRun.output?.groups?.[0]?.winner
const pipelineValues = pipelineRun.output?.map((lane) => lane.output?.value)
const repeatConverged = repeatRun.output?.converged
const degradedDecision = degradedVoteRun.output?.groups?.[0]
const degradedParallel = degradedVoteRun.steps[0]
const degradedVoteStable =
  degradedVoteRun.status === 'partial' &&
  degradedVoteRun.agent_count === 3 &&
  degradedParallel?.status === 'partial' &&
  degradedDecision?.status === 'decided' &&
  degradedDecision.winner === 'approve' &&
  degradedDecision.total_votes === 2 &&
  degradedDecision.quorum === 2
if (voteWinner !== 'approve' || stableStringify(pipelineValues) !== '[2,12]' || repeatConverged !== true || !degradedVoteStable) {
  console.error('❌ agent-workflow:纯 IR contract smoke 失败', { voteWinner, pipelineValues, repeatConverged, degradedVoteStable })
  failed = true
} else {
  console.info('✓ agent-workflow:parallel/filter/dedupe/majority_vote/pipeline/repeat 与 collect 降级票决纯 IR contract 稳定')
}

// ── 防线③:browser 模型面哈希对基线
const bundle = bundleOf(browserTools)
const current = { __sharedDefs: createHash('sha256').update(stableStringify(bundle.$defs)).digest('hex') }
for (const tool of bundle.tools) {
  current[tool.name] = createHash('sha256').update(stableStringify(tool.inputSchema)).digest('hex')
}

if (process.env.SCHEMA_BASELINE_UPDATE === '1' || !existsSync(BaselinePath)) {
  writeFileSync(BaselinePath, JSON.stringify(current, null, 2))
  console.info(`✓ 基线已${existsSync(BaselinePath) ? '更新' : '生成'}:${BaselinePath}`)
} else {
  const baseline = JSON.parse(readFileSync(BaselinePath, 'utf8'))
  const changed = Object.keys({ ...baseline, ...current }).filter((k) => baseline[k] !== current[k])
  if (changed.length) {
    console.error(`❌ browser 模型面 schema 与基线不一致:${changed.join(', ')}`)
    console.error('   有意变化请 SCHEMA_BASELINE_UPDATE=1 重生成并在提交里说明。')
    failed = true
  } else {
    console.info(`✓ browser 模型面 ${bundle.tools.length} 工具与基线一致`)
  }
}

process.exit(failed ? 1 : 0)
