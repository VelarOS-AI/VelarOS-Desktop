#!/usr/bin/env bun
// 用途：构造级探针——校验壳 UI 的两件 W3 交付物：**具名可替换槽位注册表**（蓝图 §十 10.5）与
// **invoke-capability broker 总线**（10.4 第三条意图 + Ring 0 默认 deny）；零 Electron、零 React
// 渲染、零真实文件系统与 kernel 实例（能力 / 权限 / 激活态全走注入端口），bun 直驱源码纯模块。
//
// 与另外两份壳探针的分工：shellContributionWiring 管**轴**（画在哪），shellRendererWiring 管
// **档**（怎么画），本份管**替换与副作用**（换掉谁、能干什么）。三者正交，合成一份会让任何一次
// 改动都要重跑另外两块的全部断言。
//
// 覆盖点：
//  ① 槽位声明：封闭清单外的 slotId 拒载；替换件必须是 t3；信任级门与 t3 渲染档同一道；
//  ② 槽位注册表：单槽位单 owner（争抢 → 整格回落官方）、停用即消失、宿主缺席 = partial-activation；
//  ③ 槽位解析点：崩溃回落官方实现（错误边界 fallback = children）、禁运行时打补丁、契约版本化；
//  ④ broker fail-closed：未注册能力 / 未知操作 / 非激活 mod / 缺身份一律拒，且**先拒后不调用**；
//  ⑤ broker 默认 deny：声明了权限位的操作在无策略宿主上恒被拒；零权限位操作才放行到 invoke；
//  ⑥ 审计：每个终态恰好一条记录，带能力 / 操作 / mod / 判定；
//  ⑦ 通道形态：渲染侧只有 IPC 一条出口（无本地直连），主进程判定链在唯一一处。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { invokeModCapability } from '../../apps/desktop/src/main/kernel/ModCapabilityBroker.ts'
import {
  BundledOfficialTrust,
  CommunityRequestablePermissions,
  DesktopModPermissionBroker,
  isOfficialOnlyPermission,
  OfficialOnlyPermissions,
} from '../../apps/desktop/src/main/kernel/ModPermissionBroker.ts'
import { parseModShellContributions } from '../../apps/desktop/src/main/kernel/ModShellContributions.ts'
import { resolveModShellSlotContributions } from '../../apps/desktop/src/renderer/src/features/shell/contributions/modShellContributionModel.ts'
import {
  isShellSlotMounted,
  readShellSlotComponent,
  readShellSlotOwner,
  ShellSlotHostMounts,
  syncShellSlotRegistrations,
} from '../../apps/desktop/src/renderer/src/features/shell/contributions/shellSlotRegistry.ts'
import {
  ModShellSlotContractVersion,
  ModShellSlotIds,
} from '../../packages/ipc/src/desktopModShellContracts.ts'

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

const parseUi = (ui, trust = 'bundled-official') => parseModShellContributions(ui, { trust })

const slotModule = (entry = 'slots/code.js') => ({ moduleId: 'acme.code', entry })

const pack = (id, slots, status = 'active', trust = 'bundled-official') => ({
  id,
  kind: 'user',
  displayName: id,
  version: '1.0.0',
  enabled: true,
  provides: ['velaros.agent'],
  specifier: `/virtual/${id}`,
  agentAxis: true,
  trust,
  status,
  activeAxes: ['tools'],
  absentAxes: [],
  unroutedAxes: [],
  contributionCount: 1,
  reasons: [],
  settings: null,
  shellContributions: { dock: [], actions: [], sidePanels: [], toolCards: [], slots },
})

const overview = (packs) => ({
  registryAvailable: true,
  degradedReason: null,
  packs,
  bundled: [],
  generation: 1,
})

const slot = (slotId, modId) => ({
  slotId,
  module: { moduleId: `${modId}.module`, source: 'export default () => null' },
})

console.log('shellSlotBrokerWiring: 具名可替换槽位 + invoke-capability broker 总线构造级探针')

