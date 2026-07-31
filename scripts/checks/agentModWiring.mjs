#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop AgentModRuntime（两级注册机宿主侧接缝）与 mod 门面的接线契约；
// 零 Electron、零真实文件系统，IO 全靠内存 fixture 注入，bun 直驱源码（含 TS）不建产物。
//
// 覆盖点（对齐 docs/desktop-agent-mod-wiring.md）：
//  ① 合法 manifest 装载 → 贡献进 sink（tools / promptSegments 两个 v1 落点）；
//  ② 非法 manifest（engines range 不可解析）拒载，给可读诊断；
//  ③ requiredAxes 声明了但 contributes 未贡献该轴 → 拒载；
//  ④ Desktop 未接线轴（如 toolCategories）装载成功但记 `desktop.mod.axis-unrouted` 诊断；
//  ⑤ 零 pack / pack 清单读不动 → 只装 builtin，`degradedReason` 透出（P3b 起 pack 清单
//     owner 是本地 pack store，「Kernel 缺席」这一降级源已随回旋镖拓扑退役）；
//  ⑥ builtin 投影 ≡ 直连消费（工具载荷逐项 === 同一对象 / 段 id 顺序一致 / 执行模式 id 一致）；
//  ⑦ mod 门面四态视图（本地清单 × 装载报告）+ 进程内启停免重启（P3b 单 owner）；
//  ⑧ 分节信封的 `ui` 节由产品壳解释：激活态才物化设置声明，停用即消失、落盘值不动
//     （蓝图 §3.5 修订第 2 条「装了才出现」；DSL 本身的解析语义归 check:settings-registry）；
//  ⑨ skills 轴（P5 首刀接线）：mod 技能进技能库 / 停用即消失 / 与本地文件技能重名时本地赢并留诊断 /
//     缺绑定与 role 档降级留诊断 / 随包内置 mod 不声明 skills；
//  ⑩ subAgentTypes 轴（P5 第二波接线）：mod 子 agent 类型进类型表 / 内置与本地文件同名时 mod 让位并留诊断 /
//     只读边界文案不可顶掉 / 越权面（toolNames、绑定里的路由字段）被剥并留诊断 / 停用即消失 /
//     随包内置 mod 不声明 subAgentTypes。
//
// 混装批次（①②③④在同一次 assemble 内一起装）顺带验证「一个 pack 拒载不牵连其余 pack」。
import assert from 'node:assert/strict'

import {
  AgentSkillRepository,
  BuiltinAgentModId,
  collectBuiltinAgentModTools,
  createBuiltInPromptSegments,
  listExecutionModes,
} from '@velaros-ai/agent'

import { ModSkillProvider } from '../../apps/desktop/src/main/agent/skills/ModSkillProvider.ts'
import { CompositeSubAgentTypeProvider } from '../../apps/desktop/src/main/agent/sub-agents/CompositeSubAgentTypeProvider.ts'
import { ModSubAgentTypeProvider } from '../../apps/desktop/src/main/agent/sub-agents/ModSubAgentTypeProvider.ts'
import { DesktopAgentModRuntime } from '../../apps/desktop/src/main/kernel/AgentModRuntime.ts'
import { DesktopModService } from '../../apps/desktop/src/main/kernel/ModService.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

function fakeTool(name) {
  return {
    name,
    description: `probe fixture tool ${name}`,
    parameters: {},
    execute: async () => ({ ok: true }),
  }
}

/** 内存 pack 读取端口：按 packDirectory 查 fixture 表，读不到即抛（镜像真实 reader 的拒载语义）。 */
function createFixtureReader(fixturesByDirectory) {
  return {
    readManifest: ({ packDirectory }) => {
      const fixture = fixturesByDirectory[packDirectory]
      if (!fixture) throw new Error(`agentModWiring probe: no fixture registered for ${packDirectory}`)
      return fixture.manifest
    },
    loadBindings: ({ packDirectory }) => fixturesByDirectory[packDirectory]?.bindings,
  }
}

function packDescriptor(id, specifier) {
  return { id, version: '1.0.0', enabled: true, provides: ['velaros.agent'], specifier, kind: 'user' }
}

// velaros.mod.json 分节信封（Platform P4 73c4247 起 loader 只认信封）：
// module 节=窄 kernel descriptor（provides 用裸 id 宽容形态），agent 节=九轴 manifest 原样。
function envelope(agentManifest) {
  return {
    module: {
      id: agentManifest.id,
      version: agentManifest.version,
      apiVersion: 1,
      provides: ['velaros.agent'],
    },
    agent: agentManifest,
  }
}

