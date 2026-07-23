#!/usr/bin/env bun
// 用途:工具/协议 schema 契约完整性检查(check 链一环)——消费各包 **dist 产物**,不 import 源码深路径。
// 拆仓铁律(ecosystem-repo-topology §七.3 / package-extraction-map 批 0④):契约以 dist 产物交换,
// 不以源码可达性交换——浏览器仓 build 随包分发 dist/schema-bundle.json,kernel 仓在此只读产物。
//
// 四道防线:
//  ① 零参数退化:带 transform 的 zod schema 若未走 io:'input' 会退化成零参数兜底工具(真实事故);
//     dist bundle 产出期(createToolSchemaBundle,io:'input')已硬拦抛错,此处再用 declaredParameterCount
//     对齐 inputSchema.properties 复核,双保险。
//  ② agent-workflow IR 解释器无宿主能力 + 纯 IR contract 稳定(行为门,非产物锁)。
//  ③ browser 模型面保形:40 工具 inputSchema 哈希对 baselines/browser-input-schemas.json 基线。
//  ④ kernel-protocol 协议快照保形:dist/schema-snapshot.json 对 baselines/kernel-protocol-schema-snapshot.json 基线。
// 有意的 schema/协议变化:SCHEMA_BASELINE_UPDATE=1 bun tools/agent-lab/check-schemas.mjs 重生成基线,
// 并在提交信息里说明差异。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AgentWorkflowRuntime } from '@velaros/agent-runtime'
import { SubAgentBlockedToolNames } from '@velaros/core/constants/subAgent'
import { createToolSchemaBundle } from '@velaros/core/tool-contract'

import { agentWorkflowSchema } from '../../apps/desktop/src/main/tools/collections/builtin/AgentWorkflow'

const HERE = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(HERE, '..', '..')
const BaselinePath = join(HERE, 'baselines', 'browser-input-schemas.json')
const KernelProtocolBaselinePath = join(HERE, 'baselines', 'kernel-protocol-schema-snapshot.json')
const WorkflowRuntimePath = join(
  RepoRoot,
  'packages',
  'agent-runtime',
  'src',
  'workflow',
  'AgentWorkflowRuntime.ts'
)

// 被锁工具包的 dist 产物(消费方只读产物,不 import 各包 src 深路径)。
const LockedToolBundles = [
  {
    package: '@velaros/browser-tools',
    bundlePath: join(RepoRoot, 'packages', 'browser-tools', 'dist', 'schema-bundle.json'),
    buildHint: 'bun run --cwd packages/browser-tools generate:schema-bundle',
  },
  {
    package: '@velaros/system-tools',
    bundlePath: join(RepoRoot, 'packages', 'system-tools', 'dist', 'schema-bundle.json'),
    buildHint: 'bun run --cwd packages/system-tools generate:schema-bundle',
  },
]
const KernelProtocolSnapshotPath = join(RepoRoot, 'packages', 'kernel-protocol', 'dist', 'schema-snapshot.json')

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

// 消费一个 dist bundle 产物,缺失即失败(不静默跳过),返回 label→collection 映射供后续防线复用。
function loadLockedToolBundle({ package: packageName, bundlePath, buildHint }) {
  if (!existsSync(bundlePath)) {
    console.error(`❌ ${packageName}: 找不到 dist schema bundle(${bundlePath})——请先 build 该包:${buildHint}`)
    return null
  }
  const artifact = JSON.parse(readFileSync(bundlePath, 'utf8'))
  const collections = new Map(artifact.collections.map((collection) => [collection.label, collection]))
  return { packageName, collections }
}

// 对一个产物集合做零参数退化复核:声明了字段却 inputSchema 零 properties = 退化事故形态。
function assertNoZeroParamDegradation(label, tools) {
  let ok = true
  for (const tool of tools) {
    const propCount = Object.keys(tool.inputSchema?.properties ?? {}).length
    if ((tool.declaredParameterCount ?? 0) > 0 && propCount === 0) {
      console.error(`❌ ${label}/${tool.name}: 声明 ${tool.declaredParameterCount} 个字段但 JSON schema 零参数——退化事故形态`)
      ok = false
    }
  }
  return ok
}

let failed = false

