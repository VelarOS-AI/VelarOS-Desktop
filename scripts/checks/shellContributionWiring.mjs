#!/usr/bin/env bun
// 用途：构造级探针——校验壳 UI 三轴贡献的五条接线契约（注册表收集 / 条件求值 / 意图路由 /
// builtin 自食狗粮等价 / mod 声明物化与宽容解析）；零 Electron、零 React、零真实文件系统
// （唯一的磁盘读取是把 builtin 迁移点当文本读，用于绞杀者等价性核对），bun 直驱源码纯模块。
//
// 覆盖点（对齐 docs/mod-architecture-blueprint.md §十 10.3 / 10.4 / 10.6）：
//  ① 注册表收集：builtin 与 mod 经**同一个** defineShell*Contribution 出口；稳定排序（order → id）；
//     单 id 单 owner（冲突拒载）；mod 不得带渲染节点位（T3 限 bundled-official）；
//     mod 不得带 builtin-callback（命令只能是 10.4 的四条声明式意图）；
//  ② 条件求值：闭集条件键合取、space 析取、空 space 数组 fail-closed；
//  ③ 意图路由：四条意图各命中各自端口；端口缺席 → unavailable；invoke-capability 无 broker → deny；
//     open-url 协议白名单；T3 code-handler 留位不实装；
//  ④ 绞杀者验收：舞台按钮的手写常量 / 辅助页签运行时数组 / Dock 的 items.map 渲染路径**物理删除**，
//     三处内置面改走注册表；
//  ⑤ mod 物化 + 宽容解析：激活态才出、停用即消失、来源标注、意图闭集不被绕过；
//     形态宽容（坏形状降级不拒载）× 语义零宽容（缺 id/label/command/渲染档一律丢弃 + 可读诊断）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { parseModShellContributions } from '../../src/main/kernel/ModShellContributions.ts'
import {
  buildChatSpaceDockContributions,
  buildProjectStageActionContributions,
  WorkspaceStageActionContributionIds,
} from '../../src/renderer/src/features/shell/contributions/builtinShellContributions.ts'
import {
  collectModShellContributionBindings,
  materializeModShellActionContributions,
  materializeModShellDockContributions,
  materializeModShellPageContributions,
  materializeModShellSidePanelContributions,
} from '../../src/renderer/src/features/shell/contributions/modShellContributionModel.ts'
import { executeShellCommand } from '../../src/renderer/src/features/shell/contributions/shellContributionIntents.ts'
import {
  buildShellContributionIndex,
  defineShellActionContribution,
  defineShellDockContribution,
  defineShellSidePanelContribution,
  evaluateShellContributionWhen,
  resolveVisibleShellContributions,
} from '../../src/renderer/src/features/shell/contributions/shellContributionRegistry.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(`../../${relativePath}`, import.meta.url)), 'utf8')
}

/**
 * 解析器的信任级入参：W3 起 `parseModShellContributions` 必须显式收信任级（T3 / code-handler
 * 的门）。本组断言的是**轴**语义，因此统一喂放行档；不放行档的拒载断言在 shellRendererWiring。
 */
const parseUi = (ui, trust = 'bundled-official') => parseModShellContributions(ui, { trust })

const noopCommand = { kind: 'builtin-callback', run: () => undefined }
const openUrlCommand = { kind: 'open-url', url: 'https://example.com' }
const modSource = { modId: 'acme', modName: 'Acme' }
const fullContext = {
  space: 'project',
  stageVisible: true,
  stageOpen: true,
  hasProjectStage: true,
  debugFeatures: true,
}

console.log('shellContributionWiring: 壳 UI 三轴贡献构造级探针')

