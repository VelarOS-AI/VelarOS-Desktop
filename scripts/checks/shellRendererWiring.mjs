#!/usr/bin/env bun
// 用途：构造级探针——校验壳 UI **渲染档**的五条契约（T1 词表解析 / 未知子件降级 / 绑定求值 /
// textButton 意图路由 / T2 载荷越界拒载 / 工具卡通道回落）；零 Electron、零 React、零真实文件
// 系统（IO 一律注入假端口，唯一的磁盘读取是把渲染器当文本读，用于映射表等价核对），
// bun 直驱源码纯模块。
//
// 与 check:shell-contributions 的分工：那份管**轴**（贡献注册表 / 条件求值 / 意图路由 / 内置件
// 狗粮等价），本份管**档**（怎么画）。两者正交，合成一份会让任何一次渲染改动都要重跑轴的全部断言。
//
// 覆盖点（对齐 docs/mod-architecture-blueprint.md §十 10.1 / 10.2 / 10.7）：
//  ① T1 词表：八个子件逐一解析成对应 kind；卡容器三轴封闭枚举；坏枚举回落默认值；
//  ② 降级：未知子件 / 坏形态 / 超深嵌套 → 占位子件（卡不碎），并留诊断；
//  ③ 绑定：点分路径取值、根位闭集、标量化、fallback；面板档（无上下文）恒回落；
//  ④ textButton：命令过 10.4 意图闭集，经同一个执行器路由；`builtin-callback` 物理不可声明；
//  ⑤ T2 载荷：inline / entry 两形态；越界路径 / 绝对路径 / 扩展名 / 体积上限 / 读失败一律拒载；
//  ⑥ 工具卡通道：单工具单 owner、停用即消失、t3 不放行；未注册 / 模板缺席回落 ToolCallBlock；
//  ⑦ 映射表等价：T1 词表 ↔ 渲染器 case ↔ CardKit 真组件，一一对应且不多不少。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { ModT1NodeKinds } from '../../packages/ipc/src/desktopModShellContracts.ts'
import {
  MaxModShellAssetBytes,
  resolveModPackAssetPath,
  resolveModShellContributionAssets,
} from '../../apps/desktop/src/main/kernel/ModShellAssets.ts'
import { parseModShellContributions } from '../../apps/desktop/src/main/kernel/ModShellContributions.ts'
import {
  materializeModToolCardContributions,
  toShellCommand,
} from '../../apps/desktop/src/renderer/src/features/shell/contributions/modShellContributionModel.ts'
import {
  resolveModT1CardTone,
  resolveModT1Text,
} from '../../apps/desktop/src/renderer/src/features/shell/contributions/modT1CardBinding.ts'
import { executeShellCommand } from '../../apps/desktop/src/renderer/src/features/shell/contributions/shellContributionIntents.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

async function asyncStep(name, fn) {
  await fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(`../../${relativePath}`, import.meta.url)), 'utf8')
}

/** 面板声明的最小骨架：只关心 renderer，其余字段固定。 */
function parsePanelRenderer(renderer) {
  const result = parseModShellContributions({
    sidePanels: [{ id: 'p', title: 'P', renderer }],
  })
  return {
    renderer: result.declaration?.sidePanels[0]?.renderer ?? null,
    diagnostics: result.diagnostics,
  }
}

function parseCard(card) {
  return parsePanelRenderer({ tier: 't1', card })
}

const packRoot = '/virtual/mods/acme'

console.log('shellRendererWiring: 壳 UI 渲染档（T1 词表 / T2 沙箱 / 工具卡通道）构造级探针')

