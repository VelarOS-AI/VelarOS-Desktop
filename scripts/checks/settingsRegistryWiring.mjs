#!/usr/bin/env bun
// 用途：构造级探针——校验设置页 mod 化的四条接线契约（注册表 / 声明物化 / 分片存储 / 宽容解析）；
// 零 Electron、零真实文件系统（唯一的磁盘读取是把 builtin 注册清单当文本读，用于等价性核对），
// bun 直驱源码（含 TS/TSX 的纯模块）不建产物。
//
// 覆盖点（对齐 docs/mod-architecture-blueprint.md §3.5 的 2026-07-29 实施细则修订）：
//  ① 注册表收集：builtin 与 mod 分区经**同一个** defineSettingsContribution 出口；
//     领域分组 + 稳定排序（order → id）；id 重复 / 未知领域 / 非豁免领域零分区一律拒绝；
//  ② builtin 注册 ↔ 渲染清单等价：真实 builtin 注册文件覆盖了全部非豁免领域；
//     「插件」保持独立顶层 tab；CLI 只由 CLI Connectors Mod 贡献并跟随激活态；
//     插件保持独立顶层 tab；CLI 只由 CLI Connectors Mod 贡献并跟随激活态；
//  ③ mod 声明物化：激活态才出分区、来源标注跟随、停用即消失（装了才出现）；
//  ④ 分片存储：patchModSettings 只碰一个 mod 的命名空间，别的 mod 与孤儿键原样保留；
//  ⑤ 宽容解析：形态宽容（坏形状降级不拒载）× 语义零宽容（缺 key / 未知 type 丢弃 + 可读诊断）；
//  ⑥ 正式版配置基线：游标推进、幂等、既有 mod 载荷原样保全。
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  runConfigMigrations,
  LatestConfigSchemaVersion,
} from '../../src/main/config/migrations/index.ts'
import { ConfigService } from '../../src/main/config/Service.ts'
import { DefaultSystemConfig } from '../../src/shared/constants/config.ts'
import { parseModUiSettings } from '../../src/main/kernel/ModUiSettings.ts'
import {
  collectModSettingsGroupBindings,
  filterActiveModSettingsContributions,
  hasModSettingsGroups,
  resolveModSettingValue,
} from '../../src/renderer/src/components/settings/registry/modSettingsModel.ts'
import {
  buildSettingsContributionIndex,
  defineSettingsContribution,
} from '../../src/renderer/src/components/settings/registry/settingsContributionRegistry.ts'
import {
  ConditionalSettingsDomains,
  SettingsDomainOrder,
  SettingsDomainsAllowedEmpty,
} from '../../src/renderer/src/pages/registry/settingsRouteContract.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

const noopRender = () => null

function contribution(id, domain, extra = {}) {
  return defineSettingsContribution({ id, domain, render: noopRender, ...extra })
}

/** 每个非豁免领域各补一条，凑出一份「合法的最小完整注册」。 */
function fullCoverage(extra = []) {
  const allowedEmpty = new Set(SettingsDomainsAllowedEmpty)
  return [
    ...SettingsDomainOrder.filter((domain) => !allowedEmpty.has(domain)).map((domain) =>
      contribution(`builtin.${domain}`, domain)
    ),
    ...extra,
  ]
}

function buildFull(extra = []) {
  return buildSettingsContributionIndex(fullCoverage(extra), {
    domains: SettingsDomainOrder,
    domainsAllowedEmpty: SettingsDomainsAllowedEmpty,
  })
}

console.log('settingsRegistryWiring: 设置页 mod 化构造级探针')

