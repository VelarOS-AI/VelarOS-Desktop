#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop AgentModRuntime（两级注册机宿主侧接缝）与 mod 门面的接线契约；
// 零 Electron、零真实文件系统，IO 全靠内存 fixture 注入，bun 直驱源码（含 TS）不建产物。
//
// 覆盖点（对齐 docs/desktop-agent-mod-wiring.md）：
//  ① 合法 manifest 装载 → 贡献进 sink（tools / promptSegments 两个 v1 落点）；
//  ② 非法 manifest（engines range 不可解析）拒载，给可读诊断；
//  ③ requiredAxes 声明了但 contributes 未贡献该轴 → 拒载；
//  ④ 零 pack / pack 清单读不动 → 只装 builtin，`degradedReason` 透出（P3b 起 pack 清单
//     owner 是本地 pack store，「Kernel 缺席」这一降级源已随回旋镖拓扑退役）；
//  ⑤ builtin 投影 ≡ 直连消费（工具载荷逐项 === 同一对象 / 段 id 顺序一致 / 执行模式 id 一致）；
//  ⑥ mod 门面四态视图（本地清单 × 装载报告）+ 进程内启停免重启（P3b 单 owner）；
//  ⑦ 分节信封的 `ui` 节由产品壳解释：激活态才物化设置声明，停用即消失、落盘值不动
//     （蓝图 §3.5 修订第 2 条「装了才出现」；DSL 本身的解析语义归 check:settings-registry）；
//  ⑧ skills 轴（P5 首刀接线）：mod 技能进技能库 / 停用即消失 / 与本地文件技能重名时本地赢并留诊断 /
//     缺绑定与 role 档降级留诊断 / 随包内置 mod 不声明 skills；
//  ⑨ subAgentTypes 轴（P5 第二波接线）：mod 子 agent 类型进类型表 / 内置与本地文件同名时 mod 让位并留诊断 /
//     只读边界文案不可顶掉 / 越权面（toolNames、绑定里的路由字段）被剥并留诊断 / 停用即消失 /
//     随包内置 mod 不声明 subAgentTypes。
//
// 混装批次（①②③在同一次 assemble 内一起装）顺带验证「一个 pack 拒载不牵连其余 pack」。
import assert from 'node:assert/strict'

import {
  AgentSkillRepository,
  BuiltinAgentModId,
  collectBuiltinAgentModTools,
  createBuiltInPromptSegments,
  listExecutionModes,
  PromptRegistry,
} from '@velaros-ai/agent'

import { ModSkillProvider } from '../../src/main/agent/skills/ModSkillProvider.ts'
import { CompositeSubAgentTypeProvider } from '../../src/main/agent/sub-agents/CompositeSubAgentTypeProvider.ts'
import { ModSubAgentTypeProvider } from '../../src/main/agent/sub-agents/ModSubAgentTypeProvider.ts'
import { DesktopAgentModRuntime } from '../../src/main/kernel/AgentModRuntime.ts'
import { DesktopModService } from '../../src/main/kernel/ModService.ts'
import { ModToolProvider } from '../../src/main/tools/ModToolProvider.ts'
import { ToolRegistry } from '../../src/main/tools/ToolRegistry.ts'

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

/**
 * Ring 0 授权账本的空替身。
 *
 * 本探针验的是贡献轴接线，不是授权链；给一个「一位都没授过」的账本即可，
 * 授权链自己的门在别处（见 kernel 权限批）。
 */
const emptyPermissionGrants = {
  listGrantsForMod: () => [],
  revoke: async () => false,
}

function packDescriptor(id, specifier) {
  return { id, version: '1.0.0', enabled: true, provides: [], specifier, kind: 'user' }
}

// velaros.mod.json 分节信封（Platform P4 73c4247 起 loader 只认信封）：
// module 节=窄 kernel descriptor；Agent 路由只看 agent section，不再借 capability id 做标记。
function envelope(agentManifest) {
  return {
    module: {
      id: agentManifest.id,
      version: agentManifest.version,
      apiVersion: 1,
      provides: [],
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
    tools: [{ name: 'probe:echo' }],
    promptSegments: [
      { id: 'probe.segment', stability: 'stable', priority: 500, text: 'PROBE_SEGMENT_TEXT' },
    ],
  },
}
const legalTool = fakeTool('probe:echo')
const LegalBindings = { tools: { 'probe:echo': legalTool } }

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
    tools: [{ name: 'probe:required_axes' }],
  },
}
const RequiredAxesBindings = {
  tools: { 'probe:required_axes': fakeTool('probe:required_axes') },
}