// ─── ①：T1 词表解析 ──────────────────────────────────────────────────────────
{
  step('① 卡容器三轴：tone / layout / density 走封闭枚举，坏值回落默认 + 诊断', () => {
    const good = parseCard({ title: 'T', tone: 'warning', layout: 'stack', density: 'compact' })
    assert.equal(good.renderer.tier, 't1')
    assert.equal(good.renderer.card.tone, 'warning')
    assert.equal(good.renderer.card.layout, 'stack')
    assert.equal(good.renderer.card.density, 'compact')

    const bad = parseCard({ title: 'T', tone: 'rainbow', layout: 'masonry' })
    assert.equal(bad.renderer.card.tone, undefined)
    assert.equal(bad.renderer.card.layout, undefined)
    assert.ok(bad.diagnostics.some((line) => line.includes('rainbow')))
    assert.ok(bad.diagnostics.some((line) => line.includes('masonry')))
  })

  step('① 缺 title 丢整卡（标题是卡的身份，没有正确的猜法）', () => {
    const missing = parseCard({ body: [{ kind: 'text', text: 'x' }] })
    assert.equal(missing.renderer, null)
    assert.ok(missing.diagnostics.some((line) => line.includes('title')))
  })

  step('① 八个子件逐一解析成对应 kind（词表闭集全覆盖）', () => {
    const declared = [
      { kind: 'text', text: '正文' },
      { kind: 'code', text: 'bun run check' },
      { kind: 'statusPill', text: '完成', tone: 'success', size: 'mini' },
      { kind: 'meta', text: '3 个文件', iconId: 'note' },
      { kind: 'resultBlock', text: '结论', tone: 'info' },
      {
        kind: 'disclosure',
        summary: '详情',
        defaultOpen: true,
        children: [{ kind: 'text', text: '里面' }],
      },
      { kind: 'footer', align: 'between', children: [{ kind: 'meta', text: '尾' }] },
      {
        kind: 'textButton',
        text: '去看看',
        tone: 'approve',
        command: { kind: 'open-panel', panelId: 'mod.acme.board' },
      },
    ]
    const parsed = parseCard({ title: 'T', body: declared })
    assert.deepEqual(
      parsed.renderer.card.body.map((node) => node.kind),
      declared.map((node) => node.kind)
    )
    // 词表闭集与实际解析出的种类一一对应：词表加词条而解析器没跟上，这里当场红。
    assert.deepEqual(
      [...ModT1NodeKinds].sort(),
      [...new Set(parsed.renderer.card.body.map((node) => node.kind))].sort()
    )
    assert.deepEqual(parsed.renderer.card.body[2], {
      kind: 'statusPill',
      text: '完成',
      tone: 'success',
      size: 'mini',
    })
    assert.equal(parsed.renderer.card.body[5].defaultOpen, true)
    assert.equal(parsed.renderer.card.body[5].children[0].kind, 'text')
    assert.equal(parsed.renderer.card.body[6].align, 'between')
  })

  step('① 形态宽容：`type` 与 `kind` 都收；数字 / 布尔文本自动字符串化', () => {
    const parsed = parseCard({
      title: 'T',
      body: [{ type: 'text', text: 42 }, { type: 'meta', text: true }],
    })
    assert.deepEqual(
      parsed.renderer.card.body.map((node) => [node.kind, node.text]),
      [
        ['text', '42'],
        ['meta', 'true'],
      ]
    )
  })

  step('① actions 槽与 body 分开解析（动作区不是正文）', () => {
    const parsed = parseCard({
      title: 'T',
      body: [{ kind: 'text', text: 'b' }],
      actions: [
        { kind: 'textButton', text: 'go', command: { kind: 'open-url', url: 'https://a.example' } },
      ],
    })
    assert.deepEqual(parsed.renderer.card.body.map((node) => node.kind), ['text'])
    assert.deepEqual(parsed.renderer.card.actions.map((node) => node.kind), ['textButton'])
  })
}