// ─── ①：注册表收集语义 ────────────────────────────────────────────────────────
{
  step('① define* 归一形状：补默认 order、source / when / 节点位缺省为 null', () => {
    const action = defineShellActionContribution({
      id: 'builtin.action.a',
      iconId: 'gear',
      tooltip: 'A',
      command: noopCommand,
    })
    assert.equal(action.axis, 'action')
    assert.equal(action.source, null)
    assert.equal(action.when, null)
    assert.equal(typeof action.order, 'number')
    assert.equal(action.active, false)
    assert.equal(action.disabled, false)

    const panel = defineShellSidePanelContribution({ id: 'builtin.panel.a', title: 'P' })
    // label 缺省回落 title；closable 默认真；渲染位与渲染档都缺省为 null。
    assert.equal(panel.label, 'P')
    assert.equal(panel.closable, true)
    assert.equal(panel.render, null)
    assert.equal(panel.renderer, null)
  })

  step('① 三轴同一出口：builtin 与 mod 贡献结构无差别，只有 source 不同', () => {
    const builtin = defineShellDockContribution({
      id: 'builtin.dock.space.system',
      iconId: 'space-system',
      label: '系统',
      command: noopCommand,
    })
    const fromMod = defineShellDockContribution({
      id: 'mod.acme.panelEntry',
      iconId: 'sparkle',
      label: 'Acme',
      order: 1000,
      command: { kind: 'open-panel', panelId: 'mod.acme.panel' },
      source: modSource,
    })
    assert.deepEqual(Object.keys(builtin).sort(), Object.keys(fromMod).sort())
    assert.deepEqual(fromMod.source, modSource)
  })

  step('① 排序稳定：先 order 升序，同 order 按 id 字典序', () => {
    const index = buildShellContributionIndex(
      [
        defineShellActionContribution({ id: 'mod.zzz.a', iconId: 'gear', tooltip: 'z', order: 5, command: openUrlCommand, source: { modId: 'zzz', modName: 'Z' } }),
        defineShellActionContribution({ id: 'mod.aaa.a', iconId: 'gear', tooltip: 'a', order: 5, command: openUrlCommand, source: { modId: 'aaa', modName: 'A' } }),
        defineShellActionContribution({ id: 'builtin.action.first', iconId: 'gear', tooltip: 'b', order: 1, command: noopCommand }),
      ],
      'action'
    )
    assert.deepEqual(
      index.map((entry) => entry.id),
      ['builtin.action.first', 'mod.aaa.a', 'mod.zzz.a']
    )
  })

  step('① 单 id 单 owner：重复 id 拒载（不静默后者胜）', () => {
    assert.throws(
      () =>
        buildShellContributionIndex(
          [
            defineShellActionContribution({ id: 'x', iconId: 'gear', tooltip: 'a', command: noopCommand }),
            defineShellActionContribution({ id: 'x', iconId: 'gear', tooltip: 'b', command: noopCommand }),
          ],
          'action'
        ),
      /id 重复/
    )
  })

  step('① 混轴拒载：一个注册面只收自己轴的贡献', () => {
    assert.throws(
      () =>
        buildShellContributionIndex(
          [defineShellDockContribution({ id: 'd', iconId: 'gear', label: 'D', command: noopCommand })],
          'action'
        ),
      /不能注册进 action 轴/
    )
  })

  step('① mod 不得带渲染节点位（T3 限 bundled-official）', () => {
    assert.throws(
      () =>
        buildShellContributionIndex(
          [
            defineShellDockContribution({
              id: 'mod.acme.evil',
              iconId: 'gear',
              label: 'E',
              command: { kind: 'open-url', url: 'https://example.com' },
              source: modSource,
              render: () => null,
            }),
          ],
          'dock'
        ),
      /不得直接提供渲染节点/
    )
    assert.throws(
      () =>
        buildShellContributionIndex(
          [
            defineShellSidePanelContribution({
              id: 'mod.acme.panel',
              title: 'P',
              source: modSource,
              icon: 'node',
            }),
          ],
          'sidePanel'
        ),
      /不得直接提供渲染节点/
    )
  })

  step('① mod 不得声明 builtin-callback（命令只能是声明式意图闭集）', () => {
    assert.throws(
      () =>
        buildShellContributionIndex(
          [
            defineShellActionContribution({
              id: 'mod.acme.bad',
              iconId: 'gear',
              tooltip: 'bad',
              command: noopCommand,
              source: modSource,
            }),
          ],
          'action'
        ),
      /不得声明 builtin-callback/
    )
  })
}