console.log('agentModWiring: Desktop AgentModRuntime 构造级探针')

// ─── ①②③：混装一批 pack，一次 assemble ───────────────────────────────────────
{
  const capturedTools = {}
  const capturedPromptSegments = []
  const runtime = createProbeRuntime({
    [LegalDirectory]: { manifest: envelope(LegalManifest), bindings: LegalBindings },
    [IllegalDirectory]: { manifest: envelope(IllegalManifest) },
    [RequiredAxesDirectory]: { manifest: envelope(RequiredAxesManifest), bindings: RequiredAxesBindings },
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
    assert.ok(Object.hasOwn(capturedTools, 'probe:echo'))
    assert.equal(capturedTools['probe:echo'].payload, legalTool)
  })

  step('① 工具轴 sink 拿得到 manifest 声明（类别归属的唯一权威）', () => {
    const record = capturedTools['probe:echo']
    assert.equal(record.modId, 'probe.legal')
    assert.equal(record.declaration.name, 'probe:echo')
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

  step('混装批次：一个 pack 拒载不牵连其余 pack（隔离性）', () => {
    assert.equal(findMod('probe.legal').status, 'active')
    assert.equal(overview.mods.length, 4) // builtin + legal + illegal + required-axes
  })
}

// ─── ⑤⑥：清单不可读只装 builtin + 投影同一性 ─────────────────────────────────
{
  const degradedReason = 'agentModWiring probe: pack registry unreadable'
  const runtime = createProbeRuntime({})
  await runtime.assembleDegraded(degradedReason)
  const overview = runtime.getOverview()

  step('④ 清单读不动只装 builtin，degradedReason 透出', () => {
    assert.equal(overview.assembled, true)
    assert.equal(overview.degradedReason, degradedReason)
    assert.equal(overview.mods.length, 1)
    assert.equal(overview.mods[0].modId, BuiltinAgentModId)
    // partial 而非 active：内置 mod 声明的 executionModes 轴在 Desktop 没有落点（见下一步）。
    assert.equal(overview.mods[0].status, 'partial')
  })

  step('④ 内置 mod 的有落点轴照常生效，未接线轴如实报账（不假装全绿）', () => {
    const summary = overview.mods[0]
    assert.deepEqual([...summary.activeAxes].sort(), ['promptSegments', 'tools'].sort())
    // `executionModes` 在 Desktop 没有落点（执行模式表由 agent 包直连消费，不走 mod 轴）。
    // 宿主如实收缩 supportedAxes 之后它落进未接线档：状态 partial + 一条可读诊断。
    assert.deepEqual([...summary.unroutedAxes], ['executionModes'])
    assert.deepEqual([...summary.absentAxes], ['executionModes'])
    assert.equal(summary.status, 'partial')
    const unrouted = overview.diagnostics.find(
      (entry) => entry.code === 'desktop.mod.axis-unrouted' && entry.modId === BuiltinAgentModId
    )
    assert.ok(unrouted, '未接线轴必须留 desktop.mod.axis-unrouted 诊断')
    assert.ok(unrouted.path.includes('executionModes'))
  })

  const projection = runtime.projectBuiltinContributions()

  step('⑤ 工具名集合相等', () => {
    const directToolNames = Object.keys(collectBuiltinAgentModTools()).sort()
    const projectedToolNames = projection.tools.map((record) => record.key).sort()
    assert.deepEqual(projectedToolNames, directToolNames)
    assert.ok(directToolNames.length > 0)
  })

  step('⑤ 工具载荷逐项 === 同一对象（Loader 未复制未包装）', () => {
    const directTools = collectBuiltinAgentModTools()
    const projectedByName = new Map(projection.tools.map((record) => [record.key, record.payload]))
    for (const [name, tool] of Object.entries(directTools)) {
      assert.equal(projectedByName.get(name), tool, `工具「${name}」载荷应与直连引用同一对象`)
    }
  })

  step('⑤ 提示词段 id 与顺序一致', () => {
    const directSegmentIds = createBuiltInPromptSegments().map((segment) => segment.id)
    const projectedSegmentIds = projection.surface.promptSegments.map((segment) => segment.id)
    assert.deepEqual(projectedSegmentIds, directSegmentIds)
    assert.ok(directSegmentIds.length > 0)
  })

  step('⑥ 内置 mod 不声明 skills（技能由宿主两来源供，声明空轴只会造零消费者假贡献）', () => {
    assert.equal(projection.skills.length, 0)
  })

  step('⑥ 内置 mod 不声明 subAgentTypes（内置类型表是宿主产品语义，不走 mod 轴）', () => {
    assert.equal(projection.subAgentTypes.length, 0)
  })

  step('⑥ 执行模式走直连、不经 mod 轴：投影为空，Desktop 行为不受影响', () => {
    // 曾经这里断言「投影出的执行模式 id 与直连一致」。那条断言的前提是 Desktop 声明支持
    // executionModes 轴——而它从来没有落点：全仓没有一个 `surface.executionModes` 的读者，
    // 执行模式由 `@velaros-ai/agent` 内部直连消费。声明支持只是为了让内置 mod 看起来 active，
    // 代价是 `requiredAxes` 那道 fail-closed 门被架空。收缩之后轴的贡献不再进注册表，
    // 而直连那条路一字未动——这正是「行为零变化」的检验点。
    assert.equal(projection.surface.executionModes.length, 0)
    assert.ok(listExecutionModes().length > 0, '直连的执行模式表照常非空')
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
    provides: [],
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
  const modService = new DesktopModService(packStore, runtime, emptyPermissionGrants)

  await modService.assemble()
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
        {
          id: 'probe.mod-skill',
          name: 'Mod Skill',
          description: 'mod 贡献的技能',
          priority: 40,
          spaces: ['system'],
        },
        { id: 'probe.shadowed', name: 'Mod Shadowed Skill', spaces: ['system'] },
        { id: 'probe.role-skill', name: 'Role Skill', skillKind: 'role', spaces: ['system'] },
        { id: 'probe.unbound', name: 'Unbound Skill', spaces: ['system'] },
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
    capabilityScopes: ['system'],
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
    capabilityScopes: ['system'],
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
    const descriptors = skillRepository.listSkillsForRole('chat', [], 'system')
    const descriptor = descriptors.find((entry) => entry.id === 'probe.mod-skill')
    assert.ok(descriptor, 'probe.mod-skill 应对 chat 角色可见')
    assert.equal(descriptor.label, 'Mod Skill')
  })

  step('⑨ 声明是权威、来源由宿主盖章（mod 自报的 id/label/来源一律被覆写）', () => {
    const skill = skillRepository.readSkillForRole('chat', 'probe.mod-skill', [], 'system')
    assert.ok(skill, 'probe.mod-skill 应可由 tooling:read 读取')
    assert.equal(skill.id, 'probe.mod-skill')
    assert.equal(skill.sourceKind, 'plugin')
    assert.equal(skill.sourceId, 'agent-mods')
    assert.equal(skill.markdown, 'MOD_SKILL_BODY')
    // 目录式资源不对 mod 开放：读不出来的指针一律不下发给模型。
    assert.equal(skill.resourcePaths, undefined)
    assert.equal(skill.baseDir, undefined)
  })

  step('⑨ role 档不对 mod 开放：降级成 capability 且正文不进系统提示', () => {
    const skill = skillRepository.readSkillForRole('chat', 'probe.role-skill', [], 'system')
    assert.equal(skill.skillKind, 'capability')
    const markdown = skillRepository.getSkillMarkdownForRole('chat', [], [], 'system')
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
    const skill = skillRepository.readSkillForRole('chat', 'probe.shadowed', [], 'system')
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
    assert.equal(skillRepository.readSkillForRole('chat', 'probe.unbound', [], 'system'), null)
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
          provides: [],
          specifier: SkillsDirectory,
        },
      ],
      setEnabled: async () => true,
      listQuarantine: () => new Map(),
    },
    runtime,
    emptyPermissionGrants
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
    assert.equal(
      skillRepository.readSkillForRole('chat', 'probe.mod-skill', [], 'system'),
      null
    )
    assert.equal(modSkillProvider.listCatalog().length, 0)
    const survivor = skillRepository.readSkillForRole('chat', 'probe.shadowed', [], 'system')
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
          toolNames: ['project:run'],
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
        toolCategories: ['project-changes'],
        resourceLeaseScope: 'project-mutate',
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
      toolCategories: ['general', 'web', 'project-files'],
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
      toolCategories: ['project-files', 'web'],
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
    toolCategoryIds: ['general', 'web', 'project-files', 'project-changes'],
    readonlyBoundary: ProbeReadonlyBoundary,
    projectMutateLeaseScope: 'project-mutate',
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
    // 声明里没有 project-changes，绑定自报的编辑能力与写租约都不算数。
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
          provides: [],
          specifier: SubAgentsDirectory,
        },
      ],
      setEnabled: async () => true,
      listQuarantine: () => new Map(),
    },
    runtime,
    emptyPermissionGrants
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