// ─── ②：未知子件降级（卡不碎） ───────────────────────────────────────────────
{
  step('② 未知子件类型 → 占位子件，同卡其余子件照常（不整卡拒载）', () => {
    const parsed = parseCard({
      title: 'T',
      body: [
        { kind: 'text', text: '前' },
        { kind: 'timeline', events: [] },
        { kind: 'text', text: '后' },
      ],
    })
    assert.deepEqual(
      parsed.renderer.card.body.map((node) => node.kind),
      ['text', 'unsupported', 'text']
    )
    assert.equal(parsed.renderer.card.body[1].declaredKind, 'timeline')
    assert.ok(parsed.diagnostics.some((line) => line.includes('timeline')))
  })

  step('② 坏形态子件（非对象 / 缺 kind）同样降级为占位，不抛', () => {
    const parsed = parseCard({ title: 'T', body: ['nope', 42, {}, null] })
    assert.deepEqual(
      parsed.renderer.card.body.map((node) => node.kind),
      ['unsupported', 'unsupported', 'unsupported', 'unsupported']
    )
  })

  step('② textButton 缺合法意图 → 降级为占位（死按钮比占位更糟）', () => {
    const parsed = parseCard({
      title: 'T',
      body: [
        { kind: 'textButton', text: '点我', command: { kind: 'eval', code: 'rm -rf /' } },
        { kind: 'textButton', text: '也点我' },
      ],
    })
    assert.deepEqual(
      parsed.renderer.card.body.map((node) => node.kind),
      ['unsupported', 'unsupported']
    )
    assert.ok(parsed.diagnostics.some((line) => line.includes('eval')))
  })

  step('② 超深嵌套降级为占位（渲染递归有可预期的成本上限）', () => {
    const deep = (depth) =>
      depth === 0
        ? { kind: 'text', text: '底' }
        : { kind: 'disclosure', summary: `L${depth}`, children: [deep(depth - 1)] }
    const parsed = parseCard({ title: 'T', body: [deep(8)] })
    let node = parsed.renderer.card.body[0]
    let levels = 0
    while (node.kind === 'disclosure') {
      node = node.children[0]
      levels += 1
    }
    assert.equal(node.kind, 'unsupported')
    assert.ok(levels <= 4, `嵌套应在 4 层内收口，实际 ${levels}`)
    assert.ok(parsed.diagnostics.some((line) => line.includes('嵌套')))
  })

  step('② 坏文本位不丢子件：绑定路径非法 → 空文本 + 诊断', () => {
    const parsed = parseCard({
      title: 'T',
      body: [{ kind: 'text', text: { bind: 'result["evil"]' } }],
    })
    assert.deepEqual(parsed.renderer.card.body[0], { kind: 'text', text: '' })
    assert.ok(parsed.diagnostics.some((line) => line.includes('绑定路径')))
  })
}