// ─── ①：槽位声明的解析 ───────────────────────────────────────────────────────
{
  const declare = (slots, trust) => parseUi({ slots }, trust)

  step('① 封闭清单：清单内的 slotId 放行，清单外一律拒载 + 可读诊断', () => {
    for (const slotId of ModShellSlotIds) {
      const parsed = declare({ [slotId]: { tier: 't3', ...slotModule() } })
      assert.deepEqual(
        parsed.declaration.slots.map((item) => item.slotId),
        [slotId]
      )
    }
    const rejected = declare({ 'message.everything': { tier: 't3', ...slotModule() } })
    assert.equal(rejected.declaration, null)
    assert.ok(rejected.diagnostics.some((line) => line.includes('封闭清单')))
  })

  step('① 替换件必须是 t3：声明式卡 / 沙箱 HTML 都换不掉内置件', () => {
    const t1 = declare({ 'message.markdown': { tier: 't1', card: { title: '卡' } } })
    assert.equal(t1.declaration, null)
    assert.ok(t1.diagnostics.some((line) => line.includes('t3 原生档')))

    const t2 = declare({ 'message.markdown': { tier: 't2', html: '<p>hi</p>' } })
    assert.equal(t2.declaration, null)
    assert.ok(t2.diagnostics.some((line) => line.includes('t3 原生档')))
  })

  step('① 信任级门：槽位与 t3 渲染档同一道门，不给槽位第二套信任语义', () => {
    const passed = declare({ 'message.codeBlock': { tier: 't3', ...slotModule() } }, 'marketplace-signed')
    assert.deepEqual(passed.declaration.slots[0].module, {
      moduleId: 'acme.code',
      entry: 'slots/code.js',
    })
    const rejected = declare({ 'message.codeBlock': { tier: 't3', ...slotModule() } }, 'local-dev')
    assert.equal(rejected.declaration, null)
    assert.ok(rejected.diagnostics.some((line) => line.includes('T3 原生档')))
  })

  step('① 形态宽容：ui.slots 非对象按空处理，不拒整个 mod', () => {
    const parsed = parseUi({ slots: 'nope', actions: [{ id: 'a', tooltip: 'A', command: { kind: 'open-url', url: 'https://a.example' } }] })
    assert.deepEqual(parsed.declaration.slots, [])
    assert.deepEqual(parsed.declaration.actions.map((item) => item.id), ['a'])
    assert.ok(parsed.diagnostics.some((line) => line.includes('ui.slots')))
  })
}