// ─── ①：注册表收集语义 ────────────────────────────────────────────────────────
{
  step('① defineSettingsContribution 归一形状：补默认 order、source 缺省为 null', () => {
    const builtin = contribution('builtin.preferences', 'preferences')
    assert.equal(builtin.source, null)
    assert.equal(typeof builtin.order, 'number')
    const modContribution = contribution('mod.acme.general', 'extensions', {
      order: 42,
      source: { kind: 'mod', modId: 'acme', name: 'Acme' },
    })
    assert.equal(modContribution.order, 42)
    assert.deepEqual(modContribution.source, { kind: 'mod', modId: 'acme', name: 'Acme' })
  })

  step('① 领域分组：同领域多条分区共存（builtin + mod 同构，非一 tab 一渲染器）', () => {
    const index = buildFull([
      contribution('mod.acme.preferences', 'preferences', {
        order: 500,
        source: { kind: 'mod', modId: 'acme', name: 'Acme' },
      }),
    ])
    const preferencesBucket = index.get('preferences')
    assert.equal(preferencesBucket.length, 2)
    assert.deepEqual(
      preferencesBucket.map((entry) => entry.id),
      ['builtin.preferences', 'mod.acme.preferences']
    )
  })

  step('① 排序稳定：先 order 升序，同 order 按 id 字典序', () => {
    const index = buildFull([
      contribution('mod.zzz.a', 'preferences', {
        order: 5,
        source: { kind: 'mod', modId: 'zzz', name: 'Z' },
      }),
      contribution('mod.aaa.a', 'preferences', {
        order: 5,
        source: { kind: 'mod', modId: 'aaa', name: 'A' },
      }),
    ])
    assert.deepEqual(
      index.get('preferences').map((entry) => entry.id),
      ['mod.aaa.a', 'mod.zzz.a', 'builtin.preferences']
    )
  })

  step('① id 重复 → 拒绝（后者胜会让界面取决于注册顺序，不可复现）', () => {
    assert.throws(
      () => buildFull([contribution('builtin.preferences', 'preferences')]),
      /设置分区 id 重复/
    )
  })

  step('① 未知领域 → 拒绝（不静默丢弃）', () => {
    assert.throws(() => buildFull([contribution('mod.acme.x', 'no-such-domain')]), /未知领域/)
  })

  step('① 非豁免领域零分区 → 拒绝（空白 tab 是装配漏接，不是合法状态）', () => {
    const missing = fullCoverage().filter((entry) => entry.domain !== 'model')
    assert.throws(
      () =>
        buildSettingsContributionIndex(missing, {
          domains: SettingsDomainOrder,
          domainsAllowedEmpty: SettingsDomainsAllowedEmpty,
        }),
      /没有任何注册分区/
    )
  })

  step('① 条件领域零分区合法', () => {
    const index = buildFull()
    assert.ok(SettingsDomainsAllowedEmpty.length > 0, '豁免集合不该是空的')
    for (const domain of SettingsDomainsAllowedEmpty) {
      assert.equal(index.has(domain), false, `豁免领域「${domain}」不该被占位`)
    }
    assert.deepEqual(ConditionalSettingsDomains, ['memory', 'connectors', 'extensions'])
    assert.ok(SettingsDomainsAllowedEmpty.includes('memory'))
    assert.ok(SettingsDomainsAllowedEmpty.includes('connectors'))
    assert.ok(SettingsDomainsAllowedEmpty.includes('extensions'))
  })
}