// ─── ③：绑定求值（模板 × 数据） ──────────────────────────────────────────────
{
  const context = {
    toolName: 'acme_search',
    status: 'success',
    result: { count: 3, items: [{ name: '第一条' }], nested: { deep: { value: 'v' } } },
    args: { query: '关键词' },
    error: '',
    progress: '',
  }

  step('③ 点分路径取值：对象 / 数组下标 / 多级嵌套', () => {
    assert.equal(resolveModT1Text({ bind: 'result.count' }, context), '3')
    assert.equal(resolveModT1Text({ bind: 'result.items.0.name' }, context), '第一条')
    assert.equal(resolveModT1Text({ bind: 'result.nested.deep.value' }, context), 'v')
    assert.equal(resolveModT1Text({ bind: 'args.query' }, context), '关键词')
    assert.equal(resolveModT1Text({ bind: 'toolName' }, context), 'acme_search')
    assert.equal(resolveModT1Text({ bind: 'status' }, context), 'success')
  })

  step('③ 取不到 / 非标量 / 根位不在闭集 → fallback（不 JSON 糊整个结果）', () => {
    assert.equal(resolveModT1Text({ bind: 'result.missing', fallback: '—' }, context), '—')
    assert.equal(resolveModT1Text({ bind: 'result.items', fallback: '—' }, context), '—')
    assert.equal(resolveModT1Text({ bind: 'result.nested', fallback: '—' }, context), '—')
    assert.equal(resolveModT1Text({ bind: 'window.localStorage', fallback: '—' }, context), '—')
    assert.equal(resolveModT1Text({ bind: 'result.items.9.name' }, context), '')
  })

  step('③ 字面量原样返回；面板档（无上下文）任何绑定一律回落', () => {
    assert.equal(resolveModT1Text('静态标题', context), '静态标题')
    assert.equal(resolveModT1Text('静态标题', null), '静态标题')
    assert.equal(resolveModT1Text({ bind: 'result.count', fallback: '—' }, null), '—')
    assert.equal(resolveModT1Text({ bind: 'toolName' }, null), '')
  })

  step('③ tone 缺省按运行态推；显式声明恒优先；面板档 neutral', () => {
    assert.equal(resolveModT1CardTone({ tone: 'warning' }, context), 'warning')
    assert.equal(resolveModT1CardTone({}, context), 'success')
    assert.equal(resolveModT1CardTone({}, { ...context, status: 'running' }), 'info')
    assert.equal(resolveModT1CardTone({}, { ...context, status: 'error' }), 'error')
    assert.equal(resolveModT1CardTone({}, null), 'neutral')
  })
}

// ─── ④：textButton 的意图路由（与三轴同一个执行器） ──────────────────────────
{
  const origin = { contributionId: 'mod.acme.toolCard.acme_search', modId: 'acme' }

  step('④ 卡内按钮的四条意图各自命中各自端口（复用同一个执行器，不另开一条路）', () => {
    const parsed = parseCard({
      title: 'T',
      actions: [
        { kind: 'textButton', text: 'p', command: { kind: 'send-prompt', prompt: ' 跑一下 ' } },
        { kind: 'textButton', text: 'o', command: { kind: 'open-panel', panelId: 'board' } },
        {
          kind: 'textButton',
          text: 'c',
          command: { kind: 'invoke-capability', capabilityId: 'velaros.fs' },
        },
        { kind: 'textButton', text: 'u', command: { kind: 'open-url', url: 'https://a.example' } },
      ],
    })
    const calls = []
    const ports = {
      sendPrompt: (prompt) => calls.push(['sendPrompt', prompt]),
      openPanel: (panelId) => calls.push(['openPanel', panelId]),
      invokeCapability: (request) => calls.push(['invokeCapability', request.capabilityId]),
      openUrl: (url) => calls.push(['openUrl', url]),
    }
    for (const node of parsed.renderer.card.actions) {
      assert.equal(
        executeShellCommand(toShellCommand(node.command), ports, origin).status,
        'executed'
      )
    }
    assert.deepEqual(calls, [
      ['sendPrompt', '跑一下'],
      ['openPanel', 'board'],
      ['invokeCapability', 'velaros.fs'],
      ['openUrl', 'https://a.example/'],
    ])
  })

  step('④ 卡内按钮同样受意图闭集约束：非 http(s) 外链 rejected、无 broker 则 denied', () => {
    const parsed = parseCard({
      title: 'T',
      actions: [
        { kind: 'textButton', text: 'f', command: { kind: 'open-url', url: 'file:///etc/passwd' } },
        {
          kind: 'textButton',
          text: 'c',
          command: { kind: 'invoke-capability', capabilityId: 'velaros.fs' },
        },
      ],
    })
    const ports = { openUrl: () => assert.fail('白名单外的协议不该到达端口') }
    assert.equal(
      executeShellCommand(toShellCommand(parsed.renderer.card.actions[0].command), ports, origin)
        .status,
      'rejected'
    )
    assert.equal(
      executeShellCommand(toShellCommand(parsed.renderer.card.actions[1].command), ports, origin)
        .status,
      'denied'
    )
  })

  step('④ 解析结果里物理不存在 builtin-callback / 渲染节点（越权在源头就不存在）', () => {
    const serialized = JSON.stringify(
      parseCard({
        title: 'T',
        render: '<script>alert(1)</script>',
        body: [
          { kind: 'textButton', text: 'x', command: { kind: 'builtin-callback', run: 'anything' } },
          { kind: 'text', text: '正常' },
        ],
      }).renderer
    )
    assert.ok(!serialized.includes('builtin-callback'))
    assert.ok(!serialized.includes('script'))
  })
}