// ─── ②：闭集条件求值 ─────────────────────────────────────────────────────────
{
  step('② 未声明条件恒可见；键之间取合取', () => {
    assert.equal(evaluateShellContributionWhen(null, fullContext), true)
    assert.equal(
      evaluateShellContributionWhen({ stageOpen: true, hasProjectStage: true }, fullContext),
      true
    )
    assert.equal(
      evaluateShellContributionWhen(
        { stageOpen: true, hasProjectStage: true },
        { ...fullContext, hasProjectStage: false }
      ),
      false
    )
  })

  step('② space 内部取析取；空 space 数组 fail-closed（恒不可见）', () => {
    assert.equal(
      evaluateShellContributionWhen({ space: ['project', 'browser'] }, fullContext),
      true
    )
    assert.equal(
      evaluateShellContributionWhen({ space: ['browser'] }, fullContext),
      false
    )
    assert.equal(evaluateShellContributionWhen({ space: [] }, fullContext), false)
    assert.equal(
      evaluateShellContributionWhen({ space: ['project'] }, { ...fullContext, space: null }),
      false
    )
  })

  step('② resolveVisible = 索引校验 + 条件过滤（渲染侧唯一入口）', () => {
    const visible = resolveVisibleShellContributions(
      [
        defineShellActionContribution({ id: 'a', iconId: 'gear', tooltip: 'a', order: 2, command: noopCommand, when: { debugFeatures: true } }),
        defineShellActionContribution({ id: 'b', iconId: 'gear', tooltip: 'b', order: 1, command: noopCommand }),
      ],
      'action',
      { ...fullContext, debugFeatures: false }
    )
    assert.deepEqual(visible.map((entry) => entry.id), ['b'])
  })
}

// ─── ③：意图路由表（一处收口 + fail-closed） ────────────────────────────────
{
  const origin = { contributionId: 'mod.acme.x', modId: 'acme' }

  step('③ 四条声明式意图各自命中各自端口', () => {
    const calls = []
    const ports = {
      sendPrompt: (prompt) => calls.push(['sendPrompt', prompt]),
      openPanel: (panelId) => calls.push(['openPanel', panelId]),
      invokeCapability: (request) => calls.push(['invokeCapability', request.capabilityId]),
      openUrl: (url) => calls.push(['openUrl', url]),
    }
    assert.equal(executeShellCommand({ kind: 'send-prompt', prompt: ' hi ' }, ports, origin).status, 'executed')
    assert.equal(executeShellCommand({ kind: 'open-panel', panelId: 'p' }, ports, origin).status, 'executed')
    assert.equal(
      executeShellCommand(
        { kind: 'invoke-capability', capabilityId: 'velaros.fs', operation: 'read', input: null },
        ports,
        origin
      ).status,
      'executed'
    )
    assert.equal(executeShellCommand({ kind: 'open-url', url: 'https://example.com/a' }, ports, origin).status, 'executed')
    assert.deepEqual(calls, [
      ['sendPrompt', 'hi'],
      ['openPanel', 'p'],
      ['invokeCapability', 'velaros.fs'],
      ['openUrl', 'https://example.com/a'],
    ])
  })

  step('③ 端口缺席 → unavailable（不静默吞、不找替代路径）', () => {
    assert.equal(executeShellCommand({ kind: 'send-prompt', prompt: 'hi' }, {}, origin).status, 'unavailable')
    assert.equal(executeShellCommand({ kind: 'open-panel', panelId: 'p' }, {}, origin).status, 'unavailable')
    assert.equal(
      executeShellCommand({ kind: 'open-url', url: 'https://example.com' }, {}, origin).status,
      'unavailable'
    )
  })

  step('③ invoke-capability 无 broker 端口 → denied（默认 deny，绝不旁路）', () => {
    const outcome = executeShellCommand(
      { kind: 'invoke-capability', capabilityId: 'velaros.fs', operation: 'read', input: null },
      { sendPrompt: () => undefined, openPanel: () => undefined, openUrl: () => undefined },
      origin
    )
    assert.equal(outcome.status, 'denied')
    assert.match(outcome.reason, /broker/)
  })

  step('③ open-url 协议白名单：非 http(s) 一律 rejected', () => {
    const ports = { openUrl: () => assert.fail('白名单外的协议不该到达端口') }
    assert.equal(executeShellCommand({ kind: 'open-url', url: 'file:///etc/passwd' }, ports, origin).status, 'rejected')
    assert.equal(executeShellCommand({ kind: 'open-url', url: 'javascript:alert(1)' }, ports, origin).status, 'rejected')
    assert.equal(executeShellCommand({ kind: 'open-url', url: '不是 URL' }, ports, origin).status, 'rejected')
  })

  step('③ T3 code-handler：装载端口缺席 → unavailable；有端口即经同一执行器派发', () => {
    const module = { moduleId: 'acme.actions', source: 'export default () => {}' }
    const absent = executeShellCommand({ kind: 'code-handler', module }, {}, origin)
    assert.equal(absent.status, 'unavailable')
    assert.match(absent.reason, /acme\.actions/)

    const calls = []
    const outcome = executeShellCommand(
      { kind: 'code-handler', module },
      { runCodeHandler: (invocation) => calls.push(invocation.module.moduleId) },
      origin
    )
    assert.equal(outcome.status, 'executed')
    assert.deepEqual(calls, ['acme.actions'])
  })

  step('③ builtin-callback 直接执行（壳自身的回调位）', () => {
    let ran = false
    const outcome = executeShellCommand({ kind: 'builtin-callback', run: () => { ran = true } }, {}, origin)
    assert.equal(outcome.status, 'executed')
    assert.equal(ran, true)
  })

  step('③ 空载荷 rejected：空 prompt / 空 panelId / 空 capabilityId 不当作「执行成功」', () => {
    const ports = { sendPrompt: () => undefined, openPanel: () => undefined, invokeCapability: () => undefined }
    assert.equal(executeShellCommand({ kind: 'send-prompt', prompt: '   ' }, ports, origin).status, 'rejected')
    assert.equal(executeShellCommand({ kind: 'open-panel', panelId: '' }, ports, origin).status, 'rejected')
    assert.equal(
      executeShellCommand(
        { kind: 'invoke-capability', capabilityId: ' ', operation: 'read', input: null },
        ports,
        origin
      ).status,
      'rejected'
    )
    assert.equal(
      executeShellCommand(
        { kind: 'invoke-capability', capabilityId: 'velaros.fs', operation: '  ', input: null },
        ports,
        origin
      ).status,
      'rejected'
    )
  })
}