// ─── ⑪：未接线诊断 + 贡献级停用（mod 设置分片的读写闭环） ─────────────────────
{
  const OverridesDirectory = '/virtual/probe-overrides'
  const OverridesManifest = {
    id: 'probe.overrides',
    version: '1.0.0',
    manifestSchemaVersion: 1,
    engines: { velaros: '*' },
    trust: 'bundled-official',
    contributes: {
      skills: [
        {
          id: 'probe.toggle-me',
          name: 'Toggle Me',
          description: '可被贡献级开关关掉的技能',
          spaces: ['system'],
        },
        {
          id: 'probe.stays-on',
          name: 'Stays On',
          description: '同 mod 的另一条技能，不受牵连',
          spaces: ['system'],
        },
      ],
      // 闭集里合法、但今天没有派发点的 seam：注册得进，永远不触发。
      hooks: [{ id: 'probe.compaction-hook', seam: 'compaction:before' }],
      // Desktop 没有落点的轴：应进未接线档并留 desktop.mod.axis-unrouted 诊断。
      turnContextSources: [{ id: 'probe.source', label: 'Probe source' }],
    },
  }
  const overrideSkillBinding = (markdown) => ({
    markdown,
    sourceKind: 'global',
    sourceId: 'mod-self-declared',
    skillKind: 'capability',
    autoInjectPromptFeatures: [],
    capabilityScopes: ['system'],
  })
  const OverridesBindings = {
    skills: {
      'probe.toggle-me': overrideSkillBinding('TOGGLE_ME_BODY'),
      'probe.stays-on': overrideSkillBinding('STAYS_ON_BODY'),
    },
    hooks: { 'probe.compaction-hook': () => undefined },
  }

  // 内存版 mod 设置分片：装配层交给落点的就是这一对读写端口（真身是 ConfigService）。
  const modSettingsStore = new Map()
  const modSettings = {
    read: (modId) => modSettingsStore.get(modId) ?? {},
    patch: (modId, values) => {
      modSettingsStore.set(modId, { ...(modSettingsStore.get(modId) ?? {}), ...values })
    },
  }

  const overridesSkillProvider = new ModSkillProvider({
    roleIds: ['chat'],
    listLocalSkillIds: () => [],
  })
  const overridesRepository = new AgentSkillRepository([overridesSkillProvider])
  const runtime = new DesktopAgentModRuntime({
    versions: { velarosVersion: '0.3.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
    reader: createFixtureReader({
      [OverridesDirectory]: { manifest: envelope(OverridesManifest), bindings: OverridesBindings },
    }),
    modSettings,
  })
  runtime.bindSinks({
    skills: (records, context) => overridesSkillProvider.setContributions(records, context),
  })
  await runtime.assemble({ packs: [packDescriptor('probe.overrides', OverridesDirectory)] })
  const overview = runtime.getOverview()

  step('⑪ 未接线轴如实报账：不进 activeAxes，进 unroutedAxes 并留可读诊断', () => {
    const summary = overview.mods.find((mod) => mod.modId === 'probe.overrides')
    assert.ok(summary)
    assert.equal(summary.activeAxes.includes('turnContextSources'), false)
    assert.deepEqual([...summary.unroutedAxes], ['turnContextSources'])
    assert.ok(
      overview.diagnostics.some(
        (entry) =>
          entry.code === 'desktop.mod.axis-unrouted' && entry.modId === 'probe.overrides'
      ),
      '未接线轴必须留 desktop.mod.axis-unrouted 诊断'
    )
  })

  step('⑪ 未接线 seam 注册成功但当场留诊断（不靠「钩子一辈子不响」去发现）', () => {
    assert.ok(
      overview.diagnostics.some(
        (entry) => entry.code === 'mod.seam-not-wired' && entry.modId === 'probe.overrides'
      ),
      'compaction:before 尚无派发点，注册时应留 mod.seam-not-wired 诊断'
    )
  })

  step('⑪ 缺省全开：没拨过开关的 mod 技能照常进技能库', () => {
    assert.ok(overridesRepository.readSkillForRole('chat', 'probe.toggle-me', [], 'system'))
    assert.ok(overridesRepository.readSkillForRole('chat', 'probe.stays-on', [], 'system'))
  })

  step('⑪ 贡献级停用：只关这一条，同 mod 其余技能不受牵连，值落 mod 设置分片', () => {
    assert.equal(overridesSkillProvider.setEnabled('probe.toggle-me', false), true)
    assert.equal(
      overridesRepository.readSkillForRole('chat', 'probe.toggle-me', [], 'system'),
      null
    )
    assert.ok(overridesRepository.readSkillForRole('chat', 'probe.stays-on', [], 'system'))
    assert.equal(
      modSettingsStore.get('probe.overrides')['$contribution.skills.probe.toggle-me.enabled'],
      false
    )
    // 列表里仍看得见（带 enabled:false），否则用户关掉之后就再也找不回那个开关。
    const entry = overridesSkillProvider
      .listCatalog()
      .find((item) => item.id === 'probe.toggle-me')
    assert.ok(entry)
    assert.equal(entry.enabled, false)
  })

  // 重放一次投影 = 「重启后再装一遍」的等价动作（step 是同步的，await 放在外面）。
  await runtime.assemble({ packs: [packDescriptor('probe.overrides', OverridesDirectory)] })
  step('⑪ 停用位跨装载存活：重放投影后仍然关着（重启等价）', () => {
    assert.equal(
      overridesRepository.readSkillForRole('chat', 'probe.toggle-me', [], 'system'),
      null
    )
    assert.ok(overridesRepository.readSkillForRole('chat', 'probe.stays-on', [], 'system'))
  })

  step('⑪ 重新启用即刻复活（免重启）', () => {
    assert.equal(overridesSkillProvider.setEnabled('probe.toggle-me', true), true)
    assert.ok(overridesRepository.readSkillForRole('chat', 'probe.toggle-me', [], 'system'))
  })

  step('⑪ 不是 mod 技能的 id 一律不命中（调用方据此回落本地文件技能）', () => {
    assert.equal(overridesSkillProvider.setEnabled('probe.not-a-mod-skill', false), false)
  })
  step('⑪ 停用 Mod 后，未接线诊断随当前激活状态消失', () => {
    assert.equal(runtime.deactivate('probe.overrides'), true)
    assert.ok(!runtime.getOverview().diagnostics.some((entry) =>
      entry.code === 'desktop.mod.axis-unrouted' && entry.modId === 'probe.overrides'))
  })
}

// ─── ⑫：宿主落地提交失败必须撤销整 Mod，保留此前完整投影 ──────────────────────
{
  const directory = (id) => `/virtual/${id}`
  const fixture = (id, toolName, required = true) => ({
    manifest: envelope({
      id, version: '1.0.0', manifestSchemaVersion: 1,
      engines: { velaros: '*', agent: '*' }, trust: 'bundled-official',
      requiredAxes: required ? ['tools'] : [],
      contributes: {
        tools: [{ name: toolName, categoryId: 'system' }],
        promptSegments: [{ id: `${id}.prompt`, stability: 'stable', priority: 500, text: id }],
        hooks: [{ id: `${id}.hook`, event: 'session:start' }],
      },
    }),
    bindings: { tools: { [toolName]: fakeTool(toolName) }, hooks: { [`${id}.hook`]: () => undefined } },
  })
  const fixtures = {
    [directory('probe.healthy')]: fixture('probe.healthy', 'probe:healthy'),
    [directory('probe.required-clash')]: fixture('probe.required-clash', 'host:clash'),
    [directory('probe.optional-clash')]: fixture('probe.optional-clash', 'host:clash', false),
    [directory('probe.commit-error')]: fixture('probe.commit-error', 'probe:commit_error'),
    [directory('probe.after-error')]: fixture('probe.after-error', 'probe:after_error'),
  }
  const runtime = createProbeRuntime(fixtures)
  const registry = new ToolRegistry()
  const hostTool = fakeTool('host:clash')
  registry.register('host:clash', hostTool, 'system')
  const provider = new ModToolProvider()
  const promptRegistry = new PromptRegistry()
  let liveSurface = null
  let livePrompts = []
  let writes = 0
  runtime.bindSinks({
    prepare: (projection) => {
      const candidate = new ModToolProvider()
      assert.deepEqual(candidate.setSurface(projection.tools, projection.surface), [])
      registry.assertProviderRegistration(candidate)
      promptRegistry.clone().registerMany([...projection.surface.promptSegments])
    },
    surface: (surface) => { liveSurface = surface; writes += 1 },
    tools: (records, surface) => {
      const diagnostics = provider.setSurface(records, surface)
      registry.registerProvider(provider)
      return diagnostics
    },
    promptSegments: (segments) => {
      livePrompts = segments.map((segment) => segment.id)
      if (livePrompts.includes('probe.commit-error.prompt')) throw new Error('probe: unexpected prompt sink failure')
    },
  })
  await runtime.assemble({ packs: [packDescriptor('probe.healthy', directory('probe.healthy'))] })
  assert.ok(runtime.isModActive('probe.healthy'), JSON.stringify(runtime.getOverview()))
  const baselineWrites = writes
  const requiredAccepted = await runtime.activatePack(packDescriptor('probe.required-clash', directory('probe.required-clash')))
  step('⑫ required tools 撞名：预检拒载且 surface/prompt/tool 未发生半提交', () => {
    assert.equal(requiredAccepted, false)
    assert.equal(writes, baselineWrites, '只读预检失败不得写 live surface')
    assert.equal(runtime.isModActive('probe.required-clash'), false)
    assert.deepEqual(livePrompts, ['probe.healthy.prompt'])
    assert.ok(registry.get('probe:healthy'))
    assert.equal(registry.get('host:clash').execute !== undefined, true)
    assert.ok(!runtime.hooks.list('session:start').some((entry) => entry.modId === 'probe.required-clash'))
    const summary = runtime.getOverview().mods.find((mod) => mod.modId === 'probe.required-clash')
    assert.equal(summary.status, 'rejected')
    assert.deepEqual(summary.activeAxes, [])
    assert.equal(summary.contributionCount, 0)
    assert.ok(summary.reasons.some((reason) => reason.includes('host:clash')))
    assert.ok(runtime.getOverview().diagnostics.some((entry) => entry.modId === 'probe.required-clash' && entry.code === 'desktop.mod.activation-failed'))
  })
  const optionalAccepted = await runtime.activatePack(packDescriptor('probe.optional-clash', directory('probe.optional-clash')))
  step('⑫ 可选轴的工具冲突仍属 resolve 错误；不伪装为可用 partial', () => {
    assert.equal(optionalAccepted, false)
    assert.equal(runtime.getOverview().mods.find((mod) => mod.modId === 'probe.optional-clash').status, 'rejected')
    assert.equal(writes, baselineWrites)
  })
  const failedCommitAccepted = await runtime.activatePack(packDescriptor('probe.commit-error', directory('probe.commit-error')))
  step('⑫ 意外 sink 提交异常：回放之前完整投影并撤销候选 hooks', () => {
    assert.equal(failedCommitAccepted, false)
    assert.ok(registry.get('probe:healthy'))
    assert.equal(registry.get('probe:commit_error'), undefined)
    assert.deepEqual(livePrompts, ['probe.healthy.prompt'])
    assert.ok(!liveSurface.promptSegments.some((segment) => segment.id === 'probe.commit-error.prompt'))
    assert.ok(!runtime.hooks.list('session:start').some((entry) => entry.modId === 'probe.commit-error'))
    assert.equal(runtime.getOverview().mods.find((mod) => mod.modId === 'probe.commit-error').status, 'rejected')
  })
  const afterAccepted = await runtime.activatePack(packDescriptor('probe.after-error', directory('probe.after-error')))
  step('⑫ 拒载后健康 pack 继续激活，已有工具与提示词保持可用', () => {
    assert.equal(afterAccepted, true)
    assert.ok(registry.get('probe:healthy'))
    assert.ok(registry.get('probe:after_error'))
    assert.deepEqual(livePrompts, ['probe.healthy.prompt', 'probe.after-error.prompt'])
  })
  fixtures[directory('probe.required-clash')] = fixture('probe.required-clash', 'probe:fixed')
  fixtures[directory('probe.required-clash')].manifest.agent.engines.velaros = '<0.1.0'
  const invalidRetryAccepted = await runtime.activatePack(packDescriptor('probe.required-clash', directory('probe.required-clash')))
  step('⑫ 重试被 Loader 拒载时，显示这次拒载原因', () => {
    assert.equal(invalidRetryAccepted, false)
    const summaries = runtime.getOverview().mods.filter((mod) => mod.modId === 'probe.required-clash')
    assert.equal(summaries.length, 1)
    assert.ok(summaries[0].reasons.some((reason) => reason.includes('<0.1.0')))
    assert.ok(!summaries[0].reasons.some((reason) => reason.includes('host:clash')))
  })
  fixtures[directory('probe.required-clash')] = fixture('probe.required-clash', 'probe:fixed')
  const retryAccepted = await runtime.activatePack(packDescriptor('probe.required-clash', directory('probe.required-clash')))
  step('⑫ 修正冲突后原 Mod 可重试，旧 rejected 结果被当前生效状态取代', () => {
    assert.equal(retryAccepted, true)
    assert.equal(runtime.getOverview().mods.find((mod) => mod.modId === 'probe.required-clash').status, 'active')
    assert.equal(runtime.getOverview().mods.filter((mod) => mod.modId === 'probe.required-clash').length, 1)
    assert.ok(registry.get('probe:fixed'))
  })
  const invalidProvider = {
    id: 'invalid-batch', kind: 'plugin', label: 'invalid',
    listTools: () => [
      { name: 'probe:first_valid', tool: fakeTool('probe:first_valid'), categoryId: 'system' },
      { name: 'probe:second_invalid', tool: fakeTool('probe:wrong_contract'), categoryId: 'system' },
    ],
  }
  step('⑫ 整 provider 的契约先校验，后项非法不残留前项注册', () => {
    assert.throws(() => registry.registerProvider(invalidProvider), /契约名不一致/)
    assert.equal(registry.get('probe:first_valid'), undefined)
  })

  let broken = false
  runtime.bindSinks({
    promptSegments: (segments) => {
      if (broken) throw new Error('probe: restore failed')
      if (segments.some((segment) => segment.id === 'probe.commit-error.prompt')) {
        broken = true
        throw new Error('probe: commit failed')
      }
    },
  })
  await assert.rejects(
    runtime.activatePack(packDescriptor('probe.commit-error', directory('probe.commit-error'))),
    (error) => error.code === 'MOD_PROJECTION_ROLLBACK_FAILED'
  )
  step('⑫ 提交和回放均失败：全局降级可见，不宣称 pack 投影仍可用', () => {
    const overview = runtime.getOverview()
    assert.match(overview.degradedReason, /需要重新装配/)
    assert.ok(overview.diagnostics.some((entry) => entry.code === 'desktop.mod.projection-unavailable'))
    assert.equal(runtime.isModActive('probe.healthy'), false)
    assert.equal(runtime.isModActive(BuiltinAgentModId), true)
    assert.deepEqual(overview.mods.find((mod) => mod.modId === 'probe.healthy').activeAxes, [])
    assert.ok(!runtime.getSurfaceSnapshot().promptSegments.some((segment) => segment.id === 'probe.healthy.prompt'))
  })
  await assert.rejects(
    runtime.activatePack(packDescriptor('probe.after-error', directory('probe.after-error'))),
    (error) => error.code === 'MOD_PROJECTION_RECOVERY_REQUIRED'
  )
  await assert.rejects(runtime.assemble())
  step('⑫ 损坏期间阻止增量激活，重装失败保留降级状态', () => {
    assert.match(runtime.getOverview().degradedReason, /需要重新装配/)
    assert.equal(runtime.isModActive('probe.healthy'), false)
  })
  broken = false
  await runtime.assemble()
  step('⑫ 完整重装成功才清除降级，之前健康 pack 再次可用', () => {
    assert.equal(runtime.getOverview().degradedReason, null)
    assert.equal(runtime.isModActive('probe.healthy'), true)
    assert.ok(!runtime.getOverview().diagnostics.some((entry) => entry.code === 'desktop.mod.projection-unavailable'))
  })
}

// ─── ⑬：发现阶段失败和跳过事实按 pack 当前尝试报告 ────────────────────────────
{
  const id = 'probe.discovery'
  const pack = packDescriptor(id, `/virtual/${id}`)
  const manifest = envelope({
    id, version: '1.0.0', manifestSchemaVersion: 1,
    engines: { velaros: '*', agent: '*' }, trust: 'bundled-official',
    contributes: { promptSegments: [{ id: `${id}.prompt`, stability: 'stable', priority: 1, text: 'discovered' }] },
  })
  let mode = 'unreadable'
  const runtime = new DesktopAgentModRuntime({
    versions: { velarosVersion: '0.3.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
    reader: {
      readManifest: () => {
        if (mode === 'unreadable') throw new Error('probe: manifest unavailable')
        if (mode === 'envelope-invalid') return { module: { id } }
        if (mode === 'agent-absent') return { module: manifest.module }
        return manifest
      },
      loadBindings: () => {
        if (mode === 'bindings-unloadable') throw new Error('probe: bindings unavailable')
        return undefined
      },
    },
  })
  const diagnostics = () => runtime.getOverview().diagnostics.filter((entry) => entry.modId === id)
  const summary = () => runtime.getOverview().mods.find((mod) => mod.modId === id)
  assert.equal(await runtime.activatePack(pack), false)
  step('⑬ 清单读取失败进入 overview 的当前拒载原因与原始发现码', () => {
    assert.equal(summary().status, 'rejected')
    assert.deepEqual(summary().activeAxes, [])
    assert.ok(summary().reasons.some((reason) => reason.includes('manifest unavailable')))
    assert.deepEqual(diagnostics().map((entry) => entry.code), ['mod.pack-unreadable'])
  })
  mode = 'bindings-unloadable'
  assert.equal(await runtime.activatePack(pack), false)
  step('⑬ 绑定加载失败替换同 pack 上一次发现诊断', () => {
    assert.equal(summary().status, 'rejected')
    assert.ok(summary().reasons.some((reason) => reason.includes('bindings unavailable')))
    assert.deepEqual(diagnostics().map((entry) => entry.code), ['mod.pack-bindings-unloadable'])
  })
  mode = 'envelope-invalid'
  assert.equal(await runtime.activatePack(pack), false)
  step('⑬ 非法信封展示发现阶段验证原因', () => {
    assert.equal(summary().status, 'rejected')
    assert.ok(summary().reasons.length > 0)
    assert.ok(diagnostics().length > 0)
    assert.ok(!diagnostics().some((entry) => entry.code === 'mod.pack-bindings-unloadable'))
  })
  mode = 'agent-absent'
  assert.equal(await runtime.activatePack(pack), false)
  step('⑬ 缺 Agent 节只报告 owner 跳过，不伪装成拒载', () => {
    assert.equal(summary(), undefined)
    assert.deepEqual(diagnostics().map((entry) => entry.code), ['mod.pack-agent-section-absent'])
  })
  assert.equal(await runtime.activatePack({ ...pack, enabled: false }), false)
  step('⑬ 用户停用替换跳过原因，不留下此前拒载状态', () => {
    assert.equal(summary(), undefined)
    assert.deepEqual(diagnostics().map((entry) => entry.code), ['mod.pack-disabled'])
  })
  mode = 'healthy'
  assert.equal(await runtime.activatePack(pack), true)
  step('⑬ 修正发现失败后成功激活，旧发现诊断清除', () => {
    assert.equal(summary().status, 'active')
    assert.deepEqual(diagnostics(), [])
  })
}

console.log(`OK: agentModWiring 探针全绿，共 ${assertions} 个断言点。`)