// ─── ⑤：T2 载荷与越界防护 ────────────────────────────────────────────────────
{
  step('⑤ 解析期两形态：内联 html / pack 内 entry；两者都给时用内联 + 诊断', () => {
    assert.deepEqual(parsePanelRenderer({ tier: 't2', html: '<p>hi</p>' }).renderer, {
      tier: 't2',
      source: { kind: 'inline', html: '<p>hi</p>' },
    })
    assert.deepEqual(parsePanelRenderer({ tier: 't2', entry: 'panels/board.html' }).renderer, {
      tier: 't2',
      source: { kind: 'entry', path: 'panels/board.html' },
    })
    const both = parsePanelRenderer({ tier: 't2', html: '<p>a</p>', entry: 'b.html' })
    assert.equal(both.renderer.source.kind, 'inline')
    assert.ok(both.diagnostics.some((line) => line.includes('entry')))
  })

  step('⑤ 路径解析：pack 目录内放行；越界 / 绝对路径 / 非白名单扩展名一律拒', () => {
    const ok = resolveModPackAssetPath(packRoot, 'panels/board.html')
    assert.equal(ok.ok, true)
    assert.equal(ok.path, `${packRoot}/panels/board.html`)
    assert.equal(resolveModPackAssetPath(packRoot, './board.htm').ok, true)

    for (const evil of [
      '../../../etc/passwd.html',
      '../sibling/board.html',
      '/etc/passwd.html',
      'C:\\Windows\\system.html',
      'panels/board.js',
      'panels/board',
      '',
      '   ',
    ]) {
      const outcome = resolveModPackAssetPath(packRoot, evil)
      assert.equal(outcome.ok, false, `应拒载：${evil}`)
      assert.ok(outcome.reason.length > 0)
    }
  })

  step('⑤ 目录内的 `..` 回折不算越界（规范化后仍在 pack 内）', () => {
    const outcome = resolveModPackAssetPath(packRoot, 'panels/../board.html')
    assert.equal(outcome.ok, true)
    assert.equal(outcome.path, `${packRoot}/board.html`)
  })

  await asyncStep('⑤ 资产解析：entry 读成 html；越界的贡献整条丢弃 + 诊断', async () => {
    const reads = []
    const resolved = await resolveModShellContributionAssets(
      parseModShellContributions({
        sidePanels: [
          { id: 'ok', title: 'OK', renderer: { tier: 't2', entry: 'panels/board.html' } },
          { id: 'evil', title: 'E', renderer: { tier: 't2', entry: '../../secrets.html' } },
          { id: 'inline', title: 'I', renderer: { tier: 't2', html: '<p>inline</p>' } },
        ],
      }).declaration,
      {
        packDirectory: packRoot,
        readAsset: async (path) => {
          reads.push(path)
          return '<p>from disk</p>'
        },
      }
    )
    assert.deepEqual(reads, [`${packRoot}/panels/board.html`])
    assert.deepEqual(
      resolved.declaration.sidePanels.map((panel) => [panel.id, panel.renderer]),
      [
        ['ok', { tier: 't2', html: '<p>from disk</p>' }],
        ['inline', { tier: 't2', html: '<p>inline</p>' }],
      ]
    )
    assert.ok(resolved.diagnostics.some((line) => line.includes('越出了 pack 目录')))
  })

  await asyncStep('⑤ 体积上限 / 空文件 / 读失败一律丢弃该贡献（不出空面板）', async () => {
    const build = (entry) => ({
      sidePanels: [{ id: 'p', title: 'P', renderer: { tier: 't2', entry } }],
    })
    const oversize = await resolveModShellContributionAssets(
      parseModShellContributions(build('big.html')).declaration,
      { packDirectory: packRoot, readAsset: async () => 'x'.repeat(MaxModShellAssetBytes + 1) }
    )
    assert.equal(oversize.declaration, null)
    assert.ok(oversize.diagnostics.some((line) => line.includes('字节上限')))

    const empty = await resolveModShellContributionAssets(
      parseModShellContributions(build('empty.html')).declaration,
      { packDirectory: packRoot, readAsset: async () => '   \n' }
    )
    assert.equal(empty.declaration, null)

    const unreadable = await resolveModShellContributionAssets(
      parseModShellContributions(build('gone.html')).declaration,
      {
        packDirectory: packRoot,
        readAsset: async () => {
          throw new Error('ENOENT')
        },
      }
    )
    assert.equal(unreadable.declaration, null)
    assert.ok(unreadable.diagnostics.some((line) => line.includes('ENOENT')))
  })

  await asyncStep('⑤ 非 T2 档不读盘（T1 / T3 原样透传）', async () => {
    const resolved = await resolveModShellContributionAssets(
      parseModShellContributions({
        sidePanels: [
          { id: 'a', title: 'A', renderer: { tier: 't1', card: { title: '卡' } } },
          { id: 'b', title: 'B', renderer: { tier: 't3', moduleId: 'acme/panel' } },
        ],
      }).declaration,
      {
        packDirectory: packRoot,
        readAsset: async () => assert.fail('非 T2 档不该触发读盘'),
      }
    )
    assert.deepEqual(
      resolved.declaration.sidePanels.map((panel) => panel.renderer.tier),
      ['t1', 't3']
    )
  })
}