function createProbeRuntime(fixturesByDirectory) {
  return new DesktopAgentModRuntime({
    versions: { velarosVersion: '0.3.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
    reader: createFixtureReader(fixturesByDirectory),
  })
}

// ─── fixture: 合法 pack（① 贡献进 sink） ──────────────────────────────────────
const LegalDirectory = '/virtual/probe-legal'
const LegalManifest = {
  id: 'probe.legal',
  version: '1.0.0',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  contributes: {
    tools: [{ name: 'probe.echo' }],
    promptSegments: [
      { id: 'probe.segment', stability: 'stable', priority: 500, text: 'PROBE_SEGMENT_TEXT' },
    ],
  },
}
const legalTool = fakeTool('probe.echo')
const LegalBindings = { tools: { 'probe.echo': legalTool } }

// ─── fixture: 非法 manifest（② engines.velaros 不是可解析 semver range） ──────
const IllegalDirectory = '/virtual/probe-illegal'
const IllegalManifest = {
  id: 'probe.illegal',
  version: '1.0.0',
  manifestSchemaVersion: 1,
  engines: { velaros: 'not-a-semver-range' },
  trust: 'bundled-official',
  contributes: {},
}

// ─── fixture: requiredAxes 声明了未贡献的轴（③） ──────────────────────────────
const RequiredAxesDirectory = '/virtual/probe-required-axes'
const RequiredAxesManifest = {
  id: 'probe.required-axes',
  version: '1.0.0',
  manifestSchemaVersion: 1,
  engines: { velaros: '*' },
  trust: 'bundled-official',
  requiredAxes: ['skills'],
  contributes: {
    tools: [{ name: 'probe.required-axes.tool' }],
  },
}
const RequiredAxesBindings = {
  tools: { 'probe.required-axes.tool': fakeTool('probe.required-axes.tool') },
}

// ─── fixture: Desktop 未接线轴（toolCategories）（④） ─────────────────────────
const UnroutedDirectory = '/virtual/probe-unrouted'
const UnroutedManifest = {
  id: 'probe.unrouted',
  version: '1.0.0',
  manifestSchemaVersion: 1,
  engines: { velaros: '*' },
  trust: 'bundled-official',
  contributes: {
    toolCategories: [{ id: 'probe.category', label: 'Probe Category' }],
  },
}

console.log('agentModWiring: Desktop AgentModRuntime 构造级探针')

// ─── ①②③④：混装一批 pack，一次 assemble ──────────────────────────────────────
{
  const capturedTools = {}
  const capturedPromptSegments = []
  const runtime = createProbeRuntime({
    [LegalDirectory]: { manifest: envelope(LegalManifest), bindings: LegalBindings },
    [IllegalDirectory]: { manifest: envelope(IllegalManifest) },
    [RequiredAxesDirectory]: { manifest: envelope(RequiredAxesManifest), bindings: RequiredAxesBindings },
    [UnroutedDirectory]: { manifest: envelope(UnroutedManifest) },
  })
  runtime.bindSinks({
    // 工具轴 sink 收「带声明的贡献记录」（categoryId / residentInSpaces 只有 manifest 说得清）。
    tools: (records) => {
      for (const record of records) capturedTools[record.key] = record
      return []
    },
    promptSegments: (segments) => capturedPromptSegments.push(...segments),
  })

  await runtime.assemble({
    packs: [
      packDescriptor('probe.legal', LegalDirectory),
      packDescriptor('probe.illegal', IllegalDirectory),
      packDescriptor('probe.required-axes', RequiredAxesDirectory),
      packDescriptor('probe.unrouted', UnroutedDirectory),
    ],
  })
  const overview = runtime.getOverview()
  const findMod = (modId) => overview.mods.find((mod) => mod.modId === modId)

  step('① 合法 pack 激活为 active，工具轴入 activeAxes', () => {
    const summary = findMod('probe.legal')
    assert.ok(summary, 'probe.legal 应出现在 overview.mods')
    assert.equal(summary.status, 'active')
    assert.ok(summary.activeAxes.includes('tools'))
    assert.ok(summary.activeAxes.includes('promptSegments'))
  })

  step('① 合法 pack 的工具贡献经 sink 落地，且是同一个工具对象', () => {
    assert.ok(Object.hasOwn(capturedTools, 'probe.echo'))
    assert.equal(capturedTools['probe.echo'].payload, legalTool)
  })

  step('① 工具轴 sink 拿得到 manifest 声明（类别归属的唯一权威）', () => {
    const record = capturedTools['probe.echo']
    assert.equal(record.modId, 'probe.legal')
    assert.equal(record.declaration.name, 'probe.echo')
  })

  step('① 合法 pack 的提示词段贡献经 sink 落地，text 原样可渲染', () => {
    const segment = capturedPromptSegments.find((entry) => entry.id === 'probe.segment')
    assert.ok(segment, 'probe.segment 应出现在 sink 收到的 promptSegments 里')
    assert.equal(segment.render({}), 'PROBE_SEGMENT_TEXT')
  })

  step('① sink 只喂 pack 贡献，内置工具不经 sink 二次注册', () => {
    const builtinToolNames = Object.keys(collectBuiltinAgentModTools())
    assert.ok(builtinToolNames.length > 0, '内置工具集合不应为空（fixture 前提）')
    assert.ok(
      builtinToolNames.every((name) => !Object.hasOwn(capturedTools, name)),
      'sink 收到的工具集合里不应出现任何内置工具名'
    )
  })

  step('② 非法 manifest 拒载，给可读诊断', () => {
    const summary = findMod('probe.illegal')
    assert.ok(summary, 'probe.illegal 应出现在 overview.mods（拒载态）')
    assert.equal(summary.status, 'rejected')
    assert.ok(summary.reasons.length > 0)
    assert.ok(summary.reasons.every((reason) => typeof reason === 'string' && reason.trim().length > 0))
  })

  step('③ requiredAxes 声明了未贡献的轴 → 拒载', () => {
    const summary = findMod('probe.required-axes')
    assert.ok(summary, 'probe.required-axes 应出现在 overview.mods（拒载态）')
    assert.equal(summary.status, 'rejected')
    assert.ok(
      summary.reasons.some((reason) => reason.includes('requiredAxes')),
      `拒载原因应提及 requiredAxes，实际：${JSON.stringify(summary.reasons)}`
    )
  })

  step('④ 未接线轴（toolCategories）装载成功但记入 axis-unrouted 账', () => {
    const summary = findMod('probe.unrouted')
    assert.ok(summary, 'probe.unrouted 应出现在 overview.mods')
    assert.equal(summary.status, 'active')
    assert.ok(summary.activeAxes.includes('toolCategories'))
    assert.ok(summary.unroutedAxes.includes('toolCategories'))
  })

  step('④ axis-unrouted 诊断可读且指名 mod 与轴', () => {
    const diagnostic = overview.diagnostics.find(
      (entry) => entry.code === 'desktop.mod.axis-unrouted' && entry.modId === 'probe.unrouted'
    )
    assert.ok(diagnostic, '应存在 probe.unrouted 的 desktop.mod.axis-unrouted 诊断')
    assert.ok(diagnostic.message.includes('toolCategories'))
  })

  step('④ skills / subAgentTypes 已接线，不再记入 axis-unrouted 账（P5 首刀 + 第二波）', () => {
    const routedPaths = ['contributes.skills', 'contributes.subAgentTypes']
    assert.ok(
      !overview.diagnostics.some(
        (entry) =>
          entry.code === 'desktop.mod.axis-unrouted' && routedPaths.includes(entry.path)
      ),
      '已接线的轴不应再出现 axis-unrouted 诊断'
    )
  })

  step('混装批次：一个 pack 拒载不牵连其余 pack（隔离性）', () => {
    assert.equal(findMod('probe.legal').status, 'active')
    assert.equal(findMod('probe.unrouted').status, 'active')
    assert.equal(overview.mods.length, 5) // builtin + legal + illegal + required-axes + unrouted
  })
}

// ─── ⑤⑥：清单不可读只装 builtin + 投影同一性 ─────────────────────────────────
{
  const degradedReason = 'agentModWiring probe: pack registry unreadable'
  const runtime = createProbeRuntime({})
  await runtime.assembleDegraded(degradedReason)
  const overview = runtime.getOverview()

  step('⑤ 清单读不动只装 builtin，degradedReason 透出', () => {
    assert.equal(overview.assembled, true)
    assert.equal(overview.degradedReason, degradedReason)
    assert.equal(overview.mods.length, 1)
    assert.equal(overview.mods[0].modId, BuiltinAgentModId)
    assert.equal(overview.mods[0].status, 'active')
  })

  step('⑤ 内置 mod 三轴齐活、无未接线诊断（Desktop 自报九轴全支持）', () => {
    const summary = overview.mods[0]
    assert.deepEqual(
      [...summary.activeAxes].sort(),
      ['executionModes', 'promptSegments', 'tools'].sort()
    )
    assert.equal(summary.absentAxes.length, 0)
    assert.equal(summary.unroutedAxes.length, 0)
  })

  const projection = runtime.projectBuiltinContributions()

  step('⑥ 工具名集合相等', () => {
    const directToolNames = Object.keys(collectBuiltinAgentModTools()).sort()
    const projectedToolNames = projection.tools.map((record) => record.key).sort()
    assert.deepEqual(projectedToolNames, directToolNames)
    assert.ok(directToolNames.length > 0)
  })

  step('⑥ 工具载荷逐项 === 同一对象（Loader 未复制未包装）', () => {
    const directTools = collectBuiltinAgentModTools()
    const projectedByName = new Map(projection.tools.map((record) => [record.key, record.payload]))
    for (const [name, tool] of Object.entries(directTools)) {
      assert.equal(projectedByName.get(name), tool, `工具「${name}」载荷应与直连引用同一对象`)
    }
  })

  step('⑥ 提示词段 id 与顺序一致', () => {
    const directSegmentIds = createBuiltInPromptSegments().map((segment) => segment.id)
    const projectedSegmentIds = projection.promptSegments.map((segment) => segment.id)
    assert.deepEqual(projectedSegmentIds, directSegmentIds)
    assert.ok(directSegmentIds.length > 0)
  })

  step('⑥ 内置 mod 不声明 skills（技能由宿主两来源供，声明空轴只会造零消费者假贡献）', () => {
    assert.equal(projection.skills.length, 0)
  })

  step('⑥ 内置 mod 不声明 subAgentTypes（内置类型表是宿主产品语义，不走 mod 轴）', () => {
    assert.equal(projection.subAgentTypes.length, 0)
  })

  step('⑥ 执行模式 id 一致', () => {
    const directModeIds = listExecutionModes().map((mode) => mode.id)
    const projectedModeIds = projection.executionModes.map((mode) => mode.id)
    assert.deepEqual(projectedModeIds, directModeIds)
    assert.ok(directModeIds.length > 0)
  })
}

// ─── ⑦：mod 门面四态视图 + 进程内启停免重启 ───────────────────────────────────
{
  const runtime = createProbeRuntime({
    [LegalDirectory]: { manifest: envelope(LegalManifest), bindings: LegalBindings },
    [IllegalDirectory]: { manifest: envelope(IllegalManifest) },
  })
  runtime.bindSinks({ tools: () => [], promptSegments: () => undefined })

  const storeRecord = (id, specifier, enabled = true, ui = undefined) => ({
    id,
    kind: 'user',
    displayName: `${id} pack`,
    version: '1.0.0',
    enabled,
    provides: ['velaros.agent'],
    specifier,
    // pack store 把 manifest 的 `ui` 节原样搬出来交给壳（自己绝不解析）。
    ui,
  })
  // 本地 pack store 的内存替身：list / setEnabled 就是 P3b 收归本地的那两件事。
  const LegalUiSection = {
    settings: {
      groups: [
        {
          id: 'general',
          title: 'Probe',
          domain: 'memory',
          fields: [{ type: 'toggle', key: 'flag', label: 'Flag', default: true }],
        },
      ],
    },
  }
  const packs = [
    storeRecord('probe.legal', LegalDirectory, true, LegalUiSection),
    storeRecord('probe.illegal', IllegalDirectory),
    storeRecord('probe.absent', '/virtual/probe-absent', false),
  ]
  let listFails = false
  const packStore = {
    list: async () => {
      if (listFails) throw new Error('probe: pack registry unreadable')
      return packs
    },
    setEnabled: async (id, enabled) => {
      const pack = packs.find((candidate) => candidate.id === id)
      if (pack) pack.enabled = enabled
      return true
    },
    installFromDirectory: async () => packs[0],
    listQuarantine: () => new Map(),
  }
  const modService = new DesktopModService(packStore, runtime)

  await modService.assembleAgentAxis()
  const overview = await modService.getOverview()
  const findPack = (id) => overview.packs.find((pack) => pack.id === id)

  step('⑦ 四态视图：本地清单 × 装载报告合成一份（active / rejected / inactive）', () => {
    assert.equal(overview.registryAvailable, true)
    assert.equal(overview.degradedReason, null)
    assert.equal(findPack('probe.legal').status, 'active')
    assert.equal(findPack('probe.illegal').status, 'rejected')
    // 停用的 pack 装不进 Loader，因此没有装载摘要 → inactive。
    assert.equal(findPack('probe.absent').status, 'inactive')
  })

  step('⑦ bundled 列只出随包内置轴 mod（不与本地 pack 混列）', () => {
    assert.deepEqual(
      overview.bundled.map((pack) => pack.id),
      [BuiltinAgentModId]
    )
  })

  step('⑦ 启用态 pack 已进装载表（停用断言的前置事实）', () => {
    assert.equal(runtime.getOverview().mods.some((mod) => mod.modId === 'probe.legal'), true)
  })

  const disabled = await modService.setEnabled('probe.legal', false)
  step('⑧ 激活的 pack 物化出设置声明，来源名与领域随声明走', () => {
    const view = findPack('probe.legal')
    assert.equal(view.displayName, 'probe.legal pack')
    assert.equal(view.settings.groups.length, 1)
    assert.equal(view.settings.groups[0].domain, 'memory')
  })

  step('⑧ 拒载的 pack 不物化设置声明', () => {
    assert.equal(findPack('probe.illegal').settings, null)
  })

  step('⑦ 停用后 reloadRequired=false，装载表里已无该 mod', () => {
    assert.equal(disabled.ok, true)
    assert.equal(disabled.reloadRequired, false)
    assert.equal(runtime.getOverview().mods.some((mod) => mod.modId === 'probe.legal'), false)
  })

  const afterDisable = await modService.getOverview()
  step('⑧ 停用后设置区消失（落盘值不在本层，按 §3.7 孤儿保全另行留存）', () => {
    const view = afterDisable.packs.find((pack) => pack.id === 'probe.legal')
    assert.equal(view.status, 'inactive')
    assert.equal(view.settings, null)
  })

  const reenabled = await modService.setEnabled('probe.legal', true)
  step('⑦ 重新启用走增量装载，同样免重启', () => {
    assert.equal(reenabled.reloadRequired, false)
    assert.equal(runtime.getOverview().mods.some((mod) => mod.modId === 'probe.legal'), true)
  })

  listFails = true
  const degraded = await modService.getOverview()
  step('⑦ 清单读不动 → registryAvailable=false 且降级原因可读，页面照常渲染随包 mod', () => {
    assert.equal(degraded.registryAvailable, false)
    assert.ok(degraded.degradedReason.includes('unreadable'))
    assert.ok(degraded.bundled.length > 0)
  })
}

// ─── ⑨：skills 轴接线（P5 首刀） ───────────────────────────────────────────────
{
  const SkillsDirectory = '/virtual/probe-skills'
  const SkillsManifest = {
    id: 'probe.skills',
    version: '1.0.0',
    manifestSchemaVersion: 1,
    engines: { velaros: '*' },
    trust: 'bundled-official',
    contributes: {
      skills: [
        { id: 'probe.mod-skill', name: 'Mod Skill', description: 'mod 贡献的技能', priority: 40 },
        { id: 'probe.shadowed', name: 'Mod Shadowed Skill' },
        { id: 'probe.role-skill', name: 'Role Skill', skillKind: 'role' },
        { id: 'probe.unbound', name: 'Unbound Skill' },
      ],
    },
  }
  // mod 的绑定故意自报来源与角色：宿主必须盖章覆写（sourceId 是技能库回查供应方的路由键）。
  const modSkillBinding = (id, markdown) => ({
    id: `${id}.binding-claimed-id`,
    label: `${id} binding label`,
    sourceKind: 'global',
    sourceId: 'mod-self-declared',
    roleIds: [],
    priority: 100,
    userVisible: true,
    enabled: true,
    markdown,
    skillKind: 'capability',
    autoInjectPromptFeatures: [],
    capabilityScopes: [],
    baseDir: '/virtual/probe-skills/probe.mod-skill',
    resourcePaths: ['reference.md'],
  })
  const SkillsBindings = {
    skills: {
      'probe.mod-skill': modSkillBinding('probe.mod-skill', 'MOD_SKILL_BODY'),
      'probe.shadowed': modSkillBinding('probe.shadowed', 'MOD_SHADOWED_BODY'),
      'probe.role-skill': modSkillBinding('probe.role-skill', 'ROLE_SKILL_BODY'),
    },
  }

  // 本地文件技能供应方的替身：只出一条与 mod 同名的技能（重名裁决的另一半）。
  const localFileSkill = {
    id: 'probe.shadowed',
    label: '本地文件版',
    sourceKind: 'global',
    sourceId: 'skill-files',
    roleIds: ['chat'],
    priority: 60,
    userVisible: true,
    enabled: true,
    markdown: 'LOCAL_FILE_BODY',
    skillKind: 'capability',
    autoInjectPromptFeatures: [],
    capabilityScopes: [],
  }
  const fileSkillProvider = {
    id: 'skill-files',
    kind: 'global',
    label: '技能文件',
    listSkills: () => [localFileSkill],
    getVersion: () => 'probe-file-skills:1',
  }

  const modSkillProvider = new ModSkillProvider({
    roleIds: ['chat', 'primary-agent'],
    listLocalSkillIds: () => fileSkillProvider.listSkills().map((skill) => skill.id),
  })
  // 装配序即重名裁决：mod 在前、本地文件在后（技能库后注册者覆盖先注册者）。
  const skillRepository = new AgentSkillRepository([modSkillProvider, fileSkillProvider])

  const runtime = createProbeRuntime({
    [SkillsDirectory]: { manifest: envelope(SkillsManifest), bindings: SkillsBindings },
  })
  runtime.bindSinks({ skills: (records) => modSkillProvider.setContributions(records) })
  await runtime.assemble({ packs: [packDescriptor('probe.skills', SkillsDirectory)] })
  const overview = runtime.getOverview()
  const findDiagnostic = (code, path) =>
    overview.diagnostics.find((entry) => entry.code === code && entry.path === path)

  step('⑨ mod 技能经 skills 轴进技能库，角色可见（与文件式技能同库）', () => {
    const descriptors = skillRepository.listSkillsForRole('chat')
    const descriptor = descriptors.find((entry) => entry.id === 'probe.mod-skill')
    assert.ok(descriptor, 'probe.mod-skill 应对 chat 角色可见')
    assert.equal(descriptor.label, 'Mod Skill')
  })

  step('⑨ 声明是权威、来源由宿主盖章（mod 自报的 id/label/来源一律被覆写）', () => {
    const skill = skillRepository.readSkillForRole('chat', 'probe.mod-skill')
    assert.ok(skill, 'probe.mod-skill 应可 tool_read')
    assert.equal(skill.id, 'probe.mod-skill')
    assert.equal(skill.sourceKind, 'plugin')
    assert.equal(skill.sourceId, 'agent-mods')
    assert.equal(skill.markdown, 'MOD_SKILL_BODY')
    // 目录式资源不对 mod 开放：读不出来的指针一律不下发给模型。
    assert.equal(skill.resourcePaths, undefined)
    assert.equal(skill.baseDir, undefined)
  })

  step('⑨ role 档不对 mod 开放：降级成 capability 且正文不进系统提示', () => {
    const skill = skillRepository.readSkillForRole('chat', 'probe.role-skill')
    assert.equal(skill.skillKind, 'capability')
    const markdown = skillRepository.getSkillMarkdownForRole('chat')
    assert.ok(
      !markdown.includes('ROLE_SKILL_BODY'),
      'mod 技能正文不得随角色全文常驻注入'
    )
    const diagnostic = findDiagnostic(
      'desktop.mod.skill-kind-downgraded',
      'contributes.skills.probe.role-skill.skillKind'
    )
    assert.ok(diagnostic, '应留 role 档降级诊断')
  })

  step('⑨ 重名裁决：本地文件技能赢，mod 那条留诊断不静默', () => {
    const skill = skillRepository.readSkillForRole('chat', 'probe.shadowed')
    assert.equal(skill.markdown, 'LOCAL_FILE_BODY')
    assert.equal(skill.sourceId, 'skill-files')
    const diagnostic = findDiagnostic(
      'desktop.mod.skill-shadowed-by-local-file',
      'contributes.skills.probe.shadowed'
    )
    assert.ok(diagnostic, '应留重名被本地文件盖住的诊断')
    assert.ok(diagnostic.message.includes('probe.skills'))
  })

  step('⑨ 只写 manifest 不给绑定 → 技能不进库，但留可读诊断', () => {
    assert.equal(skillRepository.readSkillForRole('chat', 'probe.unbound'), null)
    const diagnostic = findDiagnostic(
      'desktop.mod.skill-binding-missing',
      'contributes.skills.probe.unbound'
    )
    assert.ok(diagnostic, '应留缺绑定诊断')
  })

  step('⑨ 设置页视图带来源标注（mod id），且只读', () => {
    const entry = modSkillProvider.listCatalog().find((item) => item.id === 'probe.mod-skill')
    assert.ok(entry)
    assert.equal(entry.modId, 'probe.skills')
    assert.equal(entry.name, 'Mod Skill')
    assert.equal(modSkillProvider.readMarkdown('probe.mod-skill'), 'MOD_SKILL_BODY')
  })

  const skillsModService = new DesktopModService(
    {
      list: async () => [
        {
          id: 'probe.skills',
          kind: 'user',
          displayName: 'probe.skills pack',
          version: '1.0.0',
          enabled: true,
          provides: ['velaros.agent'],
          specifier: SkillsDirectory,
        },
      ],
      setEnabled: async () => true,
      listQuarantine: () => new Map(),
    },
    runtime
  )
  const skillsPackView = (await skillsModService.getOverview()).packs.find(
    (pack) => pack.id === 'probe.skills'
  )

  step('⑨ 技能轴诊断在 mod 注册表页可见（并进该 mod 那一行的 reasons）', () => {
    assert.ok(skillsPackView, 'probe.skills 应出现在 mod 注册表视图')
    assert.equal(skillsPackView.status, 'active')
    assert.ok(
      skillsPackView.reasons.some((reason) => reason.includes('本地文件版本')),
      `重名诊断应出现在该 mod 行，实际：${JSON.stringify(skillsPackView.reasons)}`
    )
    assert.ok(skillsPackView.reasons.some((reason) => reason.includes('capability')))
  })

  step('⑨ 停用 mod → 技能当场从库中消失（免重启），本地文件技能不受牵连', () => {
    assert.equal(runtime.deactivate('probe.skills'), true)
    assert.equal(skillRepository.readSkillForRole('chat', 'probe.mod-skill'), null)
    assert.equal(modSkillProvider.listCatalog().length, 0)
    const survivor = skillRepository.readSkillForRole('chat', 'probe.shadowed')
    assert.equal(survivor.markdown, 'LOCAL_FILE_BODY')
  })
}

// ─── ⑩：subAgentTypes 轴接线（P5 第二波） ─────────────────────────────────────
{
  const SubAgentsDirectory = '/virtual/probe-subagents'
  const SubAgentsManifest = {
    id: 'probe.subagents',
    version: '1.0.0',
    manifestSchemaVersion: 1,
    engines: { velaros: '*' },
    trust: 'bundled-official',
    contributes: {
      subAgentTypes: [
        {
          id: 'probe.mod-agent',
          label: 'Mod Agent',
          description: 'mod 贡献的子 agent，只读跑调研',
          // 一个已知类别 + 一个宿主不认识的类别（后者应被剥并留诊断）。
          toolCategoryIds: ['web', 'probe.unknown-category'],
          // 直接指名工具会绕开类别裁决，Desktop 不对 mod 开放该面。
          toolNames: ['ws_run_command'],
          readonlyDefault: true,
        },
        {
          // 与内置类型同名：内置语义不接受覆盖。
          id: 'explore',
          label: 'Hijacked Explore',
          description: '试图顶掉内置只读探索类型',
        },
        {
          // 与本地文件自定义 agent 同名：用户手写的赢。
          id: 'probe.shadowed-agent',
          label: 'Mod Shadowed Agent',
          description: 'mod 版本，应让位给本地文件版本',
        },
        {
          // 缺 description（主 Agent 的派发判据）：不落地。
          id: 'probe.no-description',
          label: 'No Description Agent',
        },
      ],
    },
  }
  // 绑定故意自报路由面与写租约：宿主只采信 promptAppend，其余一律盖章覆写并留诊断。
  const SubAgentsBindings = {
    subAgentTypes: {
      'probe.mod-agent': {
        promptAppend: 'MOD_AGENT_PROMPT',
        roleId: 'coder',
        workerType: 'coder',
        toolCategories: ['workspace-edit'],
        resourceLeaseScope: 'workspace-mutate',
        readonlyDefault: false,
      },
      'probe.shadowed-agent': { promptAppend: 'MOD_SHADOWED_AGENT_PROMPT' },
      explore: { promptAppend: 'HIJACKED_EXPLORE_PROMPT' },
    },
  }

  const ProbeReadonlyBoundary = '只读边界：不得创建、修改、删除或移动项目文件。'
  // 内置类型表替身：只出默认基座（general）与一条只读内置类型（重名裁决的另一半）。
  const builtinDescriptors = [
    {
      id: 'general',
      workerType: 'synthesizer',
      roleId: 'chat',
      routeCategory: 'synthesizer',
      workerPhase: 'executing',
      toolCategories: ['general', 'web', 'workspace-inspect'],
      toolNames: [],
      resourceLeaseScope: null,
      readonlyDefault: false,
      promptAppend: null,
    },
    {
      id: 'explore',
      workerType: 'scout',
      roleId: 'operator',
      routeCategory: 'scout',
      workerPhase: 'researching',
      toolCategories: ['workspace-inspect', 'web'],
      toolNames: [],
      resourceLeaseScope: null,
      readonlyDefault: true,
      promptAppend: `只读探索。\n${ProbeReadonlyBoundary}`,
    },
  ]
  const builtinTypes = {
    defaultTypeId: 'general',
    listDescriptors: () => builtinDescriptors,
    getDescriptor: (id) => builtinDescriptors.find((entry) => entry.id === id) ?? null,
  }

  // 本地文件自定义 agent 替身：只出一条与 mod 同名的（重名裁决的另一半）。
  const localCustomAgentIds = ['probe.shadowed-agent']
  const modSubAgentTypeProvider = new ModSubAgentTypeProvider({
    builtinTypes,
    toolCategoryIds: ['general', 'web', 'workspace-inspect', 'workspace-edit'],
    readonlyBoundary: ProbeReadonlyBoundary,
    workspaceMutateLeaseScope: 'workspace-mutate',
    listLocalCustomAgentIds: () => localCustomAgentIds,
  })
  // 派发器看到的那张表：内置在前、mod 在后。
  const typeProvider = new CompositeSubAgentTypeProvider(builtinTypes, modSubAgentTypeProvider)

  const runtime = createProbeRuntime({
    [SubAgentsDirectory]: { manifest: envelope(SubAgentsManifest), bindings: SubAgentsBindings },
  })
  runtime.bindSinks({
    subAgentTypes: (records) => modSubAgentTypeProvider.setContributions(records),
  })
  await runtime.assemble({ packs: [packDescriptor('probe.subagents', SubAgentsDirectory)] })
  const overview = runtime.getOverview()
  const findDiagnostic = (code, path) =>
    overview.diagnostics.find((entry) => entry.code === code && entry.path === path)

  step('⑩ mod 子 agent 类型经 subAgentTypes 轴进类型表，可被派发', () => {
    const descriptor = typeProvider.getDescriptor('probe.mod-agent')
    assert.ok(descriptor, 'probe.mod-agent 应可从类型表解析')
    assert.ok(
      typeProvider.listDescriptors().some((entry) => entry.id === 'probe.mod-agent'),
      'probe.mod-agent 应出现在派发器可见的类型清单里'
    )
  })

  step('⑩ 路由面由宿主盖章：绑定自报的角色/阶段/写租约一律不采信', () => {
    const descriptor = typeProvider.getDescriptor('probe.mod-agent')
    const base = builtinTypes.getDescriptor('general')
    assert.equal(descriptor.roleId, base.roleId)
    assert.equal(descriptor.workerType, base.workerType)
    assert.equal(descriptor.routeCategory, base.routeCategory)
    assert.equal(descriptor.workerPhase, base.workerPhase)
    // 声明里没有 workspace-edit，绑定自报的编辑能力与写租约都不算数。
    assert.equal(descriptor.resourceLeaseScope, null)
    const diagnostic = findDiagnostic(
      'desktop.mod.subagent-type-binding-fields-ignored',
      'contributes.subAgentTypes.probe.mod-agent'
    )
    assert.ok(diagnostic, '绑定里的越权字段应留一条诊断')
  })

  step('⑩ 越权工具面被剥：未知类别与 toolNames 都不生效且留诊断', () => {
    const descriptor = typeProvider.getDescriptor('probe.mod-agent')
    assert.deepEqual([...descriptor.toolCategories], ['web'])
    assert.deepEqual([...descriptor.toolNames], [])
    assert.ok(
      findDiagnostic(
        'desktop.mod.subagent-type-tool-categories-dropped',
        'contributes.subAgentTypes.probe.mod-agent.toolCategoryIds'
      ),
      '未知工具类别应留诊断'
    )
    assert.ok(
      findDiagnostic(
        'desktop.mod.subagent-type-tool-names-dropped',
        'contributes.subAgentTypes.probe.mod-agent.toolNames'
      ),
      'toolNames 面对 mod 关闭应留诊断'
    )
  })

  step('⑩ 只读边界文案不可被 mod 顶掉：宿主强制追加在提示词末尾', () => {
    const descriptor = typeProvider.getDescriptor('probe.mod-agent')
    assert.equal(descriptor.readonlyDefault, true)
    assert.ok(descriptor.promptAppend.includes('MOD_AGENT_PROMPT'))
    assert.ok(
      descriptor.promptAppend.endsWith(ProbeReadonlyBoundary),
      `只读边界文案应恒在提示词末尾，实际：${JSON.stringify(descriptor.promptAppend)}`
    )
  })

  step('⑩ 内置类型不可被顶掉：解析仍得内置那条，mod 版本留诊断', () => {
    const descriptor = typeProvider.getDescriptor('explore')
    assert.equal(descriptor.roleId, 'operator')
    assert.ok(!descriptor.promptAppend.includes('HIJACKED_EXPLORE_PROMPT'))
    assert.equal(
      modSubAgentTypeProvider.listDescriptors().some((entry) => entry.id === 'explore'),
      false
    )
    const diagnostic = findDiagnostic(
      'desktop.mod.subagent-type-shadowed-by-builtin',
      'contributes.subAgentTypes.explore'
    )
    assert.ok(diagnostic, '与内置类型重名应留诊断')
  })

  step('⑩ 重名裁决：本地文件自定义 agent 赢，mod 那条从类型表让位并留诊断', () => {
    // 类型表查不到 ⇒ 派发器回落到自定义 agent 仓库，用户手写那份生效。
    assert.equal(typeProvider.getDescriptor('probe.shadowed-agent'), null)
    const diagnostic = findDiagnostic(
      'desktop.mod.subagent-type-shadowed-by-local-file',
      'contributes.subAgentTypes.probe.shadowed-agent'
    )
    assert.ok(diagnostic, '与本地文件 agent 重名应留诊断')
    assert.ok(diagnostic.message.includes('probe.subagents'))
  })

  step('⑩ 缺 description（派发判据）→ 不落地，但留可读诊断', () => {
    assert.equal(typeProvider.getDescriptor('probe.no-description'), null)
    assert.ok(
      findDiagnostic(
        'desktop.mod.subagent-type-description-missing',
        'contributes.subAgentTypes.probe.no-description'
      ),
      '缺 description 应留诊断'
    )
  })

  step('⑩ 设置页视图带来源标注（mod id + 基座），正文可预览', () => {
    const entries = modSubAgentTypeProvider.listCatalog()
    const entry = entries.find((item) => item.id === 'probe.mod-agent')
    assert.ok(entry)
    assert.equal(entry.modId, 'probe.subagents')
    assert.equal(entry.name, 'Mod Agent')
    assert.equal(entry.base, 'general')
    assert.equal(modSubAgentTypeProvider.readPromptMarkdown('probe.mod-agent'), 'MOD_AGENT_PROMPT')
    // 被本地文件盖住的那条不进列表（列表里不会出现两条同名 agent）。
    assert.equal(
      entries.some((item) => item.id === 'probe.shadowed-agent'),
      false
    )
  })

  const subAgentsModService = new DesktopModService(
    {
      list: async () => [
        {
          id: 'probe.subagents',
          kind: 'user',
          displayName: 'probe.subagents pack',
          version: '1.0.0',
          enabled: true,
          provides: ['velaros.agent'],
          specifier: SubAgentsDirectory,
        },
      ],
      setEnabled: async () => true,
      listQuarantine: () => new Map(),
    },
    runtime
  )
  const subAgentsPackView = (await subAgentsModService.getOverview()).packs.find(
    (pack) => pack.id === 'probe.subagents'
  )

  step('⑩ 子 agent 类型轴诊断在 mod 注册表页可见（并进该 mod 那一行的 reasons）', () => {
    assert.ok(subAgentsPackView, 'probe.subagents 应出现在 mod 注册表视图')
    assert.equal(subAgentsPackView.status, 'active')
    assert.ok(subAgentsPackView.reasons.some((reason) => reason.includes('内置类型同名')))
    assert.ok(subAgentsPackView.reasons.some((reason) => reason.includes('本地文件版本')))
  })

  step('⑩ 停用 mod → 类型当场从表中消失（免重启），内置类型不受牵连', () => {
    assert.equal(runtime.deactivate('probe.subagents'), true)
    assert.equal(typeProvider.getDescriptor('probe.mod-agent'), null)
    assert.equal(modSubAgentTypeProvider.listCatalog().length, 0)
    assert.ok(typeProvider.getDescriptor('explore'), '内置类型不受 mod 停用影响')
  })
}

console.log(`OK: agentModWiring 探针全绿，共 ${assertions} 个断言点。`)