// ─── ②：槽位注册表（单 owner / 停用即消失 / 宿主缺席） ──────────────────────
{
  step('② 单槽位单 owner：独占放行', () => {
    const resolution = resolveModShellSlotContributions(
      overview([pack('acme.a', [slot('message.markdown', 'acme.a')])])
    )
    assert.deepEqual(resolution.conflicts, [])
    assert.equal(resolution.owners.length, 1)
    assert.equal(resolution.owners[0].source.modId, 'acme.a')
  })

  step('② 争抢即拒载：两个 mod 抢同一格 → 两边都不生效，整格回落官方', () => {
    const resolution = resolveModShellSlotContributions(
      overview([
        pack('acme.a', [slot('message.markdown', 'acme.a')]),
        pack('acme.b', [slot('message.markdown', 'acme.b')]),
      ])
    )
    assert.deepEqual(resolution.owners, [])
    assert.deepEqual(resolution.conflicts, [
      { slotId: 'message.markdown', modIds: ['acme.a', 'acme.b'] },
    ])
    // 与加载顺序无关：反过来喂同样是整格回落（先到先得会让产品长相取决于扫描顺序）。
    const reversed = resolveModShellSlotContributions(
      overview([
        pack('acme.b', [slot('message.markdown', 'acme.b')]),
        pack('acme.a', [slot('message.markdown', 'acme.a')]),
      ])
    )
    assert.deepEqual(reversed.owners, [])
  })

  step('② 装了才出现：停用 / 拒载的 mod 不占槽位', () => {
    for (const status of ['inactive', 'rejected']) {
      const resolution = resolveModShellSlotContributions(
        overview([pack('acme.a', [slot('message.markdown', 'acme.a')], status)])
      )
      assert.deepEqual(resolution.owners, [], `${status} 的 mod 不该占槽位`)
    }
    assert.deepEqual(resolveModShellSlotContributions(null).owners, [])
  })

  step('② 宿主挂载 = 声明进生效表；未挂的格照旧 partial-activation', () => {
    // 包侧开出两格替换槽后宿主全挂上（desktopConversationRenderSlots 装配点）。
    assert.deepEqual([...ShellSlotHostMounts], [...ModShellSlotIds])
    syncShellSlotRegistrations(overview([pack('acme.a', [slot('message.markdown', 'acme.a')])]))
    for (const slotId of ModShellSlotIds) {
      assert.equal(isShellSlotMounted(slotId), ShellSlotHostMounts.includes(slotId))
      if (!isShellSlotMounted(slotId)) assert.equal(readShellSlotOwner(slotId), null)
    }
    assert.equal(readShellSlotOwner('message.markdown')?.source.modId, 'acme.a')
    // 没人声明的那一格仍然空着：挂载不等于占位。
    assert.equal(readShellSlotOwner('message.codeBlock'), null)
  })

  step('② 替换槽的「还没装载完」= 官方件，不是空白', () => {
    syncShellSlotRegistrations(overview([pack('acme.a', [slot('message.markdown', 'acme.a')])]))
    // owner 已在册，但同步组件表只在模块真装载完才有货；在那之前装配点必须交出 null
    // （包侧 ReplaceableRenderSlot 据此渲染官方件）。
    assert.ok(readShellSlotOwner('message.markdown'))
    assert.equal(readShellSlotComponent('message.markdown'), null)
    const registrySource = readSource(
      'apps/desktop/src/renderer/src/features/shell/contributions/shellSlotRegistry.ts'
    )
    assert.ok(
      /slotComponents\.clear\(\)/u.test(registrySource),
      '全量重建必须连同步组件表一起清，否则停用的 mod 还在替换正文'
    )
    const slotsSource = readSource(
      'apps/desktop/src/renderer/src/runtime/conversation/desktopConversationRenderSlots.tsx'
    )
    assert.ok(
      /Replacement \? <Replacement \{\.\.\.props\} \/> : null/u.test(slotsSource),
      '替换槽的缺席信号必须是同步 null（返回一个仍在装载的元素 = 正文空白）'
    )
    for (const slotId of ModShellSlotIds) {
      assert.ok(slotsSource.includes(`'${slotId}'`), `装配点必须真的接上 ${slotId}`)
    }
  })

  step('② 全量重建：同步是幂等的，且停用后表里不留孤儿 owner', () => {
    syncShellSlotRegistrations(overview([pack('acme.a', [slot('message.markdown', 'acme.a')])]))
    syncShellSlotRegistrations(overview([]))
    for (const slotId of ModShellSlotIds) assert.equal(readShellSlotOwner(slotId), null)
    syncShellSlotRegistrations(null)
    for (const slotId of ModShellSlotIds) assert.equal(readShellSlotOwner(slotId), null)
  })
}