// ─── ⑥：工具卡通道（10.7 缝合的渲染那一半） ─────────────────────────────────
{
  const toolCardDeclaration = (toolName, renderer) => ({
    dock: [],
    actions: [],
    sidePanels: [],
    toolCards: [{ toolName, renderer }],
  })
  const pack = (id, declaration, status = 'active') => ({
    id,
    kind: 'user',
    displayName: id,
    version: '1.0.0',
    enabled: true,
    provides: ['velaros.agent'],
    specifier: `/virtual/${id}`,
    agentAxis: true,
    status,
    activeAxes: ['tools'],
    absentAxes: [],
    unroutedAxes: [],
    contributionCount: 1,
    reasons: [],
    settings: null,
    shellContributions: declaration,
  })
  const overview = (packs) => ({
    registryAvailable: true,
    degradedReason: null,
    packs,
    bundled: [],
    generation: 1,
  })
  const card = { tier: 't1', card: { title: '卡', body: [], actions: [] } }

  step('⑥ 工具卡解析：toolName 是身份；t3 不放行（信任级门随 W3）', () => {
    const parsed = parseModShellContributions({
      toolCards: [
        { toolName: 'acme_search', renderer: card },
        { toolName: 'acme_remote', renderer: { tier: 't3', moduleId: 'acme/card' } },
        { renderer: card },
      ],
    })
    assert.deepEqual(
      parsed.declaration.toolCards.map((item) => item.toolName),
      ['acme_search']
    )
    assert.ok(parsed.diagnostics.some((line) => line.includes('t3')))
    assert.ok(parsed.diagnostics.some((line) => line.includes('toolName')))
  })

  step('⑥ 同一 mod 内重复 toolName：先到先得 + 诊断（后者胜不可复现）', () => {
    const parsed = parseModShellContributions({
      toolCards: [
        { toolName: 'acme_search', renderer: { tier: 't2', html: '<p>1</p>' } },
        { toolName: 'acme_search', renderer: { tier: 't2', html: '<p>2</p>' } },
      ],
    })
    assert.equal(parsed.declaration.toolCards.length, 1)
    assert.equal(parsed.declaration.toolCards[0].renderer.source.html, '<p>1</p>')
    assert.ok(parsed.diagnostics.some((line) => line.includes('重复')))
  })

  step('⑥ 单工具单 owner：两个 mod 抢同一工具名 → 先到先得，后者丢弃', () => {
    const cards = materializeModToolCardContributions(
      overview([
        pack('acme.a', toolCardDeclaration('shared_tool', { tier: 't2', html: '<p>a</p>' })),
        pack('acme.b', toolCardDeclaration('shared_tool', { tier: 't2', html: '<p>b</p>' })),
      ])
    )
    assert.equal(cards.length, 1)
    assert.equal(cards[0].source.modId, 'acme.a')
  })

  step('⑥ 装了才出现：只有 active / partial 的 mod 出工具卡，停用即消失', () => {
    const declaration = toolCardDeclaration('acme_search', { tier: 't2', html: '<p>x</p>' })
    assert.equal(
      materializeModToolCardContributions(overview([pack('acme.a', declaration, 'partial')]))
        .length,
      1
    )
    // 主进程若漏置 null（回归），渲染侧仍必须挡住。
    assert.deepEqual(
      materializeModToolCardContributions(overview([pack('acme.a', declaration, 'inactive')])),
      []
    )
    assert.deepEqual(materializeModToolCardContributions(null), [])
  })

  step('⑥ 来源标注跟随 displayName；渲染档归一成注册表形状', () => {
    const cards = materializeModToolCardContributions(
      overview([pack('acme.a', toolCardDeclaration('acme_search', { tier: 't2', html: '<p>x</p>' }))])
    )
    assert.deepEqual(cards[0].source, { modId: 'acme.a', modName: 'acme.a' })
    assert.deepEqual(cards[0].renderer, { tier: 't2', html: '<p>x</p>' })
  })

  step('⑥ 未注册 / 模板缺席回落 ToolCallBlock 原语义（空注册表 = 视同没注册过）', () => {
    const channelSource = readSource(
      'apps/desktop/src/renderer/src/features/shell/contributions/modToolCardChannel.tsx'
    )
    assert.ok(
      channelSource.includes('new ToolRendererRegistry()'),
      '回落必须走一个空注册表驱动的 ToolCallBlock，而不是自己抄一份默认卡'
    )
    assert.ok(
      channelSource.includes('registry={EmptyToolRendererRegistry}'),
      'ToolCallBlock 回落必须显式传空注册表（否则会命中自己，无限递归）'
    )
    assert.ok(
      /if \(!template\) return \(\s*<ToolCallBlock/u.test(channelSource),
      '模板缺席（mod 停用）必须当场回落，而不是渲染空白'
    )
    assert.ok(
      !/ToolRenderRegistry\.clear\(/u.test(channelSource),
      '禁止清表：清表会把内置工具的注册一起抹掉'
    )
    assert.ok(
      channelSource.includes('ToolRenderRegistry.has('),
      '登记前必须判壳内置工具是否已占用该工具名（10.5 禁 monkey-patch 内置件）'
    )
  })
}

// ─── ⑦：词表 ↔ 渲染器 ↔ CardKit 的映射表等价 ────────────────────────────────
{
  const rendererSource = readSource(
    'apps/desktop/src/renderer/src/features/shell/contributions/T1CardRenderer.tsx'
  )

  step('⑦ 每个词条都有渲染分支，且未知词条有降级分支（不多不少）', () => {
    for (const kind of ModT1NodeKinds) {
      assert.ok(
        rendererSource.includes(`case '${kind}':`),
        `T1 词条「${kind}」在渲染器里没有分支——词表与渲染器必须一一对应`
      )
    }
    assert.ok(rendererSource.includes("case 'unsupported':"), '未知词条必须有降级分支')

    const declaredCases = [...rendererSource.matchAll(/case '([a-zA-Z]+)':/gu)].map(
      (match) => match[1]
    )
    assert.deepEqual(
      declaredCases.sort(),
      [...ModT1NodeKinds, 'unsupported'].sort(),
      '渲染器的分支集合必须恰好等于词表 + 降级位（多出来的分支 = 发明了词表外的语汇）'
    )
  })

  step('⑦ 词条映射到 CardKit 真组件，且不引入词表外的视觉零件', () => {
    const mapping = [
      ['text', 'ActionCardText'],
      ['code', 'ActionCardCode'],
      ['statusPill', 'CardStatusPill'],
      ['meta', 'CardMeta'],
      ['resultBlock', 'CardResultBlock'],
      ['disclosure', 'CardDisclosure'],
      ['footer', 'CardFooter'],
      ['textButton', 'CardTextButton'],
    ]
    for (const [kind, component] of mapping) {
      const branch = rendererSource.slice(rendererSource.indexOf(`case '${kind}':`))
      const head = branch.slice(0, branch.indexOf("case '", 8))
      assert.ok(head.includes(`<${component}`), `词条「${kind}」必须映射到 ${component}`)
    }
    assert.ok(rendererSource.includes('<ActionCard'), '卡容器必须是 ActionCard')

    // 视觉语汇封闭：渲染器只许出现 CardKit / ActionCard 家族 + 图标词表，不许自造零件。
    const allowedComponents = new Set([
      'ActionCard',
      'ActionCardText',
      'ActionCardCode',
      'CardStatusPill',
      'CardMeta',
      'CardResultBlock',
      'CardDisclosure',
      'CardFooter',
      'CardTextButton',
      'T1Node',
    ])
    for (const [, component] of rendererSource.matchAll(/<([A-Z][A-Za-z]*)[\s/>]/gu)) {
      assert.ok(
        allowedComponents.has(component),
        `T1 渲染器出现了词表外的组件 <${component}>：视觉语汇是封闭集合，新词条走官方演进`
      )
    }
  })

  step('⑦ 跨档铁律：渲染器零揭示层；T2 沙箱必须 lazy 分 chunk', () => {
    assert.ok(
      !/setTimeout|requestAnimationFrame|useState|useEffect/u.test(rendererSource),
      'T1 渲染器必须是纯映射：不得自带揭示层 / 本地状态（屏显节奏唯一权威是 ChatStreamPacer）'
    )
    const sandboxSource = readSource(
      'apps/desktop/src/renderer/src/features/shell/contributions/ModSandboxFrame.tsx'
    )
    assert.ok(
      !/^import \{[^}]*HtmlPreviewFrame/mu.test(sandboxSource),
      'HtmlPreviewFrame 禁止静态 import（重件必 lazy，10.1 铁律②）'
    )
    assert.ok(
      /lazy\(async \(\) =>\s*import\('@velaros-ai\/ui\/conversation\/html-preview'\)/u.test(
        sandboxSource
      ),
      'T2 沙箱必须经动态 import 单独分 chunk'
    )
    assert.ok(
      !/<iframe/u.test(sandboxSource),
      '禁止第二份沙箱：iframe 只能由 HtmlPreviewFrame 创建（W0 判决）'
    )
    // 只看代码，不看注释——判决说明里当然要写清楚走的是哪条通道。
    const sandboxCode = sandboxSource.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    assert.ok(
      !/dispatchEvent\(|postMessage\(|addEventListener\(/u.test(sandboxCode),
      '送 prompt 回传只走 HtmlPreviewFrame 既有的 HTML_PREVIEW_PROMPT_EVENT 通道（10.10 判决五：发送边界唯一），不许在挂载点另开一条'
    )
  })
}

console.log(`OK: shellRendererWiring 探针全绿，共 ${assertions} 个断言点。`)
