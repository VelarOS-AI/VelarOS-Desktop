/**
 * @test-meta
 * title: 技能市场客户端
 * summary: 主进程 · 技能：manifest 拉取、安装状态合成、下载校验与失败恢复。
 * area: main
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { test } from 'bun:test'

import { SkillFileStore } from '../../../../main/agent/skills/SkillFileStore'
import { SkillMarketClient } from '../../../../main/agent/skills/SkillMarketClient'

const skillContent = `---
name: Demo Skill
description: demo desc
version: 1.2.0
---

# Demo body
`

async function withMarket<T>(
  fn: (args: {
    client: SkillMarketClient
    store: SkillFileStore
    marketDir: string
  }) => Promise<T>,
  options: { corruptChecksum?: boolean } = {}
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'velar-skill-market-'))
  const marketDir = join(root, 'market')
  const skillsDir = join(root, 'skills')
  await mkdir(marketDir, { recursive: true })
  await mkdir(skillsDir, { recursive: true })

  await writeFile(join(marketDir, 'demo-skill.md'), skillContent)
  const sha256 = options.corruptChecksum
    ? '0'.repeat(64)
    : createHash('sha256').update(skillContent, 'utf8').digest('hex')
  await writeFile(
    join(marketDir, 'skills-manifest.json'),
    JSON.stringify({
      skills: [
        {
          id: 'demo-skill',
          name: 'Demo Skill',
          description: 'demo desc',
          version: '1.2.0',
          file: 'demo-skill.md',
          sha256,
        },
      ],
    })
  )

  const store = new SkillFileStore({ skillsDir: () => skillsDir })
  const client = new SkillMarketClient({
    store,
    marketBase: () => pathToFileURL(marketDir).href,
  })

  try {
    return await fn({ client, store, marketDir })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('SkillMarketClient lists catalog with install state transitions', async () => {
  await withMarket(async ({ client, store }) => {
    const before = await client.listCatalog()
    assert.equal(before.entries.length, 1)
    assert.equal(before.entries[0]?.installState, 'not-installed')

    await client.install('demo-skill')
    assert.equal(store.get('demo-skill')?.name, 'Demo Skill')

    const after = await client.listCatalog()
    assert.equal(after.entries[0]?.installState, 'installed')
    assert.equal(after.entries[0]?.install, undefined)

    // 本地版本落后 → update-available
    store.saveContent(`---\nname: Demo Skill\nversion: 1.0.0\n---\n\nold body\n`, {
      id: 'demo-skill',
    })
    const stale = await client.listCatalog()
    assert.equal(stale.entries[0]?.installState, 'update-available')
  })
})

test('SkillMarketClient reports failed install on checksum mismatch', async () => {
  await withMarket(
    async ({ client, store }) => {
      await client.install('demo-skill')
      assert.equal(store.get('demo-skill'), null, 'must not install corrupted skill')

      const catalog = await client.listCatalog()
      assert.equal(catalog.entries[0]?.install?.phase, 'failed')
      assert.equal(catalog.entries[0]?.install?.error, 'skill-checksum-mismatch')
    },
    { corruptChecksum: true }
  )
})

test('SkillMarketClient surfaces manifest unavailability', async () => {
  const skillsDir = await mkdtemp(join(tmpdir(), 'velar-skill-none-'))
  try {
    const client = new SkillMarketClient({
      store: new SkillFileStore({ skillsDir: () => skillsDir }),
      marketBase: () => pathToFileURL(join(skillsDir, 'missing')).href,
    })
    await assert.rejects(() => client.listCatalog())
  } finally {
    await rm(skillsDir, { recursive: true, force: true })
  }
})
