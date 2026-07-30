#!/usr/bin/env bun
// 用途：唯一 mod 安装器的构造级探针（签名门 / 版本化寻址 / 回滚 / 两段式卸载 / 闭集开放化），零 Electron 全注入。
//
// 覆盖蓝图 §8.4 收敛表第三行「唯一安装器」的接线契约：
//   ① marketplace-signed 有效签名 → 装得进、进得了清单、无隔离；
//   ② marketplace-signed 缺签名 → 拒装并给可读 SECURITY 诊断（不静默降级）；
//   ③ 装后被篡改 → list 期复验隔离（不静默丢弃，记账可读回）；
//   ④ 版本化寻址：装 v1 再装 v2，活跃版本=v2、可回滚版本=v1，两版本目录并存；
//   ⑤ 回滚：切回 v1，v2 降为可再回滚档；
//   ⑥ 两段式卸载：clearData=false 保留盘上产物、=true 才删（永不静默硬删）；
//   ⑦ local-dev 原地登记不设签名门；
//   ⑧ 闭集开放化：新 id 过开放门、随包旧 7 id 仍逐一可解析。
import assert from 'node:assert/strict'
import { createPrivateKey, createPublicKey, sign as signBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'

import { DesktopAgentModPackStore } from '../../apps/desktop/src/main/storage/kernel/AgentModPackStore.ts'
import {
  canonicalizeModSignaturePayload,
  computeModArtifactDigest,
  ModSignatureFileName,
} from '../../apps/desktop/src/main/storage/kernel/ModSignature.ts'
import {
  BundledAppResourcePluginIdList,
  isAppResourcePluginId,
  isBundledAppResourcePluginId,
} from '../../apps/desktop/src/shared/constants/appResourcePlugins.ts'

const SIGNING_KEY_PATH = join(import.meta.dir, '..', 'tools', '.invite-signing-key.pem')
const KEY_ID = 'velaros-mod-signing-v1'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

function makeStore() {
  const root = mkdtempSync(join(tmpdir(), 'mod-installer-probe-'))
  const modsDir = join(root, 'mods')
  const store = new DesktopAgentModPackStore(modsDir, join(modsDir, 'mod-registry.json'))
  return { root, modsDir, store }
}

/** 写一份最小 velaros.mod.json（module 节 + agent 节只需 trust；store 不解析全九轴）。 */
function writePack(dir, { id, version, trust, extraFile }) {
  mkdirSync(dir, { recursive: true })
  const envelope = {
    module: { id, version, apiVersion: 1 },
    agent: { id, version, manifestSchemaVersion: 1, engines: { velaros: '*' }, trust },
  }
  writeFileSync(join(dir, 'velaros.mod.json'), JSON.stringify(envelope, null, 2))
  if (extraFile) writeFileSync(join(dir, extraFile.name), extraFile.content)
}

/** 递归读 pack 文件（相对 POSIX 路径 + 字节），供摘要计算——与 store/signMod 同一算法。 */
function readEntries(dir) {
  const entries = []
  const walk = (current) => {
    for (const dirent of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, dirent.name)
      if (dirent.isDirectory()) walk(abs)
      else if (dirent.isFile()) entries.push({ path: relative(dir, abs).split(sep).join('/'), bytes: readFileSync(abs) })
    }
  }
  walk(dir)
  return entries
}

const privateKey = createPrivateKey(readFileSync(SIGNING_KEY_PATH, 'utf8'))
const publicKeySpki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64')

/** 用可信私钥给 pack 目录签名（写 sidecar）。 */
function signPack(dir, { id, version }) {
  const digest = computeModArtifactDigest(readEntries(dir))
  const payload = { modId: id, version, artifactDigest: digest }
  const signature = signBytes(null, Buffer.from(canonicalizeModSignaturePayload(payload), 'utf8'), privateKey).toString('base64url')
  writeFileSync(
    join(dir, ModSignatureFileName),
    JSON.stringify({ payload, attestation: { algorithm: 'ed25519', keyId: KEY_ID, publicKeySpki, signature } }, null, 2)
  )
}