// ─── ②：builtin 注册 ↔ 渲染清单等价 ───────────────────────────────────────────
{
  // builtin 注册清单是 TSX（带组件 import），bun 直驱会把整个组件图拽进来；这里改按**源文本**
  // 核对声明的领域集合——它回答的正是「注册清单是否覆盖了渲染清单」这一个问题。
  const builtinSourcePath = fileURLToPath(
    new URL(
      '../../src/renderer/src/components/settings/registry/builtinSettingsContributions.tsx',
      import.meta.url
    )
  )
  const builtinSource = readFileSync(builtinSourcePath, 'utf8')
  const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url))
  const modsRoot = resolve(repositoryRoot, 'src/mods')
  const browserContributionSource = readFileSync(
    resolve(modsRoot, 'browser/renderer/contribution.tsx'),
    'utf8'
  )
  const browserPreferencesSource = readFileSync(
    resolve(modsRoot, 'browser/renderer/components/settings/BrowserPreferencesSettingsSection.tsx'),
    'utf8'
  )
  const systemContributionSource = readFileSync(
    resolve(modsRoot, 'system/renderer/contribution.tsx'),
    'utf8'
  )
  const modRendererContributionSources = readdirSync(modsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => [
      resolve(modsRoot, entry.name, 'renderer/contribution.ts'),
      resolve(modsRoot, entry.name, 'renderer/contribution.tsx'),
    ])
    .filter((filePath) => existsSync(filePath))
    .map((filePath) => readFileSync(filePath, 'utf8'))
  const registeredSources = [builtinSource, ...modRendererContributionSources]
  const declaredDomains = registeredSources.flatMap((source) =>
    [...source.matchAll(/domain:\s*'([^']+)'/gu)].map((match) => match[1])
  )
  const allowedEmpty = new Set(SettingsDomainsAllowedEmpty)

  const tabsSource = readFileSync(
    fileURLToPath(
      new URL('../../src/renderer/src/pages/registry/settingsPageTabs.tsx', import.meta.url)
    ),
    'utf8'
  )

  step('② 穷举 map 已物理删除（绞杀者验收：不留双脑，注释里的历史说明不算）', () => {
    // 只认**声明**，不认提及——文件头注释写清「这里曾经住着什么」是必要的团队知识。
    const declarationPattern = /(?:const|let|var|function)\s+SettingsTabRenderers\b/u
    assert.ok(
      !declarationPattern.test(tabsSource),
      'settingsPageTabs 不该再声明 SettingsTabRenderers'
    )
    assert.ok(
      !declarationPattern.test(builtinSource),
      'builtin 注册文件不该声明 SettingsTabRenderers'
    )
    assert.ok(
      !/satisfies\s+Record<\s*SettingsTab\s*,/u.test(tabsSource),
      '不该再有 Record<SettingsTab, Renderer> 穷举约束（它锁死一 tab 一渲染器）'
    )
    assert.ok(
      builtinSource.includes('defineSettingsContribution'),
      'builtin 分区必须经统一注册出口'
    )
  })

  step('② 每个非豁免领域都有 builtin 或官方 Mod 注册（不会渲染空白 tab）', () => {
    const declared = new Set(declaredDomains)
    for (const domain of SettingsDomainOrder) {
      if (allowedEmpty.has(domain)) continue
      assert.ok(declared.has(domain), `领域「${domain}」缺少 builtin 注册`)
    }
  })

  step('② 插件与 CLI 独立成页，通用扩展允许按需出现', () => {
    assert.ok(declaredDomains.includes('plugins'), '「插件」顶层 tab 必须有 builtin 市场分区')
    assert.ok(declaredDomains.includes('connectors'), 'CLI Connectors Mod 必须贡献「CLI」领域')
    assert.ok(
      !declaredDomains.includes('extensions'),
      '通用「扩展」只按激活 Mod 的设置声明出现，不得保留 CLI 空壳分区'
    )
    assert.ok(!SettingsDomainOrder.includes('skills'))
    assert.ok(!SettingsDomainOrder.includes('agents'))
    assert.ok(!SettingsDomainOrder.includes('mods'))
  })

  step('② builtin 与官方 Mod 声明的领域全在闭集内', () => {
    const known = new Set(SettingsDomainOrder)
    for (const domain of declaredDomains) {
      assert.ok(known.has(domain), `builtin 声明了闭集外的领域：${domain}`)
    }
  })

  step('② 浏览器偏好由 Browser Mod 注入，搜索引擎只在内嵌模式出现', () => {
    assert.match(browserContributionSource, /id: 'mod\.velaros\.browser\.preferences'/u)
    assert.match(browserContributionSource, /domain: 'preferences'/u)
    assert.match(browserContributionSource, /source: \{ kind: 'mod', modId: BrowserModId/u)
    assert.match(browserPreferencesSource, /automationMode\.value === 'webview'/u)
    assert.match(systemContributionSource, /settingsSections: \[\]/u)
  })
}

