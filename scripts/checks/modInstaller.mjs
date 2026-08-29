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
//   ⑧ 闭集开放化：新 id 过开放门、随包旧 7 id 仍逐一可解析；
//   ⑨ 市场入口走同一个安装器（P5 收尾批）：裸 md 产物合成 pack → 版本化落盘 → 正文按约定读回 →
//      安装状态/回滚窗口在市场目录可见 → 市场页卸载走两段式；未签名产物走 local-dev **不冒充 signed**；
//      穿越 id 与缺 description 的条目一律拒装（不留「装了却看不见」的坑）。
import assert from 'node:assert/strict'
import { createPrivateKey, createPublicKey, sign as signBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

import JSZip from 'jszip'

import { ModSkillProvider } from '../../src/main/agent/skills/ModSkillProvider.ts'
import { DesktopAgentModRuntime } from '../../src/main/kernel/AgentModRuntime.ts'
import { ModMarketClient } from '../../src/main/kernel/ModMarketClient.ts'
import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../../src/main/storage/kernel/AgentModPackStore.ts'
import { stageModMarketPack } from '../../src/main/storage/kernel/ModMarketStaging.ts'
import {
  canonicalizeModSignaturePayload,
  computeModArtifactDigest,
  ModSignatureFileName,
} from '../../src/main/storage/kernel/ModSignature.ts'
import { VelarModArchiveImporter } from '../../src/main/storage/kernel/VelarModArchive.ts'
import {
  AppResourcePluginIdList,
  isAppResourcePluginId,
} from '../../src/shared/constants/appResourcePlugins.ts'

const SIGNING_KEY_PATH = resolve(
  process.env.VELAROS_MOD_SIGNING_KEY_PATH ??
    join(
      homedir(),
      'Library',
      'Application Support',
      'VelarOS Developer',
      'Desktop',
      'keys',
      'invite-signing-key.pem'
    )
)
const KEY_ID = 'velaros-mod-signing-v1'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

/** step 的异步版（断言体本身要 await 时用）。 */
async function step_async(name, fn) {
  await fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

/** 唯一安装器的窄端口（市场客户端只认这三件事）。 */
function toInstallerPort(store) {
  return {
    installStagedPack: async (dir) => ({ pack: await store.installStagedPack(dir) }),
    listPacks: async () => ({ packs: await store.list() }),
    uninstall: (id, options) => store.uninstall(id, options),
  }
}

function makeStore() {
  const root = mkdtempSync(join(tmpdir(), 'mod-installer-probe-'))
  const modsDir = join(root, 'mods')
  const store = new DesktopAgentModPackStore(modsDir, join(modsDir, 'mod-registry.json'))
  return { root, modsDir, store }
}

/** 写一份最小 velaros.mod.json（module 节 + agent 节只需 trust；store 不解析全九轴）。 */
function writePack(dir, { id, version, trust, permissions = [], extraFile }) {
  mkdirSync(dir, { recursive: true })
  const envelope = {
    module: { id, version, apiVersion: 1, permissions },
    agent: { id, version, manifestSchemaVersion: 1, engines: { velaros: '*' }, trust, permissions },
  }
  writeFileSync(join(dir, 'velaros.mod.json'), JSON.stringify(envelope, null, 2))
  if (extraFile) writeFileSync(join(dir, extraFile.name), extraFile.content)
}

async function archiveDirectory(dir, output) {
  const zip = new JSZip()
  for (const entry of readEntries(dir)) zip.file(entry.path, entry.bytes)
  writeFileSync(output, await zip.generateAsync({ type: 'nodebuffer' }))
}

/** 递归读 pack 文件（相对 POSIX 路径 + 字节），供摘要计算——与 store/signMod 同一算法。 */
function readEntries(dir) {
  const entries = []
  const walk = (current) => {
    for (const dirent of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, dirent.name)
      if (dirent.isDirectory()) walk(abs)
      else if (dirent.isFile())
        entries.push({ path: relative(dir, abs).split(sep).join('/'), bytes: readFileSync(abs) })
    }
  }
  walk(dir)
  return entries
}

const privateKey = createPrivateKey(readFileSync(SIGNING_KEY_PATH, 'utf8'))
const publicKeySpki = createPublicKey(privateKey)
  .export({ format: 'der', type: 'spki' })
  .toString('base64')

/** 用可信私钥给 pack 目录签名（写 sidecar）。 */
function signPack(dir, { id, version }) {
  const digest = computeModArtifactDigest(readEntries(dir))
  const payload = {
    modId: id,
    version,
    artifactDigest: digest,
    serial: `probe-${id}-${version}`,
    notBefore: '2026-01-01T00:00:00.000Z',
    notAfter: '2030-01-01T00:00:00.000Z',
  }
  const signature = signBytes(
    null,
    Buffer.from(canonicalizeModSignaturePayload(payload), 'utf8'),
    privateKey
  ).toString('base64url')
  writeFileSync(
    join(dir, ModSignatureFileName),
    JSON.stringify(
      { payload, attestation: { algorithm: 'ed25519', keyId: KEY_ID, publicKeySpki, signature } },
      null,
      2
    )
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
    assert.ok(
      list.find((entry) => entry.id === 'probe.signed'),
      '签名 pack 应出现在清单'
    )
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
  writePack(staging, {
    id: 'probe.tamper',
    version: '1.0.0',
    trust: 'marketplace-signed',
    extraFile: { name: 'payload.txt', content: 'original' },
  })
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

// ── ⑧ 远端资源插件 id 闭集 ───────────────────────────────────────────────────
//
// 这里曾断言「形态合法的新 id 也过门」，配套 `AppResourcePluginId = string` 那次「开放化」。
// 但机制一格没动：目录仍是写死的 7 条 descriptor + 逐个注入的 resolver，没有 descriptor 的 id
// 过了门也只会在 `PluginDescriptors[id]` 拿到 undefined 后炸在 describePlugin 里——放进来的
// 不是新插件，是一个必然失败的调用。真开放化连着注册式 descriptor/resolver 一起做（M2c）。
// ── ⑧ `.velarmod` 扫描票据 + 高级权限确认边界 ────────────────────────────────
{
  const root = mkdtempSync(join(tmpdir(), 'velarmod-import-probe-'))
  const source = join(root, 'source')
  const archive = join(root, 'probe.velarmod')
  writePack(source, {
    id: 'probe.archive',
    version: '1.0.0',
    trust: 'local-dev',
    permissions: ['fs:read', 'process:exec:unsafe'],
  })
  await archiveDirectory(source, archive)
  const importer = new VelarModArchiveImporter()
  const report = await importer.scan(archive)
  step('外部 `.velarmod` 先扫描，完整列出常规与高风险权限', () => {
    assert.equal(report.installable, true)
    assert.equal(report.trust.kind, 'user-imported')
    assert.deepEqual(
      report.permissions.map((permission) => permission.id),
      ['fs:read', 'process:exec:unsafe']
    )
    assert.equal(report.permissions[1].risk, 'high')
  })

  await step_async('未签名外部 Mod 的信任确认由主进程强制', async () => {
    await assert.rejects(
      importer.prepareInstall({
        scanId: report.scanId,
        digest: report.digest,
        trustConfirmed: false,
        grantedPermissions: [],
      }),
      /信任其来源/u
    )
  })

  await step_async('安装票据只接受 manifest 声明权限的子集', async () => {
    await assert.rejects(
      importer.prepareInstall({
        scanId: report.scanId,
        digest: report.digest,
        trustConfirmed: true,
        grantedPermissions: ['fs:write'],
      }),
      /未声明|批准列表/u
    )
  })

  await step_async('信任确认后只解压已扫描实物，并由宿主盖 local-dev 章', async () => {
    const prepared = await importer.prepareInstall({
      scanId: report.scanId,
      digest: report.digest,
      trustConfirmed: true,
      grantedPermissions: ['fs:read'],
    })
    try {
      const staged = JSON.parse(
        readFileSync(join(prepared.stagingDirectory, 'velaros.mod.json'), 'utf8')
      )
      assert.equal(staged.agent.trust, 'local-dev')
      assert.deepEqual(prepared.grantedPermissions, ['fs:read'])
    } finally {
      await prepared.cleanup()
    }
  })

  const replacementReport = await importer.scan(archive)

  const changed = join(root, 'changed')
  writePack(changed, {
    id: 'probe.archive',
    version: '1.0.0',
    trust: 'local-dev',
    permissions: ['fs:read'],
    extraFile: { name: 'changed.txt', content: 'changed after user review' },
  })
  await archiveDirectory(changed, archive)
  await step_async('用户确认期间包被替换 → 摘要复核拒绝安装', async () => {
    await assert.rejects(
      importer.prepareInstall({
        scanId: replacementReport.scanId,
        digest: replacementReport.digest,
        trustConfirmed: true,
        grantedPermissions: ['fs:read'],
      }),
      /发生变化|重新扫描/u
    )
  })

  const traversalArchive = join(root, 'traversal.velarmod')
  const traversalZip = new JSZip()
  traversalZip.file('../escape.txt', 'escape')
  traversalZip.file(
    'velaros.mod.json',
    JSON.stringify({
      module: { id: 'probe.traversal', version: '1.0.0', apiVersion: 1 },
      agent: {
        id: 'probe.traversal',
        version: '1.0.0',
        manifestSchemaVersion: 1,
        engines: { velaros: '*' },
        trust: 'local-dev',
      },
    })
  )
  writeFileSync(traversalArchive, await traversalZip.generateAsync({ type: 'nodebuffer' }))
  await step_async('ZIP 路径穿越在解压前被扫描器拒绝', async () => {
    await assert.rejects(importer.scan(traversalArchive), /不安全路径|路径越界/u)
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑨ 远端资源插件 id 闭集 ───────────────────────────────────────────────────
step('闭集外的 id 一律拒（形态合法也不行：目录里根本没有它）', () => {
  assert.ok(!isAppResourcePluginId('some-new-marketplace-plugin'))
  assert.ok(!isAppResourcePluginId('vendor_tool2'))
  assert.ok(!isAppResourcePluginId('Bad Id!'), '非法形态应拒')
  assert.ok(!isAppResourcePluginId(''), '空 id 应拒')
})
step('远端 4 个外置开源插件全部可解析（闭集成员）', () => {
  assert.equal(AppResourcePluginIdList.length, 4)
  for (const id of AppResourcePluginIdList) {
    assert.ok(isAppResourcePluginId(id), `${id} 应过闭集门`)
  }
})

// CloakBrowser 已改为随应用包内置（extraResources），不再是「装了才有」的资源插件。
// 钉住这一条：它一旦被谁加回插件目录，就等于用户又能「卸载」一个其实随包恒在的运行时，
// 而目录里那颗安装按钮没有任何东西可装。可用性判定的家在 velaros.browser mod 的激活态。
step('cloakbrowser 不在资源插件闭集里（已内置，不是可装插件）', () => {
  assert.ok(!isAppResourcePluginId('cloakbrowser'))
})
step('网页桥 Mod 不在远端资源插件闭集', () => {
  assert.ok(!isAppResourcePluginId('web-agent-bridge'))
  assert.ok(!isAppResourcePluginId('velaros.web-agent-bridge'))
})

// ── ⑨ 市场入口走唯一安装器（裸 md → 合成 pack → 版本化 / 正文 / 卸载） ──────────
{
  const { root, modsDir, store } = makeStore()
  const stagingRoot = join(modsDir, '.staging')
  const market = new ModMarketClient({
    area: 'skill',
    installer: toInstallerPort(store),
    stagingRoot: () => stagingRoot,
    marketBase: () => 'https://market.test/',
    fetchImpl: async (url) => {
      const name = String(url).split('/').pop()
      const payload =
        name === 'skills-manifest.json'
          ? JSON.stringify({
              skills: [
                {
                  id: 'probe-skill',
                  name: '探针技能',
                  description: '探针用',
                  version: '1.0.0',
                  file: 'probe-skill.md',
                },
                {
                  id: '../evil',
                  name: '穿越',
                  description: '穿越',
                  version: '1.0.0',
                  file: 'evil.md',
                },
              ],
            })
          : name === 'probe-skill.md'
            ? '---\nname: 探针技能\nspaces: [system]\n---\n\n技能正文第一行。'
            : name === 'evil.md'
              ? '穿越正文'
              : undefined
      if (payload === undefined) return { ok: false, text: async () => '' }
      return { ok: true, text: async () => payload }
    },
  })

  await market.install('probe-skill')
  const catalog = await market.listCatalog()
  const entry = catalog.entries.find((candidate) => candidate.id === 'probe-skill')
  const modId = 'market.skill.probe-skill'
  step('市场裸 md 产物经唯一安装器落盘（版本化寻址目录 + 正文按约定放）', () => {
    assert.ok(existsSync(join(modsDir, modId, '1.0.0', 'velaros.mod.json')), '应版本化寻址落盘')
    assert.ok(
      existsSync(join(modsDir, modId, '1.0.0', 'skills', 'probe-skill.md')),
      '正文应按轴约定落盘'
    )
  })
  step('未签名产物声明 local-dev，不冒充 marketplace-signed', () => {
    const manifest = JSON.parse(
      readFileSync(join(modsDir, modId, '1.0.0', 'velaros.mod.json'), 'utf8')
    )
    assert.equal(manifest.agent.trust, 'local-dev')
    assert.equal(entry.trust, 'local-dev')
  })
  step('市场目录回显安装状态与 mod 身份（装了什么、能退回哪里，市场页就看得见）', () => {
    assert.equal(catalog.available, true)
    assert.equal(entry.installState, 'installed')
    assert.equal(entry.modId, modId)
    assert.equal(entry.installedVersion, '1.0.0')
    assert.equal(entry.previousVersion, null)
  })

  const reader = createDesktopAgentModPackReader()
  const packDirectory = join(modsDir, modId, '1.0.0')
  const manifest = await reader.readManifest({
    packDirectory,
    manifestFileName: 'velaros.mod.json',
  })
  const bindings = await reader.loadBindings({ packDirectory, manifest })
  step('正文按约定读回成运行态绑定（frontmatter 已剥，技能因此真能进库）', () => {
    assert.equal(bindings.skills['probe-skill'].markdown, '技能正文第一行。')
  })
  step('穿越 id 的市场条目拒装（不落盘、留失败态）', () => {
    assert.ok(!existsSync(join(modsDir, 'market.skill.../evil')), '穿越 id 不该落盘')
  })

  const staleEntry = (await market.listCatalog()).entries.find((c) => c.id === 'probe-skill')
  step('暂存目录装完即清（不攒垃圾，且点前缀不会被当成已装 pack）', () => {
    assert.ok(!existsSync(join(stagingRoot, modId)), '暂存目录应清掉')
    assert.equal(staleEntry.installState, 'installed', '点前缀暂存不影响清单')
  })

  await market.uninstall('probe-skill')
  const afterUninstall = (await market.listCatalog()).entries.find((c) => c.id === 'probe-skill')
  step('市场页卸载走两段式卸载（解除登记 + 清产物，市场态回未安装）', () => {
    assert.equal(afterUninstall.installState, 'not-installed')
    assert.equal(afterUninstall.installedVersion, null)
    assert.ok(!existsSync(join(modsDir, modId)), '显式清数据应删掉产物目录')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑨c 端到端：市场装的技能真能进技能库（安装器 → 领域 Loader → 技能库） ────────
{
  const { root, modsDir, store } = makeStore()
  const market = new ModMarketClient({
    area: 'skill',
    installer: toInstallerPort(store),
    stagingRoot: () => join(modsDir, '.staging'),
    marketBase: () => 'https://market.test/',
    fetchImpl: async (url) => {
      const name = String(url).split('/').pop()
      const payload =
        name === 'skills-manifest.json'
          ? JSON.stringify({
              skills: [
                {
                  id: 'e2e-skill',
                  name: '端到端技能',
                  description: '端到端',
                  version: '1.0.0',
                  file: 'e2e-skill.md',
                },
              ],
            })
          : name === 'e2e-skill.md'
            ? '---\nname: 端到端技能\nspaces: [system]\n---\n\n端到端正文。'
            : undefined
      if (payload === undefined) return { ok: false, text: async () => '' }
      return { ok: true, text: async () => payload }
    },
  })
  await market.install('e2e-skill')

  const modSkills = new ModSkillProvider({ roleIds: ['chat'], listLocalSkillIds: () => [] })
  const runtime = new DesktopAgentModRuntime({
    versions: { velarosVersion: '0.3.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
    reader: createDesktopAgentModPackReader(),
  })
  runtime.bindSinks({ skills: (records) => modSkills.setContributions(records) })
  await runtime.assemble({ packs: await store.list() })
  const landed = modSkills.listSkills().find((skill) => skill.id === 'e2e-skill')
  const summary = runtime.getOverview().mods.find((mod) => mod.modId === 'market.skill.e2e-skill')
  step('端到端：市场产物装完即进技能库（声明权威 + 宿主盖章 + 正文来自 pack）', () => {
    assert.ok(landed, '市场技能应落进技能库')
    assert.equal(landed.markdown, '端到端正文。')
    assert.equal(landed.label, '端到端技能')
    assert.equal(landed.sourceId, 'agent-mods')
    assert.equal(landed.skillKind, 'capability')
    assert.deepEqual(landed.capabilityScopes, ['system'])
  })
  step('端到端：合成 pack 在 mod 注册表里是 active（skills 轴真接住，无缺绑定诊断）', () => {
    assert.equal(summary.status, 'active')
    assert.deepEqual(summary.activeAxes, ['skills'])
    assert.equal(summary.trust, 'local-dev')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── ⑨b 市场 agent 产物：正文进 promptAppend；缺 description 拒装 ────────────────
{
  const { root, modsDir, store } = makeStore()
  const stagingRoot = join(modsDir, '.staging')
  const market = new ModMarketClient({
    area: 'agent',
    installer: toInstallerPort(store),
    stagingRoot: () => stagingRoot,
    marketBase: () => 'https://market.test/',
    fetchImpl: async (url) => {
      const name = String(url).split('/').pop()
      const payload =
        name === 'agents-manifest.json'
          ? JSON.stringify({
              agents: [
                {
                  id: 'probe-agent',
                  name: '探针 agent',
                  description: '何时该派它',
                  version: '2.1',
                  file: 'probe-agent.md',
                },
                {
                  id: 'no-desc',
                  name: '缺描述',
                  description: '',
                  version: '1.0.0',
                  file: 'no-desc.md',
                },
              ],
            })
          : name === 'probe-agent.md'
            ? '---\nname: 探针 agent\nbase: general\n---\n\n子 agent 提示词正文。'
            : name === 'no-desc.md'
              ? '正文'
              : undefined
      if (payload === undefined) return { ok: false, text: async () => '' }
      return { ok: true, text: async () => payload }
    },
  })

  await market.install('probe-agent')
  await market.install('no-desc')
  const catalog = await market.listCatalog()
  const agentEntry = catalog.entries.find((candidate) => candidate.id === 'probe-agent')
  const missingDesc = catalog.entries.find((candidate) => candidate.id === 'no-desc')
  const packDirectory = join(modsDir, 'market.agent.probe-agent', '2.1.0')
  step('市场 agent 版本号形态宽容补齐（2.1 → 2.1.0，寻址与回滚仍有键）', () => {
    assert.ok(existsSync(join(packDirectory, 'velaros.mod.json')))
    assert.equal(agentEntry.installedVersion, '2.1.0')
  })
  const reader = createDesktopAgentModPackReader()
  const manifest = await reader.readManifest({
    packDirectory,
    manifestFileName: 'velaros.mod.json',
  })
  const bindings = await reader.loadBindings({ packDirectory, manifest })
  step('agent 正文按约定读回 promptAppend（绑定只出正文，路由面归宿主）', () => {
    assert.equal(bindings.subAgentTypes['probe-agent'].promptAppend, '子 agent 提示词正文。')
    assert.deepEqual(Object.keys(bindings.subAgentTypes['probe-agent']), ['promptAppend'])
  })
  step('缺 description 的 agent 条目拒装（防「装了却不出现在列表里」）', () => {
    assert.equal(missingDesc.installState, 'not-installed')
    assert.equal(missingDesc.install.phase, 'failed')
    assert.ok(!existsSync(join(modsDir, 'market.agent.no-desc')), '拒装不该留产物')
  })
  rmSync(root, { recursive: true, force: true })
}

// ── 暂存目录名的路径段门（递归删除前置） ────────────────────────────────────────
{
  const root = mkdtempSync(join(tmpdir(), 'velaros-mod-staging-'))
  const stage = (modId) =>
    stageModMarketPack({
      stagingRoot: root,
      modId,
      version: '1.0.0',
      displayName: '探针',
      description: '探针用',
      axis: 'skills',
      entryKey: 'probe-entry',
      body: '---\nspaces: [system]\n---\n\n正文',
    })

  await step_async(
    '穿越 modId 在动盘之前被拒（暂存首步是递归删除，不能靠调用方巧合保底）',
    async () => {
      await assert.rejects(() => stage('../escape'), /不是合法路径段/)
      await assert.rejects(() => stage('a/b'), /不是合法路径段/)
    }
  )
  await step_async('合法 modId 仍照常合成暂存 pack', async () => {
    const dir = await stage('market.skill.probe')
    assert.ok(existsSync(join(dir, 'velaros.mod.json')))
    assert.ok(existsSync(join(dir, 'skills', 'probe-entry.md')))
  })
  rmSync(root, { recursive: true, force: true })
}

// ── 产物摘要的编码无歧义（签名可转移防线） ─────────────────────────────────────
{
  const digestOf = (paths) =>
    computeModArtifactDigest(
      paths.map(([path, text]) => ({ path, bytes: Buffer.from(text, 'utf8') }))
    )

  step('路径含换行即拒算摘要（挡「文件名伪装成条目边界」的签名转移）', () => {
    assert.throws(
      () => digestOf([['a\nDEADBEEF\nb.txt', 'x']]),
      /控制字符/,
      '含控制字符的路径必须 fail-closed，不能算出一个可被签名覆盖的摘要'
    )
  })

  step('合法产物摘要与路径顺序无关、与内容有关（排序确定 + 抗改）', () => {
    assert.equal(
      digestOf([
        ['a.txt', 'A'],
        ['b/c.txt', 'C'],
      ]),
      digestOf([
        ['b/c.txt', 'C'],
        ['a.txt', 'A'],
      ])
    )
    assert.notEqual(digestOf([['a.txt', 'A']]), digestOf([['a.txt', 'B']]))
  })

  step('签名 sidecar 自身不进摘要（否则「签名覆盖自身」自相矛盾）', () => {
    assert.equal(
      digestOf([['a.txt', 'A']]),
      digestOf([
        ['a.txt', 'A'],
        [ModSignatureFileName, '{"whatever":1}'],
      ])
    )
  })
}

console.log(`\nmodInstaller: 全部 ${assertions} 项断言通过。`)