// ── 防线①:被锁工具包 dist 产物存在 + 无零参数退化
const loadedBundles = new Map()
for (const spec of LockedToolBundles) {
  const loaded = loadLockedToolBundle(spec)
  if (!loaded) {
    failed = true
    continue
  }
  loadedBundles.set(spec.package, loaded)
  for (const [label, collection] of loaded.collections) {
    if (!assertNoZeroParamDegradation(label, collection.tools)) failed = true
    console.info(`✓ ${label}: ${collection.tools.length} 工具 dist 产物完整`)
  }
}

// agent-workflow 工具住在 desktop 壳(apps/desktop/src/main),无独立 dist 产物,就地构建其 inputSchema 面复核零参数退化。
try {
  const workflowBundle = bundleOf({ run_agent_workflow: { schema: agentWorkflowSchema } })
  const workflowTools = workflowBundle.tools.map((tool) => ({
    name: tool.name,
    inputSchema: tool.inputSchema,
    declaredParameterCount: Object.keys(agentWorkflowSchema?.shape ?? {}).length,
  }))
  if (!assertNoZeroParamDegradation('agent-workflow', workflowTools)) failed = true
  console.info(`✓ agent-workflow: ${workflowBundle.tools.length} 工具 bundle 完整`)
} catch (error) {
  console.error(`❌ agent-workflow: schema bundle 构建抛错(疑 transform 未走 io:'input'):${error.message}`)
  failed = true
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

// ── 防线③:browser 模型面哈希对基线(消费 browser-tools dist 产物)
const browserBundle = loadedBundles.get('@velaros/browser-tools')
if (browserBundle) {
  const browserCollection = browserBundle.collections.get('browser-tools')
  const current = { __sharedDefs: createHash('sha256').update(stableStringify(browserCollection.$defs)).digest('hex') }
  for (const tool of browserCollection.tools) {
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
      console.info(`✓ browser 模型面 ${browserCollection.tools.length} 工具与基线一致`)
    }
  }
}

// ── 防线④:kernel-protocol 协议快照保形(消费 kernel-protocol dist 产物)
if (!existsSync(KernelProtocolSnapshotPath)) {
  console.error(`❌ @velaros/kernel-protocol: 找不到 dist schema 快照(${KernelProtocolSnapshotPath})——请先 build 该包:bun run --cwd packages/kernel-protocol generate:schema-snapshot`)
  failed = true
} else {
  const currentSnapshot = JSON.parse(readFileSync(KernelProtocolSnapshotPath, 'utf8'))
  if (process.env.SCHEMA_BASELINE_UPDATE === '1' || !existsSync(KernelProtocolBaselinePath)) {
    writeFileSync(KernelProtocolBaselinePath, `${JSON.stringify(currentSnapshot, null, 2)}\n`)
    console.info(`✓ 基线已${existsSync(KernelProtocolBaselinePath) ? '更新' : '生成'}:${KernelProtocolBaselinePath}`)
  } else {
    const baselineSnapshot = JSON.parse(readFileSync(KernelProtocolBaselinePath, 'utf8'))
    const drift = []
    if (currentSnapshot.protocolVersion !== baselineSnapshot.protocolVersion) {
      drift.push(`protocolVersion ${baselineSnapshot.protocolVersion}→${currentSnapshot.protocolVersion}`)
    }
    const currentSchemas = currentSnapshot.schemas ?? {}
    const baselineSchemas = baselineSnapshot.schemas ?? {}
    for (const name of new Set([...Object.keys(currentSchemas), ...Object.keys(baselineSchemas)])) {
      if (!(name in baselineSchemas)) drift.push(`+${name}`)
      else if (!(name in currentSchemas)) drift.push(`-${name}`)
      else if (stableStringify(currentSchemas[name]) !== stableStringify(baselineSchemas[name])) drift.push(`~${name}`)
    }
    if (drift.length) {
      console.error(`❌ kernel-protocol 协议快照与基线不一致:${drift.join(', ')}`)
      console.error('   协议形状变更请 SCHEMA_BASELINE_UPDATE=1 重生成并在提交里说明。')
      failed = true
    } else {
      console.info(`✓ kernel-protocol 协议快照 ${Object.keys(currentSchemas).length} schema 与基线一致(protocol v${currentSnapshot.protocolVersion})`)
    }
  }
}

process.exit(failed ? 1 : 0)