// ─── ③：mod 声明物化 + 激活态感知 ─────────────────────────────────────────────
{
  const declaration = {
    groups: [
      {
        id: 'general',
        title: 'Acme',
        domain: 'memory',
        order: 300,
        fields: [{ type: 'toggle', key: 'autoSync', label: '自动同步', default: true }],
      },
    ],
  }
  const activePack = {
    id: 'acme.notes',
    kind: 'user',
    displayName: 'Acme Notes',
    version: '1.0.0',
    enabled: true,
    provides: [],
    specifier: '/virtual/acme',
    status: 'active',
    activeAxes: ['tools'],
    absentAxes: [],
    unroutedAxes: [],
    contributionCount: 1,
    reasons: [],
    settings: declaration,
  }
  const partialPack = { ...activePack, id: 'acme.partial', status: 'partial' }
  // 停用态：主进程已把 settings 置 null，渲染侧的激活态判定是第二道闸。
  const inactivePack = { ...activePack, id: 'acme.off', status: 'inactive', settings: null }
  const rejectedPack = { ...activePack, id: 'acme.bad', status: 'rejected', settings: null }
  // 主进程若漏置 null（回归），渲染侧仍必须挡住。
  const inactiveWithDeclaration = { ...activePack, id: 'acme.leak', status: 'inactive' }

  const overview = {
    registryAvailable: true,
    degradedReason: null,
    packs: [activePack, partialPack, inactivePack, rejectedPack, inactiveWithDeclaration],
    bundled: [],
    generation: 3,
  }

  step('③ 只有 active / partial 的 mod 物化出设置分区（装了才出现）', () => {
    const bindings = collectModSettingsGroupBindings(overview)
    assert.deepEqual(bindings.map((binding) => binding.modId).sort(), [
      'acme.notes',
      'acme.partial',
    ])
  })

  step('③ 停用态即便带着声明也不物化（两侧同判，任一侧回归都挡得住）', () => {
    const bindings = collectModSettingsGroupBindings(overview)
    assert.ok(!bindings.some((binding) => binding.modId === 'acme.leak'))
  })

  step('③ 编译期 Mod 设置贡献同样按激活报告裁剪，快照未知时 fail closed', () => {
    const builtin = contribution('builtin.preferences', 'preferences')
    const active = contribution('mod.acme.notes.official', 'connectors', {
      source: { kind: 'mod', modId: 'acme.notes', name: 'Acme Notes' },
    })
    const inactive = contribution('mod.acme.off.official', 'connectors', {
      source: { kind: 'mod', modId: 'acme.off', name: 'Acme Off' },
    })

    assert.deepEqual(
      filterActiveModSettingsContributions([builtin, active, inactive], overview).map(
        (entry) => entry.id
      ),
      ['builtin.preferences', 'mod.acme.notes.official']
    )
    assert.deepEqual(
      filterActiveModSettingsContributions([builtin, active], null).map((entry) => entry.id),
      ['builtin.preferences']
    )
  })

  step('③ 来源标注跟随 displayName（缺省回落 id）', () => {
    const bindings = collectModSettingsGroupBindings(overview)
    assert.equal(bindings[0].modName, 'Acme Notes')
    const anonymous = collectModSettingsGroupBindings({
      ...overview,
      packs: [{ ...activePack, displayName: '' }],
    })
    assert.equal(anonymous[0].modName, 'acme.notes')
  })

  step('③ 分区归入声明的功能领域区，并可与 builtin 分区同域共存', () => {
    const bindings = collectModSettingsGroupBindings({ ...overview, packs: [activePack] })
    const index = buildFull([
      contribution('builtin.memory', 'memory'),
      contribution(`mod.${bindings[0].modId}.${bindings[0].group.id}`, bindings[0].group.domain, {
        order: bindings[0].group.order,
        source: { kind: 'mod', modId: bindings[0].modId, name: bindings[0].modName },
      }),
    ])
    assert.deepEqual(
      index.get('memory').map((entry) => entry.id),
      ['builtin.memory', 'mod.acme.notes.general']
    )
    assert.deepEqual(index.get('memory')[1].source, {
      kind: 'mod',
      modId: 'acme.notes',
      name: 'Acme Notes',
    })
  })

  step('③ mod 注册表页的「打开设置」入口按激活态 + 有无分区显隐', () => {
    assert.equal(hasModSettingsGroups(activePack), true)
    assert.equal(hasModSettingsGroups(inactiveWithDeclaration), false)
    assert.equal(hasModSettingsGroups({ ...activePack, settings: null }), false)
  })

  step('③ 零 mod / 总览未回来时物化为空，不炸', () => {
    assert.deepEqual(collectModSettingsGroupBindings(null), [])
    assert.deepEqual(collectModSettingsGroupBindings({ ...overview, packs: [] }), [])
  })
}