// ─── ③：槽位解析点（崩溃回落官方 / 禁 monkey-patch / 版本化） ────────────────
{
  const outletSource = readSource(
    'apps/desktop/src/renderer/src/features/shell/contributions/ShellSlotOutlet.tsx'
  )
  const registrySource = readSource(
    'apps/desktop/src/renderer/src/features/shell/contributions/shellSlotRegistry.ts'
  )

  step('③ 没人替换 → 直接渲染官方件（零包装）', () => {
    assert.ok(
      /if \(!owner\) return <>\{children\}<\/>/u.test(outletSource),
      '无 owner 必须直接透传 children，不套边界、不套 Suspense'
    )
  })

  step('③ 崩溃 / 装载失败 → 回落官方实现（边界降级不是空白）', () => {
    assert.ok(/const official = <>\{children\}<\/>/u.test(outletSource))
    assert.ok(
      /fallback=\{\(\) => official\}/u.test(outletSource),
      '错误边界的 fallback 必须是官方实现（10.5 铁律3）'
    )
    assert.ok(
      /fallback=\{official\}/u.test(outletSource),
      '装载期占位同样是官方实现，不许先空一下再冒出来'
    )
  })

  step('③ 禁运行时打补丁：解析点只查表 + 渲染，不改原型 / 不覆盖导出 / 不即时改表', () => {
    const code = `${outletSource}${registrySource}`
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/\/\/.*$/gmu, '')
    assert.ok(
      !/\.prototype\b|Object\.defineProperty\(|Object\.assign\(\s*[A-Z]/u.test(code),
      '10.5 显式禁止运行时打补丁：改原型 / 覆盖导出一律不给'
    )
    assert.ok(
      !/globalThis\[|window\./u.test(code),
      '槽位不经全局对象接线（那是另一种形态的 monkey-patch）'
    )
  })

  step('③ 契约版本化：清单与 props 契约住 ipc 契约文件，注册表不自造槽位', () => {
    assert.equal(typeof ModShellSlotContractVersion, 'number')
    const contractSource = readSource('packages/ipc/src/desktopModShellContracts.ts')
    for (const slotId of ModShellSlotIds) {
      assert.ok(contractSource.includes(`'${slotId}'`), `槽位 ${slotId} 必须登记在契约文件里`)
    }
    // props 契约按 slotId 单源派生：注册表侧只做 `ModShellSlotPropsById[TSlot]` 取值。
    assert.ok(contractSource.includes('ModShellSlotPropsById'))
    assert.ok(registrySource.includes('ModShellSlotPropsById[TSlot]'))
    assert.ok(
      !/ShellSlotIds\s*=\s*\[/u.test(registrySource),
      '槽位清单只能有一份（在契约文件里），注册表不许再定义一张'
    )
  })
}

// ─── ④⑤⑥：broker 判定链 ────────────────────────────────────────────────────
{
  const invocation = {
    capabilityId: 'velaros.browser',
    operation: 'open_page',
    contributionId: 'mod.acme.open',
    modId: 'acme',
    input: { sessionId: 's1' },
  }

  /** 端口工厂：默认「能力存在、操作零权限、mod 激活」，各断言只推翻自己关心的那一维。 */
  function createPorts(overrides = {}) {
    const audit = []
    const invoked = []
    const permissionRequests = []
    const ports = {
      resolveCapability: () => ({
        getOperationMetadata: (operation) =>
          operation === 'open_page' ? { permissions: [] } : undefined,
        invoke: (operation, scope, input) => {
          invoked.push([operation, input])
          return { opened: true }
        },
      }),
      requestPermission: (capabilityId, request) => {
        permissionRequests.push([capabilityId, request.permission])
        return Promise.resolve({ status: 'granted' })
      },
      resolveOrigin: () => Promise.resolve({ active: true, trust: 'bundled-official' }),
      audit: (entry) => audit.push(entry),
      ...overrides,
    }
    return { ports, audit, invoked, permissionRequests }
  }

  await asyncStep('④ 未注册能力 → unavailable，且不申请权限、不调用', async () => {
    const { ports, audit, permissionRequests } = createPorts({ resolveCapability: () => null })
    const result = await invokeModCapability(invocation, ports)
    assert.equal(result.status, 'unavailable')
    assert.deepEqual(permissionRequests, [])
    assert.equal(audit.length, 1)
    assert.equal(audit[0].decision, 'unavailable')
  })

  await asyncStep('④ 未知操作 → unavailable（在申请权限之前就拒，不让权限门替我们猜语义）', async () => {
    const { ports, permissionRequests, invoked } = createPorts()
    const result = await invokeModCapability({ ...invocation, operation: 'delete_everything' }, ports)
    assert.equal(result.status, 'unavailable')
    assert.deepEqual(permissionRequests, [])
    assert.deepEqual(invoked, [])
  })

  await asyncStep('④ 非激活 mod / 缺身份 / 坏 input → denied（渲染层身份只是线索，主进程重判）', async () => {
    const inactive = createPorts({ resolveOrigin: () => Promise.resolve({ active: false, trust: 'bundled-official' }) })
    assert.equal((await invokeModCapability(invocation, inactive.ports)).status, 'denied')
    assert.deepEqual(inactive.invoked, [])

    const unknown = createPorts({ resolveOrigin: () => Promise.resolve(null) })
    assert.equal((await invokeModCapability(invocation, unknown.ports)).status, 'denied')

    const anonymous = createPorts()
    assert.equal(
      (await invokeModCapability({ ...invocation, modId: '  ' }, anonymous.ports)).status,
      'denied'
    )

    const badInput = createPorts()
    assert.equal(
      (await invokeModCapability({ ...invocation, input: 'nope' }, badInput.ports)).status,
      'denied'
    )
    assert.deepEqual(badInput.invoked, [])
  })

  await asyncStep('④ 空 capabilityId / 空 operation → denied（不猜默认操作）', async () => {
    const { ports, invoked } = createPorts()
    assert.equal(
      (await invokeModCapability({ ...invocation, capabilityId: '  ' }, ports)).status,
      'denied'
    )
    assert.equal((await invokeModCapability({ ...invocation, operation: '' }, ports)).status, 'denied')
    assert.deepEqual(invoked, [])
  })

  await asyncStep('⑤ 默认 deny：声明了权限位的操作在无策略宿主上恒被拒，且不到 invoke', async () => {
    const { ports, invoked, audit } = createPorts({
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: ['browser:control'] }),
        invoke: () => assert.fail('被拒的操作不该到达 invoke'),
      }),
      requestPermission: () =>
        Promise.resolve({ status: 'denied', reason: 'Permission "browser:control" is denied by the host default' }),
    })
    const result = await invokeModCapability(invocation, ports)
    assert.equal(result.status, 'denied')
    assert.match(result.reason, /host default/)
    assert.deepEqual(invoked, [])
    assert.deepEqual(audit[0].permissions, ['browser:control'])
  })

  await asyncStep('⑤ 逐权限位申请：多权限操作里任一被拒即整体拒（拒了就不再往下问）', async () => {
    const asked = []
    const { ports } = createPorts({
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: ['a:read', 'a:write', 'a:admin'] }),
        invoke: () => assert.fail('被拒的操作不该到达 invoke'),
      }),
      requestPermission: (capabilityId, request) => {
        asked.push(request.permission)
        return Promise.resolve(
          request.permission === 'a:write'
            ? { status: 'denied', reason: `no ${request.permission}` }
            : { status: 'granted' }
        )
      },
    })
    const result = await invokeModCapability(invocation, ports)
    assert.equal(result.status, 'denied')
    assert.deepEqual(asked, ['a:read', 'a:write'])
  })

  await asyncStep('⑤ 零权限位操作放行到 invoke，结果原样回传', async () => {
    const { ports, invoked, audit } = createPorts()
    const result = await invokeModCapability(invocation, ports)
    assert.deepEqual(result, { status: 'ok', result: { opened: true } })
    assert.deepEqual(invoked, [['open_page', { sessionId: 's1' }]])
    assert.equal(audit[0].decision, 'ok')
  })

  await asyncStep('⑤ 能力自身抛错 → failed（越界的是实现，不是权限），从不外抛', async () => {
    const { ports, audit } = createPorts({
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: [] }),
        invoke: () => {
          throw new Error('boom')
        },
      }),
    })
    const result = await invokeModCapability(invocation, ports)
    assert.deepEqual(result, { status: 'failed', reason: 'boom' })
    assert.equal(audit[0].decision, 'failed')
  })

  await asyncStep('⑥ 审计：每个终态恰好一条，带能力 / 操作 / mod / 贡献 / 判定', async () => {
    const { ports, audit } = createPorts()
    await invokeModCapability(invocation, ports)
    assert.equal(audit.length, 1)
    assert.deepEqual(audit[0], {
      capabilityId: 'velaros.browser',
      operation: 'open_page',
      modId: 'acme',
      contributionId: 'mod.acme.open',
      decision: 'ok',
      reason: null,
      permissions: [],
    })

    const denied = createPorts({ resolveCapability: () => null })
    await invokeModCapability(invocation, denied.ports)
    assert.equal(denied.audit.length, 1)
    assert.ok(denied.audit[0].reason.length > 0, '拒绝必须带可读原因')
  })
}