// ─── ④：绞杀者验收（内置面走同一注册表，专有路径物理删除） ──────────────────
{
  const chromeSource = readSource(
    'src/renderer/src/features/chat/surfaces/ChatWorkspaceStageChrome.tsx'
  )
  const switcherSource = readSource(
    'src/renderer/src/features/chat/surfaces/ChatSpaceSwitcher.tsx'
  )

  step('④ 舞台按钮的手写 topBarControls 常量已物理删除（注释里的历史说明不算）', () => {
    assert.ok(
      !/(?:const|let|var|function)\s+topBarControls\b/u.test(chromeSource),
      'ChatWorkspaceStageChrome 不该再声明 topBarControls 手写常量'
    )
    assert.ok(
      !/from\s+['"]@velaros-ai\/ui\/primitives\/buttons\/IconButton['"]/u.test(chromeSource),
      '舞台 chrome 不该再直接拼 IconButton——按钮由注册表渲染面产出'
    )
    assert.ok(
      chromeSource.includes('buildProjectStageActionContributions'),
      '舞台按钮必须经统一注册出口'
    )
    assert.ok(chromeSource.includes('<ShellActionBar'), 'portal 宿主必须渲染注册表')
  })

  step('④ 辅助页签的运行时数组 buildChatWorkspaceStageAuxiliaryTabs 已物理删除', () => {
    assert.ok(
      !/(?:const|let|var|function)\s+buildChatWorkspaceStageAuxiliaryTabs\b/u.test(chromeSource),
      '辅助页签不该再由专有构建函数直接产出'
    )
    assert.ok(
      chromeSource.includes('defineShellSidePanelContribution'),
      '官方辅助页签必须注册成 ui.sidePanels 贡献'
    )
    assert.ok(
      chromeSource.includes('projectShellSidePanelsToAuxiliaryTabs'),
      '页签必须是注册表的投影（唯一生产者）'
    )
  })

  step('④ Dock 的 items.map 渲染路径已删除，改遍历注册表', () => {
    // 只管 Dock 分支：topbar 变体是另一处表面（不在 W1 三轴迁移清单里），它的 items.map 保留。
    const dockBranch = switcherSource.slice(switcherSource.indexOf("variant === 'dock' ? ("))
    const dockBranchHead = dockBranch.slice(0, dockBranch.indexOf(') : ('))
    assert.ok(
      !dockBranchHead.includes('items.map('),
      'Dock 分支不该再直接遍历计算数组（渲染侧只认注册表）'
    )
    assert.ok(
      switcherSource.includes('buildChatSpaceDockContributions'),
      '空间切换器必须把计算数组注册成 ui.dock 贡献'
    )
    assert.ok(
      switcherSource.includes('dockContributions.map'),
      'Dock 渲染侧只认注册表'
    )
    assert.ok(
      switcherSource.includes('<ShellDockContributionCell'),
      'Dock 单元格必须走注册表渲染面（含逐贡献错误边界）'
    )
  })

  step('④ 内置面与 mod 贡献同表：三处迁移点都合并了 mod 物化结果', () => {
    assert.ok(chromeSource.includes('materializeModShellActionContributions'))
    assert.ok(chromeSource.includes('materializeModShellSidePanelContributions'))
    assert.ok(switcherSource.includes('materializeModShellDockContributions'))
  })

  step('④ 舞台三按钮注册项齐全，且可见性走闭集条件而非内联合取', () => {
    const contributions = buildProjectStageActionContributions({
      t: (key) => key,
      isWorkspaceStageExpanded: false,
      isWorkspaceStageOpen: true,
      isWorkspaceStageFilePanelOpen: false,
      hasWorkspaceStage: true,
      onToggleWorkspaceStageExpanded: () => undefined,
      onToggleWorkspaceStageFilePanel: () => undefined,
      onToggleWorkspaceStageOpen: () => undefined,
    })
    assert.deepEqual(
      contributions.map((entry) => entry.id),
      [
        WorkspaceStageActionContributionIds.stageExpand,
        WorkspaceStageActionContributionIds.fileTree,
        WorkspaceStageActionContributionIds.stageVisibility,
      ]
    )
    assert.ok(contributions.every((entry) => entry.source === null))

    // 舞台关着：展开 / 文件树两条按 when 隐藏，显隐按钮仍在（保持迁移前行为）。
    const closedStage = resolveVisibleShellContributions(contributions, 'action', {
      space: 'system',
      stageVisible: true,
      stageOpen: false,
      hasProjectStage: false,
      debugFeatures: false,
    })
    assert.deepEqual(closedStage.map((entry) => entry.id), [
      WorkspaceStageActionContributionIds.stageVisibility,
    ])
  })

  // 调试面板开关不再是舞台注册项：它与舞台布局无关，收进顶栏右上角的「⋯」溢出菜单（App 持有开关）。
  // 这一格钉的是「别再往舞台注册项里塞回去」——塞回去就会每种舞台各出一个扳手。
  step('④ 调试面板开关已移出舞台注册项，收在顶栏溢出菜单里', () => {
    const builtinSource = readSource(
      'src/renderer/src/features/shell/contributions/builtinShellContributions.ts'
    )
    assert.ok(
      !/debugPane\s*:/u.test(builtinSource),
      '舞台注册项不该再带调试面板一格（它归顶栏溢出菜单）'
    )
    assert.ok(
      !Object.keys(WorkspaceStageActionContributionIds).includes('debugPane'),
      'WorkspaceStageActionContributionIds 不该再有 debugPane'
    )

    const overflowSource = readSource(
      'src/renderer/src/features/chat/surfaces/ChatTopBarOverflowMenu.tsx'
    )
    assert.ok(
      overflowSource.includes('onToggleDebugPane') && overflowSource.includes('debug.panelLabel'),
      '调试面板开关必须在顶栏溢出菜单里有唯一落点'
    )
  })

  step('④ 空间 Dock 项：id 稳定、顺序可复现、单元格渲染仍归壳自身', () => {
    const selected = []
    const items = [{ space: 'system' }, { space: 'project' }, { space: 'browser' }]
    const contributions = buildChatSpaceDockContributions({
      items,
      getSpace: (item) => item.space,
      getLabel: (item) => item.space,
      getTooltip: (item) => item.space,
      isActive: () => false,
      isDisabled: () => false,
      getIconId: (space) => `space-${space}`,
      renderCell: (item) => item.space,
      onSelect: (item) => selected.push(item.space),
    })
    assert.deepEqual(
      contributions.map((entry) => entry.id),
      [
        'builtin.dock.space.system',
        'builtin.dock.space.project',
        'builtin.dock.space.browser',
      ]
    )
    assert.deepEqual(contributions.map((entry) => entry.iconId), [
      'space-system',
      'space-project',
      'space-browser',
    ])
    assert.ok(contributions.every((entry) => entry.render !== null && entry.source === null))
    executeShellCommand(contributions[1].command, {}, { contributionId: contributions[1].id, modId: null })
    assert.deepEqual(selected, ['project'])
  })
}

// ─── ⑤：mod 声明物化 + 激活态感知 ────────────────────────────────────────────
{
  const declaration = {
    dock: [
      {
        id: 'entry',
        order: 1000,
        iconId: 'sparkle',
        label: 'Acme',
        command: { kind: 'open-panel', panelId: 'mod.acme.notes.board' },
      },
    ],
    actions: [
      {
        id: 'run',
        order: 1000,
        tooltip: '跑一下',
        when: { space: ['project'] },
        command: { kind: 'send-prompt', prompt: '帮我跑一下测试' },
      },
    ],
    sidePanels: [
      { id: 'board', order: 1000, title: '看板', renderer: { tier: 't2', html: '<p>hi</p>' } },
    ],
    pages: [
      {
        id: 'library',
        label: '资料库',
        order: 1010,
        showInSidebar: true,
        renderer: { tier: 't2', html: '<p>library</p>' },
      },
    ],
  }
  const activePack = {
    id: 'acme.notes',
    kind: 'user',
    displayName: 'Acme Notes',
    version: '1.0.0',
    enabled: true,
    provides: ['velaros.agent'],
    specifier: '/virtual/acme',
    agentAxis: true,
    trust: 'bundled-official',
    status: 'active',
    activeAxes: ['tools'],
    absentAxes: [],
    unroutedAxes: [],
    contributionCount: 1,
    reasons: [],
    settings: null,
    shellContributions: declaration,
  }
  const overview = {
    registryAvailable: true,
    degradedReason: null,
    packs: [
      activePack,
      { ...activePack, id: 'acme.partial', status: 'partial' },
      { ...activePack, id: 'acme.off', status: 'inactive', shellContributions: null },
      // 主进程若漏置 null（回归），渲染侧仍必须挡住。
      { ...activePack, id: 'acme.leak', status: 'inactive' },
      { ...activePack, id: 'acme.bad', status: 'rejected', shellContributions: null },
    ],
    bundled: [],
    generation: 3,
  }

  step('⑤ 只有 active / partial 的 mod 物化出贡献（装了才出现）', () => {
    assert.deepEqual(
      collectModShellContributionBindings(overview).map((binding) => binding.modId).sort(),
      ['acme.notes', 'acme.partial']
    )
  })

  step('⑤ 停用态即便带着声明也不物化（两侧同判，任一侧回归都挡得住）', () => {
    assert.ok(!collectModShellContributionBindings(overview).some((binding) => binding.modId === 'acme.leak'))
  })

  step('⑤ 外部页面由 Host 派生全局 id/path，且随 active/partial 启用出现、停用消失', () => {
    const pages = materializeModShellPageContributions(overview)
    assert.deepEqual(
      pages.map((entry) => [entry.id, entry.path]),
      [
        ['mod-page:acme.notes:library', '/mods/acme.notes/library'],
        ['mod-page:acme.partial:library', '/mods/acme.partial/library'],
      ]
    )
    assert.equal(pages[0].source.modId, 'acme.notes')
    assert.deepEqual(
      materializeModShellPageContributions({ ...overview, packs: [{ ...activePack, status: 'inactive' }] }),
      []
    )
  })

  step('⑤ 三轴各自物化：id 落进 mod 命名空间、来源标注跟随 displayName', () => {
    const dock = materializeModShellDockContributions(overview)
    assert.deepEqual(dock.map((entry) => entry.id), ['mod.acme.notes.entry', 'mod.acme.partial.entry'])
    assert.deepEqual(dock[0].source, {
      modId: 'acme.notes',
      modName: 'Acme Notes',
      trust: 'bundled-official',
    })
    assert.equal(dock[0].render, null)
    assert.deepEqual(dock[0].command, { kind: 'open-panel', panelId: 'mod.acme.notes.board' })

    const anonymous = materializeModShellDockContributions({
      ...overview,
      packs: [{ ...activePack, displayName: '' }],
    })
    assert.equal(anonymous[0].source.modName, 'acme.notes')
  })

  step('⑤ 面板只带渲染档描述符，永不带渲染节点（渲染档由渲染侧分派）', () => {
    const panels = materializeModShellSidePanelContributions(overview)
    assert.equal(panels[0].render, null)
    assert.deepEqual(panels[0].renderer, { tier: 't2', html: '<p>hi</p>' })
    // 图标缺省不阻塞：回落通用扩展词条（形态宽容）。
    assert.equal(materializeModShellActionContributions(overview)[0].iconId, 'extension')
  })

  step('⑤ when 归一：不认识的 space 字面量丢弃且 fail-closed，不放大可见性', () => {
    const actions = materializeModShellActionContributions({
      ...overview,
      packs: [
        {
          ...activePack,
          shellContributions: {
            ...declaration,
            actions: [{ ...declaration.actions[0], when: { space: ['made-up'] } }],
          },
        },
      ],
    })
    assert.deepEqual(actions[0].when.space, [])
    assert.equal(evaluateShellContributionWhen(actions[0].when, fullContext), false)
  })

  step('⑤ 物化结果能直接进注册表（与 builtin 同表不冲突）', () => {
    const merged = resolveVisibleShellContributions(
      [
        defineShellActionContribution({ id: 'builtin.action.x', iconId: 'gear', tooltip: 'x', order: 10, command: noopCommand }),
        ...materializeModShellActionContributions({ ...overview, packs: [activePack] }),
      ],
      'action',
      fullContext
    )
    assert.deepEqual(merged.map((entry) => entry.id), ['builtin.action.x', 'mod.acme.notes.run'])
  })

  step('⑤ 零 mod / 总览未回来时物化为空，不炸', () => {
    assert.deepEqual(collectModShellContributionBindings(null), [])
    assert.deepEqual(materializeModShellDockContributions({ ...overview, packs: [] }), [])
  })
}

// ─── ⑥：宽容解析（形态宽容 × 语义零宽容） ────────────────────────────────────
{
  step('⑥ 形态宽容：ui 缺席 / 非对象 / 轴非数组 → 无声明，不拒载', () => {
    assert.equal(parseUi(undefined).declaration, null)
    assert.equal(parseUi(null).declaration, null)
    assert.equal(parseUi('nope').declaration, null)
    const badAxis = parseUi({ dock: 'nope' })
    assert.equal(badAxis.declaration, null)
    assert.ok(badAxis.diagnostics.some((line) => line.includes('ui.dock')))
  })

  step('⑥ 逐条隔离：一个坏项只丢它自己，同轴好项照常物化', () => {
    const result = parseUi({
      actions: [
        { id: 'ok', tooltip: 'OK', command: { kind: 'open-url', url: 'https://example.com' } },
        { id: 'noTooltip', command: { kind: 'open-url', url: 'https://example.com' } },
        { tooltip: '缺 id', command: { kind: 'open-url', url: 'https://example.com' } },
      ],
    })
    assert.deepEqual(result.declaration.actions.map((item) => item.id), ['ok'])
    assert.ok(result.diagnostics.some((line) => line.includes('tooltip')))
    assert.ok(result.diagnostics.some((line) => line.includes('id')))
  })

  step('⑥ 语义零宽容：命令 kind 不在 10.4 闭集内一律丢弃 + 可读诊断', () => {
    const result = parseUi({
      dock: [
        { id: 'evil', label: 'E', command: { kind: 'eval', code: 'rm -rf /' } },
        { id: 'noCommand', label: 'N' },
      ],
    })
    assert.equal(result.declaration, null)
    assert.ok(result.diagnostics.some((line) => line.includes('eval')))
  })

  step('⑥ 解析器永远不产出 builtin-callback / 渲染节点（越权在源头就不存在）', () => {
    // 只看**声明**，不看诊断——诊断正文里当然会引用坏 kind 的字面量。
    const serialized = JSON.stringify(
      parseUi({
        dock: [
          {
            id: 'a',
            label: 'A',
            render: '<script>alert(1)</script>',
            command: { kind: 'builtin-callback', run: 'anything' },
          },
          { id: 'b', label: 'B', command: { kind: 'open-url', url: 'https://example.com' } },
        ],
      }).declaration
    )
    assert.ok(!serialized.includes('builtin-callback'))
    assert.ok(!serialized.includes('script'))
  })

  step('⑥ 面板渲染档：档位缺席 / 不在闭集 / 载荷缺失一律丢弃（没有正确的猜法）', () => {
    const missing = parseUi({ sidePanels: [{ id: 'p', title: 'P' }] })
    assert.equal(missing.declaration, null)
    const unknownTier = parseUi({
      sidePanels: [{ id: 'p', title: 'P', renderer: { tier: 't9' } }],
    })
    assert.ok(unknownTier.diagnostics.some((line) => line.includes('t9')))
    const emptyHtml = parseUi({
      sidePanels: [{ id: 'p', title: 'P', renderer: { tier: 't2' } }],
    })
    assert.equal(emptyHtml.declaration, null)
  })

  step('⑥ 重复 id 先到先得 + 诊断（后者胜不可复现）', () => {
    const result = parseUi({
      actions: [
        { id: 'a', tooltip: '一', command: { kind: 'open-url', url: 'https://example.com/1' } },
        { id: 'a', tooltip: '二', command: { kind: 'open-url', url: 'https://example.com/2' } },
      ],
    })
    assert.equal(result.declaration.actions.length, 1)
    assert.equal(result.declaration.actions[0].tooltip, '一')
    assert.ok(result.diagnostics.some((line) => line.includes('重复')))
  })

  step('⑥ 页面只收局部 slug：任意 path / 全局 PageId / 非法路径段全部拒载', () => {
    const result = parseUi({
      pages: [
        { id: 'library', label: '资料库', renderer: { tier: 't2', html: '<p>ok</p>' } },
        { id: 'library', label: '重复资料库', renderer: { tier: 't2', html: '<p>duplicate</p>' } },
        { id: 'settings', pageId: 'settings', label: '假设置', renderer: { tier: 't2', html: '<p>x</p>' } },
        { id: 'escape', path: '/settings', label: '越界', renderer: { tier: 't2', html: '<p>x</p>' } },
        { id: '../evil', label: '坏段', renderer: { tier: 't2', html: '<p>x</p>' } },
      ],
    })
    assert.deepEqual(result.declaration.pages.map((page) => page.id), ['library'])
    assert.ok(result.diagnostics.some((line) => line.includes('Host 派生')))
    assert.ok(result.diagnostics.some((line) => line.includes('小写 slug')))
    assert.ok(result.diagnostics.some((line) => line.includes('重复')))
  })

  step('⑥ order 缺省补 1000（默认排在 builtin 之后）；when 坏形状只丢条件不丢贡献', () => {
    const result = parseUi({
      actions: [
        { id: 'a', tooltip: 'A', when: 'nope', command: { kind: 'open-url', url: 'https://example.com' } },
      ],
    })
    assert.equal(result.declaration.actions[0].order, 1000)
    assert.equal(result.declaration.actions[0].when, undefined)
    assert.ok(result.diagnostics.some((line) => line.includes('when')))
  })
}

console.log(`OK: shellContributionWiring 探针全绿，共 ${assertions} 个断言点。`)