// ─── ④：per-mod 分片存储（停用不清值 / 互不覆盖） ─────────────────────────────
{
  // ConfigStore 的内存替身：只实现 ConfigService 用到的 store / writeStore 两件事。
  function createStoreDouble(initialMods) {
    let current = {
      chat: { provider: 'velar', apiKey: '', baseURL: '', model: '' },
      system: { providerRuntimeConfigs: [] },
      mods: initialMods,
      configSchemaVersion: LatestConfigSchemaVersion,
    }
    return {
      get store() {
        return current
      },
      writeStore: (next) => {
        current = next
      },
      peek: () => current,
    }
  }
  // ModelProviderCollection 的内存替身：零 preset ⇒ provider 自愈是 no-op，不干扰断言。
  const providerDouble = {
    listPresets: () => [],
    normalizeRuntimeConfigs: () => [],
    requireOperationalManifest: () => ({ adapterKind: 'builtin' }),
  }

  const storeDouble = createStoreDouble({
    'acme.notes': { autoSync: true, retiredField: 'orphan-value' },
    'other.mod': { untouched: 7 },
  })
  const service = new ConfigService(storeDouble, providerDouble)

  step('④ 读取返回全量分片，原样保真（含没有字段声明认领的孤儿键）', () => {
    assert.deepEqual(service.getModSettings(), {
      'acme.notes': { autoSync: true, retiredField: 'orphan-value' },
      'other.mod': { untouched: 7 },
    })
  })

  const patched = service.patchModSettings('acme.notes', { autoSync: false })

  step('④ 分片写只碰目标 mod：同 mod 内其余键合并保留', () => {
    assert.deepEqual(patched['acme.notes'], { autoSync: false, retiredField: 'orphan-value' })
  })

  step('④ 分片写不牵连其它 mod（多 owner 共享容器不许整块替换）', () => {
    assert.deepEqual(patched['other.mod'], { untouched: 7 })
    assert.deepEqual(storeDouble.peek().mods['other.mod'], { untouched: 7 })
  })

  step('④ 停用不清值：写入路径从不删除既有 mod 分片', () => {
    const afterUnrelatedWrite = service.patchModSettings('newly.installed', { flag: true })
    assert.ok(Object.hasOwn(afterUnrelatedWrite, 'acme.notes'))
    assert.ok(Object.hasOwn(afterUnrelatedWrite, 'other.mod'))
    assert.deepEqual(afterUnrelatedWrite['newly.installed'], { flag: true })
  })

  step('④ 空 mod id 拒写（命名空间根不能被污染）', () => {
    assert.throws(() => service.patchModSettings('   ', { a: 1 }), /mod id/)
  })
}