// ─── ⑦：通道形态（渲染侧唯一出口 + 主进程唯一判定链） ───────────────────────
{
  step('⑦ 渲染侧只有 IPC 一条出口：无本地直连、无「先跑起来」的降级', () => {
    const portsSource = readSource(
      'apps/desktop/src/renderer/src/features/shell/contributions/useShellContributions.ts'
    )
    assert.ok(
      /rendererIpc\.settings\.invokeModCapability\(/u.test(portsSource),
      'invoke-capability 必须走主进程 broker 通道'
    )
    const code = portsSource.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    assert.ok(
      !/kernelRuntime|getCapability\(/u.test(code),
      '渲染层不许自己解析能力（那是主进程的判定链）'
    )
  })

  step('⑦ 主进程判定链只有一处，IPC 边界不复述权限语义', () => {
    const ipcSource = readSource('apps/desktop/src/main/desktop/Ipc.ts')
    assert.ok(/invokeModCapability\(request, this\.modCapabilityBroker\)/u.test(ipcSource))
    const handlerBlock = ipcSource.slice(
      ipcSource.indexOf('System_InvokeModCapability'),
      ipcSource.indexOf('System_InvokeModCapability') + 600
    )
    assert.ok(
      !/granted|denied|permission/iu.test(handlerBlock),
      'IPC 边界只做形状校验：判定语义留在 broker 一处'
    )
  })

  step('⑦ Desktop 只连 Ring 0 公开出口，不复制或覆盖权限策略', () => {
    const compositionSource = readSource('apps/desktop/src/main/bootstrap/Composition.ts')
    const kernelConstruction = compositionSource.slice(
      compositionSource.indexOf('new Kernel({'),
      compositionSource.indexOf('new Kernel({') + 700
    )
    // 本条曾经断言的是**反面**（「Desktop 不注入 permission broker」），把「没有授权面」当成了
    // 铁律的一部分。净效果是把砖钉死：声明了权限位的能力操作 100% denied，而产品里没有任何
    // 能把它变成 granted 的路径。裁决更正后铁律只剩「默认 deny + 不许临时放行」，
    // 「正规授权面」是必须交付的另一半——因此这里改成正向断言：**必须**注入。
    assert.ok(
      /permissionBroker: modPermissionBroker,/u.test(kernelConstruction),
      'Desktop 必须注入真实 permission broker：不注入 = invoke-capability 对任何声明了权限位的操作恒为砖'
    )
    assert.ok(
      /requestPermission: \(capabilityId, request, attribution\) =>\s*kernelRuntime\.requestCapabilityPermission\(\s*capabilityId,\s*request,\s*attribution\s*\)/u.test(
        compositionSource
      ),
      '装配层必须把权限端口绑到 kernel 的 Ring 0 出口，不给替代实现'
    )
    // 调用方归属必须一路传到底。
    //
    // Kernel 的 `moduleId` 是能力**提供方**（`KernelModuleHost` 用 `handle.ownerModuleId` 填），
    // 少了 `callerModuleId` 这一路，授权就记在提供方头上：mod A 批准之后，任何调同一提供方的
    // mod B 静默复用那张批准——「批准不跨 mod 泛化」这条不变量在装配上直接失效，而单看
    // broker 的代码它还是对的。所以钉在这里：三处只要有一处把参数丢了，本条即红。
    assert.ok(
      /\{ callerModuleId: modId \}/u.test(
        readSource('apps/desktop/src/main/kernel/ModCapabilityBroker.ts')
      ),
      'ModCapabilityBroker 必须把回查过的发起方 modId 作为 callerModuleId 传给 Ring 0，否则授权记在能力提供方头上'
    )
    assert.ok(
      /request\.callerModuleId \?\? request\.moduleId/u.test(
        readSource('apps/desktop/src/main/kernel/ModPermissionBroker.ts')
      ),
      '授权账本必须按调用方记账（callerModuleId 优先），只有内核内部调用才回落提供方'
    )
  })

  step('⑦ 注入的 broker 保留默认 deny：没有任何「先放行」的分支', () => {
    const brokerSource = readSource('apps/desktop/src/main/kernel/ModPermissionBroker.ts')
    const code = brokerSource.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    // granted 只有两条来源：已落盘授权命中，或本次用户当场批准。多一条就是"临时放行"。
    const grantedReturns = code.match(/status: 'granted'/gu) ?? []
    assert.equal(
      grantedReturns.length,
      2,
      `granted 出口必须恰好两条（落盘授权 / 用户批准），实际 ${grantedReturns.length} 条`
    )
    assert.ok(
      /\.catch\(\(\) => false\)/u.test(code),
      '询问端口抛错必须落在 deny 侧（出错 = 拒绝，不是 fail-open）'
    )
    assert.ok(
      !/status: 'granted'[\s\S]{0,80}(catch|error|fallback|default)/iu.test(code),
      '不许存在「出错/兜底就 granted」的分支'
    )
  })

  step('⑦ 授权粒度是 per-mod × per-权限位，且渲染层只有撤销没有授予', () => {
    const brokerSource = readSource('apps/desktop/src/main/kernel/ModPermissionBroker.ts')
    assert.ok(
      /isGranted\(modId, permission\)/u.test(brokerSource) &&
        /grant\(modId, permission\)/u.test(brokerSource),
      '查与记都必须带上 (modId, permission) 二元组：批准不跨 mod、不跨权限位泛化'
    )
    const contractSource = readSource('packages/ipc/src/rendererIpcContract.ts')
    assert.ok(
      /revokeModPermission:/u.test(contractSource),
      '注册表页必须有撤销入口（机械护栏须有出路 + 自愈出口）'
    )
    assert.ok(
      !/grantModPermission|approveModPermission/u.test(contractSource),
      '渲染层不得有「授予」IPC：那是绕过 Ring 0 的第二条授权面'
    )
  })
}

// ─── ⑧：§15 Ring 0 权限位分档执法 ──────────────────────────────────────────
//
// 判决：官方专属位（`process:exec` / `fs:write` / `agent:execute` + 一切表外未知位）对非
// `bundled-official` 调用方**直接 denied，且不弹授权框**——弹框等于告诉用户「你可以点同意」，
// 而这一档没有同意这条路。社区可申请位（`fs:read` / `browser:control`）机制原样不动。
{
  const createBroker = (trust, { storedGrant = false } = {}) => {
    const prompts = []
    const audit = []
    const written = []
    const broker = new DesktopModPermissionBroker({
      grants: {
        isGranted: () => storedGrant,
        grant: async (modId, permission) => {
          written.push([modId, permission])
        },
      },
      prompt: {
        requestGrant: async (request) => {
          prompts.push(request)
          return true
        },
      },
      resolveTrust: () => trust,
      audit: (entry) => audit.push(entry),
    })
    return { broker, prompts, audit, written }
  }
  const ask = (broker, permission, modId = 'acme.demo') =>
    broker.request({ moduleId: modId, generation: 1, permission })
  // 社区档的三种真实取值：签名市场件、本地开发件、以及回查不到（未装载 / 已停用）。
  const communityTrusts = ['marketplace-signed', 'local-dev', null]

  step('⑧ 分档表自洽：官方档表内位确实落官方档，社区白名单位确实不落', () => {
    for (const permission of OfficialOnlyPermissions)
      assert.ok(isOfficialOnlyPermission(permission), `${permission} 必须是官方专属档`)
    for (const permission of CommunityRequestablePermissions)
      assert.ok(!isOfficialOnlyPermission(permission), `${permission} 必须留在社区可申请档`)
  })

  await asyncStep('⑧ 官方专属位 × 社区信任级 → 恒 denied，且 prompt 端口零调用', async () => {
    for (const trust of communityTrusts)
      for (const permission of OfficialOnlyPermissions) {
        const { broker, prompts, audit, written } = createBroker(trust)
        const decision = await ask(broker, permission)
        assert.equal(decision.status, 'denied', `${permission} @ ${trust} 必须被拒`)
        assert.match(decision.reason, /仅官方扩展可用/u, '拒绝文案必须说清这是分档，不是用户拒了')
        assert.deepEqual(prompts, [], `${permission} @ ${trust} 不该弹授权框`)
        assert.deepEqual(written, [], '被分档拒掉的位不许落进授权账本')
        assert.deepEqual(audit.map((entry) => entry.source), ['official-only-tier'])
      }
  })

  await asyncStep('⑧ 表外未知位从严：没进社区白名单的一律按官方档拒（fail-closed）', async () => {
    // `process:exec:unsafe` 今天就在 i18n 权限表里，是这条规则的现役用例，不是假想。
    for (const permission of ['process:exec:unsafe', 'wildcard:brand-new-bit', 'fs:*']) {
      const { broker, prompts } = createBroker('marketplace-signed')
      assert.equal((await ask(broker, permission)).status, 'denied', `${permission} 必须从严`)
      assert.deepEqual(prompts, [])
    }
  })

  await asyncStep('⑧ 分档在查账本之前：存量旧授权救不了社区档的官方专属位', async () => {
    const { broker, prompts, audit } = createBroker('marketplace-signed', { storedGrant: true })
    const decision = await broker.request({ moduleId: 'acme.demo', generation: 1, permission: 'fs:write' })
    assert.equal(decision.status, 'denied', '分档规则上线前落盘的批准必须当场失效')
    assert.deepEqual(prompts, [])
    assert.equal(audit[0].source, 'official-only-tier', '来源不能记成 stored-grant')
  })

  await asyncStep('⑧ 官方档放行到授权面，不是自动 granted（默认 deny 铁律没被分档架空）', async () => {
    for (const permission of OfficialOnlyPermissions) {
      const { broker, prompts, written } = createBroker(BundledOfficialTrust)
      assert.equal((await ask(broker, permission)).status, 'granted')
      assert.equal(prompts.length, 1, `${permission} 对官方件仍须过一次用户授权`)
      assert.deepEqual(written, [['acme.demo', permission]])
    }
    // 官方件被用户点了「拒绝」照样是 denied：分档只决定「能不能问」，不决定答案。
    const refusing = new DesktopModPermissionBroker({
      grants: { isGranted: () => false, grant: async () => {} },
      prompt: { requestGrant: async () => false },
      resolveTrust: () => BundledOfficialTrust,
    })
    assert.equal((await ask(refusing, 'fs:write')).status, 'denied')
  })

  await asyncStep('⑧ 社区可申请位机制不动：仍是默认 deny → 弹框 → 记住', async () => {
    for (const trust of communityTrusts)
      for (const permission of CommunityRequestablePermissions) {
        const { broker, prompts, written } = createBroker(trust)
        assert.equal((await ask(broker, permission)).status, 'granted')
        assert.equal(prompts.length, 1, `${permission} @ ${trust} 必须照旧问用户`)
        assert.deepEqual(written, [['acme.demo', permission]])
      }
  })

  step('⑧ 信任级只从激活态回查取，不读调用方自填的 details', () => {
    const brokerSource = readSource('apps/desktop/src/main/kernel/ModPermissionBroker.ts')
    const code = brokerSource.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    assert.ok(
      /this\.ports\.resolveTrust\(modId\)/u.test(code),
      '分档必须拿宿主认定的调用方身份去回查信任级'
    )
    // `details` 属于 KernelModulePermissionRequest —— 模块侧可原样透传。读它判档 =
    // 社区 mod 自称 bundled-official 就能拿到 process:exec。
    assert.ok(
      !/details[\s\S]{0,20}\.trust|trust[^\n]*details/u.test(code),
      'broker 不许从 details 里取信任级：那是调用方自己填的字段，可伪造'
    )
    assert.ok(
      code.indexOf('isOfficialOnlyPermission(') < code.indexOf('this.ports.grants.isGranted('),
      '分档执法必须排在查账本与弹框之前'
    )
  })

  step('⑧ 装配层把信任级绑到激活态报告，不给第二个信任级来源', () => {
    const compositionSource = readSource('apps/desktop/src/main/bootstrap/Composition.ts')
    assert.ok(
      /resolveTrust: \(modId\) =>\s*modServiceRef\?\.resolveShellCapabilityOrigin\(modId\)\?\.trust \?\? null,/u.test(
        compositionSource
      ),
      '装配层必须把 resolveTrust 绑到 modService 的激活态回查'
    )
    assert.ok(
      /modServiceRef = modService/u.test(compositionSource),
      '延迟解引用的闭包必须真的被赋值，否则信任级永远是 null'
    )
  })
}

console.log(`OK: shellSlotBrokerWiring 探针全绿，共 ${assertions} 个断言点。`)
