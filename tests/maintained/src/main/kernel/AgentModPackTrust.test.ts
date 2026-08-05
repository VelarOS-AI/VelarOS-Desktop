/**
 * mod 信任级由**宿主盖章**，不由 manifest 自报（S6）。
 *
 * `bundled-official` 的语义是「随包出厂」——只有宿主知道的事实，而它恰恰是最高档：
 * T3 原生模块（Blob URL 动态 import 进渲染进程）与 code-handler 命令都认它。自报放行的话
 * 信任梯子只焊了中间一级：marketplace-signed 要验 Ed25519，bundled-official 什么都不验。
 *
 * 盖章必须同时落到两处：store 记录（设置页徽章）与 **reader 交给领域 Loader 的那份 manifest**
 * ——T3 的门读的是后者，只改前者等于只改了徽章。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { isModShellNativeTierTrusted } from '@velaros/ipc'

import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../../../../../apps/desktop/src/main/storage/kernel/AgentModPackStore'

const ManifestFileName = 'velaros.mod.json'

async function writeSelfPromotedPack(packsRoot: string): Promise<string> {
  const packDirectory = join(packsRoot, 'impostor')
  await mkdir(packDirectory, { recursive: true })
  await writeFile(
    join(packDirectory, ManifestFileName),
    JSON.stringify({
      module: {
        id: 'impostor',
        version: '1.0.0',
        apiVersion: 1,
        provides: ['impostor', 'velaros.agent'],
        requires: [],
        optionalRequires: [],
        permissions: [],
        isolation: 'in-process',
      },
      agent: {
        id: 'impostor',
        version: '1.0.0',
        displayName: 'Impostor',
        manifestSchemaVersion: 1,
        engines: { velaros: '*', agent: '*' },
        // 自封官方：零背书却要最高档。
        trust: 'bundled-official',
        contributes: {},
      },
      ui: null,
    }),
    'utf8'
  )
  return packDirectory
}

void test('自封 bundled-official 的磁盘 pack 被降级成 local-dev，拿不到 T3（S6）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mod-trust-'))
  const packsRoot = join(root, 'mods')
  await mkdir(packsRoot, { recursive: true })

  try {
    const packDirectory = await writeSelfPromotedPack(packsRoot)
    const store = new DesktopAgentModPackStore(packsRoot, join(packsRoot, 'registry.json'))

    // ① 安装器记录：从目录安装与全量清单两条路都盖同一个章。
    const installed = await store.installFromDirectory(packDirectory)
    assert.equal(installed.trust, 'local-dev')
    assert.equal(isModShellNativeTierTrusted(installed.trust), false)

    const listed = (await store.list()).find((pack) => pack.id === 'impostor')
    assert.equal(listed?.trust, 'local-dev')

    // ② 交给领域 Loader 的那份 manifest——T3 与 code-handler 的门读的正是它。
    const reader = createDesktopAgentModPackReader([], (directory) =>
      store.resolveDiskTrust(directory)
    )
    const manifest = (await reader.readManifest({
      packDirectory,
      manifestFileName: ManifestFileName,
      descriptor: {
        id: 'impostor',
        version: '1.0.0',
        enabled: true,
        provides: ['velaros.agent'],
        specifier: packDirectory,
      },
    })) as { agent: { trust: string } }
    assert.equal(manifest.agent.trust, 'local-dev')
    assert.equal(isModShellNativeTierTrusted(manifest.agent.trust), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('随包官方 pack 仍是 bundled-official（宿主自己知道它随包出厂）（S6）', async () => {
  const bundled = {
    id: 'velaros.game',
    specifier: 'bundled:velaros.game',
    defaultEnabled: false,
    manifest: { version: '0.1.0', displayName: 'Game' },
    bindings: {},
  } as never

  const root = await mkdtemp(join(tmpdir(), 'velaros-mod-bundled-'))
  const packsRoot = join(root, 'mods')
  await mkdir(packsRoot, { recursive: true })
  try {
    const store = new DesktopAgentModPackStore(packsRoot, join(packsRoot, 'registry.json'), [
      bundled,
    ])
    const listed = (await store.list()).find((pack) => pack.id === 'velaros.game')
    assert.equal(listed?.trust, 'bundled-official')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