// ─── ⑤：宽容解析（形态宽容 × 语义零宽容） ────────────────────────────────────
{
  step('⑤ 形态宽容：ui 缺席 / 非对象 / settings 非对象 → 无声明，不拒载', () => {
    assert.equal(parseModUiSettings(undefined).declaration, null)
    assert.equal(parseModUiSettings(null).declaration, null)
    assert.equal(parseModUiSettings('nope').declaration, null)
    assert.equal(parseModUiSettings({ settings: 'nope' }).declaration, null)
    assert.equal(parseModUiSettings({ settings: { groups: 'nope' } }).declaration, null)
  })

  step('⑤ 形态宽容留可读诊断（不静默吞）', () => {
    const result = parseModUiSettings({ settings: { groups: 'nope' } })
    assert.ok(result.diagnostics.length > 0)
    assert.ok(result.diagnostics.every((line) => typeof line === 'string' && line.trim()))
  })

  step('⑤ 逐条隔离：一个坏字段只丢它自己，同组好字段照常物化', () => {
    const result = parseModUiSettings({
      settings: {
        groups: [
          {
            id: 'g1',
            title: 'G1',
            fields: [
              { type: 'toggle', key: 'ok', label: 'OK', default: true },
              { type: 'wat', key: 'bad', label: 'Bad' },
              { type: 'text', label: '缺 key' },
            ],
          },
        ],
      },
    })
    assert.equal(result.declaration.groups.length, 1)
    assert.deepEqual(
      result.declaration.groups[0].fields.map((field) => field.key),
      ['ok']
    )
    assert.ok(result.diagnostics.some((line) => line.includes('wat')))
  })

  step('⑤ 语义零宽容：未知领域回落扩展区 + 诊断，而不是静默归入某个功能区', () => {
    const result = parseModUiSettings({
      settings: {
        groups: [
          {
            id: 'g1',
            title: 'G1',
            domain: 'totally-made-up',
            fields: [{ type: 'toggle', key: 'a', label: 'A' }],
          },
        ],
      },
    })
    assert.equal(result.declaration.groups[0].domain, 'extensions')
    assert.ok(result.diagnostics.some((line) => line.includes('totally-made-up')))
  })

  step('⑤ 钳制不拒绝：number 的 default 越界钳到区间内并留诊断', () => {
    const result = parseModUiSettings({
      settings: {
        groups: [
          {
            id: 'g1',
            title: 'G1',
            fields: [{ type: 'number', key: 'n', label: 'N', default: 999, min: 1, max: 10 }],
          },
        ],
      },
    })
    assert.equal(result.declaration.groups[0].fields[0].default, 10)
    assert.ok(result.diagnostics.some((line) => line.includes('钳制')))
  })

  step('⑤ select 没有可选项 → 丢弃（没有正确的猜法）；default 越界回落首项', () => {
    const empty = parseModUiSettings({
      settings: {
        groups: [
          {
            id: 'g1',
            title: 'G1',
            fields: [{ type: 'select', key: 's', label: 'S', options: [] }],
          },
        ],
      },
    })
    assert.equal(empty.declaration, null)

    const stray = parseModUiSettings({
      settings: {
        groups: [
          {
            id: 'g1',
            title: 'G1',
            fields: [
              {
                type: 'select',
                key: 's',
                label: 'S',
                default: 'gone',
                options: [{ value: 'a', label: 'A' }],
              },
            ],
          },
        ],
      },
    })
    assert.equal(stray.declaration.groups[0].fields[0].default, 'a')
  })

  step('⑤ 重复 id / key 先到先得 + 诊断（后者胜不可复现）', () => {
    const result = parseModUiSettings({
      settings: {
        groups: [
          { id: 'g1', title: '一', fields: [{ type: 'toggle', key: 'k', label: 'K' }] },
          { id: 'g1', title: '二', fields: [{ type: 'toggle', key: 'k', label: 'K' }] },
        ],
      },
    })
    assert.equal(result.declaration.groups.length, 1)
    assert.equal(result.declaration.groups[0].title, '一')
    assert.ok(result.diagnostics.some((line) => line.includes('重复')))
  })

  step('⑤ 读取侧宽容：陈旧值救得回就救，救不回落 default，永不抛', () => {
    const toggle = { type: 'toggle', key: 't', label: 'T', default: false }
    assert.equal(resolveModSettingValue(toggle, 'true'), true)
    assert.equal(resolveModSettingValue(toggle, { nope: 1 }), false)
    const number = { type: 'number', key: 'n', label: 'N', default: 5, min: 1, max: 10 }
    assert.equal(resolveModSettingValue(number, '42'), 10)
    assert.equal(resolveModSettingValue(number, 'not-a-number'), 5)
    const select = {
      type: 'select',
      key: 's',
      label: 'S',
      default: 'a',
      options: [{ value: 'a', label: 'A' }],
    }
    assert.equal(resolveModSettingValue(select, 'retired-option'), 'a')
    const text = { type: 'text', key: 'x', label: 'X', default: '', maxLength: 3 }
    assert.equal(resolveModSettingValue(text, 'abcdef'), 'abc')
  })
}

// ─── ⑥：正式版配置基线 ───────────────────────────────────────────────────────
{
  step('⑥ 新配置推进到正式版基线游标', () => {
    const { store, applied } = runConfigMigrations({ system: {} })
    assert.equal(store.configSchemaVersion, LatestConfigSchemaVersion)
    assert.deepEqual(applied, ['stable_config_baseline'])
  })

  step('⑥ 正式版基线只应用一次', () => {
    const first = runConfigMigrations({ system: {} })
    const second = runConfigMigrations(first.store)
    assert.deepEqual(second.applied, [])
    assert.deepEqual(second.store, first.store)
  })

  step('⑥ 基线不改写 mod 配置分片', () => {
    const payload = { 'future.mod': { unknownField: 'keep-me' } }
    const { store } = runConfigMigrations({ mods: payload })
    assert.deepEqual(store.mods['future.mod'], payload['future.mod'])
  })
}

console.log(`OK: settingsRegistryWiring 探针全绿，共 ${assertions} 个断言点。`)
