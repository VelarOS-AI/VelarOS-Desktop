#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop AgentModRuntime（两级注册机宿主侧接缝）与 mod 门面的接线契约；
// 零 Electron、零真实文件系统，IO 全靠内存 fixture 注入，bun 直驱源码（含 TS）不建产物。
//
// 覆盖点（对齐 docs/desktop-agent-mod-wiring.md）：
//  ① 合法 manifest 装载 → 贡献进 sink（tools / promptSegments 两个 v1 落点）；
//  ② 非法 manifest（engines range 不可解析）拒载，给可读诊断；
//  ③ requiredAxes 声明了但 contributes 未贡献该轴 → 拒载；
//  ④ Desktop 未接线轴（如 skills）装载成功但记 `desktop.mod.axis-unrouted` 诊断；
//  ⑤ 零 pack / pack 清单读不动 → 只装 builtin，`degradedReason` 透出（P3b 起 pack 清单
//     owner 是本地 pack store，「Kernel 缺席」这一降级源已随回旋镖拓扑退役）；
//  ⑥ builtin 投影 ≡ 直连消费（工具载荷逐项 === 同一对象 / 段 id 顺序一致 / 执行模式 id 一致）；
//  ⑦ mod 门面四态视图（本地清单 × 装载报告）+ 进程内启停免重启（P3b 单 owner）；
//  ⑧ 分节信封的 `ui` 节由产品壳解释：激活态才物化设置声明，停用即消失、落盘值不动
//     （蓝图 §3.5 修订第 2 条「装了才出现」；DSL 本身的解析语义归 check:settings-registry）。
//
// 混装批次（①②③④在同一次 assemble 内一起装）顺带验证「一个 pack 拒载不牵连其余 pack」。
import assert from 'node:assert/strict'

import {
  BuiltinAgentModId,
  collectBuiltinAgentModTools,
  createBuiltInPromptSegments,
  listExecutionModes,
} from '@velaros-ai/agent'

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

// ─── fixture: Desktop 未接线轴（skills）（④） ─────────────────────────────────
const UnroutedDirectory = '/virtual/probe-unrouted'
const UnroutedManifest = {
  id: 'probe.unrouted',
  version: '1.0.0',
  manifestSchemaVersion: 1,
  engines: { velaros: '*' },
  trust: 'bundled-official',
  contributes: {
    skills: [{ id: 'probe.skill', name: 'Probe Skill' }],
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
    tools: (tools) => Object.assign(capturedTools, tools),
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
    assert.equal(capturedTools['probe.echo'], legalTool)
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

  step('④ 未接线轴（skills）装载成功但记入 axis-unrouted 账', () => {
    const summary = findMod('probe.unrouted')
    assert.ok(summary, 'probe.unrouted 应出现在 overview.mods')
    assert.equal(summary.status, 'active')
    assert.ok(summary.activeAxes.includes('skills'))
    assert.ok(summary.unroutedAxes.includes('skills'))
  })

  step('④ axis-unrouted 诊断可读且指名 mod 与轴', () => {
    const diagnostic = overview.diagnostics.find(
      (entry) => entry.code === 'desktop.mod.axis-unrouted' && entry.modId === 'probe.unrouted'
    )
    assert.ok(diagnostic, '应存在 probe.unrouted 的 desktop.mod.axis-unrouted 诊断')
    assert.ok(diagnostic.message.includes('skills'))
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
    const projectedToolNames = Object.keys(projection.tools).sort()
    assert.deepEqual(projectedToolNames, directToolNames)
    assert.ok(directToolNames.length > 0)
  })

  step('⑥ 工具载荷逐项 === 同一对象（Loader 未复制未包装）', () => {
    const directTools = collectBuiltinAgentModTools()
    for (const [name, tool] of Object.entries(directTools)) {
      assert.equal(projection.tools[name], tool, `工具「${name}」载荷应与直连引用同一对象`)
    }
  })

  step('⑥ 提示词段 id 与顺序一致', () => {
    const directSegmentIds = createBuiltInPromptSegments().map((segment) => segment.id)
    const projectedSegmentIds = projection.promptSegments.map((segment) => segment.id)
    assert.deepEqual(projectedSegmentIds, directSegmentIds)
    assert.ok(directSegmentIds.length > 0)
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
  runtime.bindSinks({ tools: () => undefined, promptSegments: () => undefined })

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

console.log(`OK: agentModWiring 探针全绿，共 ${assertions} 个断言点。`)