console.log('modInstaller: 唯一 mod 安装器构造级探针')

// ── ① 有效签名装得进 ─────────────────────────────────────────────────────────
{
  const { root, store } = makeStore()
  const staging = join(root, 'staging-signed')
  writePack(staging, { id: 'probe.signed', version: '1.0.0', trust: 'marketplace-signed' })
  signPack(staging, { id: 'probe.signed', version: '1.0.0' })
  const record = await store.installStagedPack(staging)
  const list = await store.list()
  const quarantineSize = store.listQuarantine().size
  step('marketplace-signed 有效签名 → 装后 record 版本 / 信任级正确', () => {
    assert.equal(record.id, 'probe.signed')
    assert.equal(record.version, '1.0.0')
    assert.equal(record.trust, 'marketplace-signed')
  })
  step('装后进得了清单且无隔离', () => {
    assert.ok(list.find((entry) => entry.id === 'probe.signed'), '签名 pack 应出现在清单')
    assert.equal(quarantineSize, 0, '有效签名不应被隔离')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ② 缺签名的 marketplace-signed → 拒装 + 可读诊断 ──────────────────────────
{
  const { root, store } = makeStore()
  const staging = join(root, 'staging-unsigned')
  writePack(staging, { id: 'probe.unsigned', version: '1.0.0', trust: 'marketplace-signed' })
  let error
  try {
    await store.installStagedPack(staging)
  } catch (caught) {
    error = caught
  }
  step('marketplace-signed 缺签名 → 抛 SECURITY 拒装 + 可读诊断', () => {
    assert.ok(error, '缺签名应拒装')
    assert.match(String(error.message), /marketplace-signed|验签|签名/u, '诊断应可读指向签名')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ③ 装后被篡改 → list 期隔离（不静默丢弃） ─────────────────────────────────
{
  const { root, store } = makeStore()
  const staging = join(root, 'staging-tamper')
  writePack(staging, { id: 'probe.tamper', version: '1.0.0', trust: 'marketplace-signed', extraFile: { name: 'payload.txt', content: 'original' } })
  signPack(staging, { id: 'probe.tamper', version: '1.0.0' })
  const record = await store.installStagedPack(staging)
  writeFileSync(join(record.specifier, 'payload.txt'), 'tampered')
  const list = await store.list()
  const reason = store.listQuarantine().get('probe.tamper')
  step('装后篡改 → 排除出清单', () => {
    assert.ok(!list.find((entry) => entry.id === 'probe.tamper'), '被篡改 pack 不该留在可加载清单')
  })
  step('隔离记账可读回（非静默）', () => {
    assert.ok(reason && reason.length > 0, '应登记可读隔离原因')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ④⑤ 版本化寻址 + 回滚 ─────────────────────────────────────────────────────
{
  const { root, modsDir, store } = makeStore()
  for (const version of ['1.0.0', '2.0.0']) {
    const staging = join(root, `staging-${version}`)
    writePack(staging, { id: 'probe.ver', version, trust: 'marketplace-signed' })
    signPack(staging, { id: 'probe.ver', version })
    await store.installStagedPack(staging)
  }
  const afterV2 = (await store.list()).find((entry) => entry.id === 'probe.ver')
  step('装 v2 后活跃版本=2.0.0 且可回滚版本=1.0.0', () => {
    assert.equal(afterV2.version, '2.0.0')
    assert.equal(afterV2.previousVersion, '1.0.0')
  })
  step('两版本目录并存（版本化寻址落盘）', () => {
    assert.ok(existsSync(join(modsDir, 'probe.ver', '1.0.0', 'velaros.mod.json')))
    assert.ok(existsSync(join(modsDir, 'probe.ver', '2.0.0', 'velaros.mod.json')))
  })
  const rolledBack = await store.rollback('probe.ver')
  const afterRollback = (await store.list()).find((entry) => entry.id === 'probe.ver')
  step('回滚 → 活跃版本切回 1.0.0，v2 降为可再回滚档', () => {
    assert.equal(rolledBack.version, '1.0.0')
    assert.equal(rolledBack.previousVersion, '2.0.0')
  })
  step('回滚后 list 活跃寻址到 1.0.0 目录', () => {
    assert.equal(afterRollback.version, '1.0.0')
    assert.equal(afterRollback.specifier, join(modsDir, 'probe.ver', '1.0.0'))
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑥ 两段式卸载：保数据 vs 清数据 ──────────────────────────────────────────
{
  const { root, modsDir, store } = makeStore()
  const staging = join(root, 'staging-uninstall')
  writePack(staging, { id: 'probe.uninstall', version: '1.0.0', trust: 'marketplace-signed' })
  signPack(staging, { id: 'probe.uninstall', version: '1.0.0' })
  await store.installStagedPack(staging)

  const preserved = await store.uninstall('probe.uninstall', { clearData: false })
  const dirAfterPreserve = existsSync(join(modsDir, 'probe.uninstall'))
  const listedAfterPreserve = (await store.list()).some((entry) => entry.id === 'probe.uninstall')
  step('卸载(clearData=false) → 解除登记但保留盘上产物（§3.7 保数据）', () => {
    assert.equal(preserved.preserved, true)
    assert.ok(dirAfterPreserve, '默认卸载应保留产物目录')
    assert.ok(!listedAfterPreserve, '解除登记后不再出现在清单')
  })

  await store.installStagedPack(staging)
  const cleared = await store.uninstall('probe.uninstall', { clearData: true })
  const dirAfterClear = existsSync(join(modsDir, 'probe.uninstall'))
  step('卸载(clearData=true) → 删除盘上产物', () => {
    assert.equal(cleared.preserved, false)
    assert.ok(!dirAfterClear, '显式清数据应删除产物目录')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑦ local-dev 原地登记不设签名门 ──────────────────────────────────────────
{
  const { root, store } = makeStore()
  const external = join(root, 'external-localdev')
  writePack(external, { id: 'probe.localdev', version: '0.1.0', trust: 'local-dev' })
  const record = await store.installFromDirectory(external)
  const listed = (await store.list()).some((entry) => entry.id === 'probe.localdev')
  step('local-dev 目录无签名也可原地登记并进清单', () => {
    assert.equal(record.id, 'probe.localdev')
    assert.equal(record.trust, 'local-dev')
    assert.ok(listed, 'local-dev pack 应出现在清单')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑧ 闭集开放化：新 id 过门 + 旧 7 id 仍可解析 ─────────────────────────────
step('新插件 id 过开放形态门，非法形态拒', () => {
  assert.ok(isAppResourcePluginId('some-new-marketplace-plugin'))
  assert.ok(isAppResourcePluginId('vendor_tool2'))
  assert.ok(!isAppResourcePluginId('Bad Id!'), '非法形态应拒')
  assert.ok(!isAppResourcePluginId(''), '空 id 应拒')
})
step('随包旧 7 id 全部仍可解析（开放门 + 已知子集成员）', () => {
  assert.equal(BundledAppResourcePluginIdList.length, 7)
  for (const id of BundledAppResourcePluginIdList) {
    assert.ok(isAppResourcePluginId(id), `${id} 应过开放门`)
    assert.ok(isBundledAppResourcePluginId(id), `${id} 应是随包已知子集成员`)
  }
})
step('新 id 不冒充随包已知子集', () => {
  assert.ok(!isBundledAppResourcePluginId('some-new-marketplace-plugin'))
})

console.log(`\nmodInstaller: 全部 ${assertions} 项断言通过。`)
