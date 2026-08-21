import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { VelarosModManifestFileName } from '@velaros-ai/agent/protocol'

import { stageModMarketPack } from '../../../../../apps/desktop/src/main/storage/kernel/ModMarketStaging'

void describe('市场 Skill 必填空间声明', () => {
  void test('缺 spaces 拒绝暂存；合法声明原样进入 Mod manifest', async () => {
    const stagingRoot = mkdtempSync(join(tmpdir(), 'velaros-market-skill-spaces-'))
    const baseInput = {
      stagingRoot,
      modId: 'market.skill.scope-probe',
      version: '1.0.0',
      displayName: 'Scope probe',
      description: '',
      axis: 'skills' as const,
      entryKey: 'scope-probe',
    }

    try {
      await assert.rejects(
        stageModMarketPack({ ...baseInput, body: '---\nname: Missing\n---\n# Missing\n' }),
        /缺少必填的 spaces 声明/u
      )

      const packDirectory = await stageModMarketPack({
        ...baseInput,
        body: '---\nname: Scoped\nspaces: [system, project]\n---\n# Scoped\n',
      })
      const envelope = JSON.parse(
        readFileSync(join(packDirectory, VelarosModManifestFileName), 'utf8')
      ) as {
        agent: { contributes: { skills: Array<{ spaces: string[] }> } }
      }
      assert.deepEqual(envelope.agent.contributes.skills[0]?.spaces, ['system', 'project'])
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true })
    }
  })
})
