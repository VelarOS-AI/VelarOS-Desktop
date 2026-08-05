/**
 * 「删除会话」必须删干净（S1）。
 *
 * 成员容器之外，同一个 chat 根下还有两个按 sessionId 平铺的平行分区：影子会话账本
 * `ledger/<id>.jsonl` + `<id>.mirror.json`（全量转录），执行观测账本
 * `execution-spans/<id>.jsonl` + `<id>.prompts.jsonl`（每一轮送给模型的完整上下文全文）。
 * 只 rm 成员容器 = 界面干净、磁盘留全文，且这两个分区没有任何 GC。
 *
 * 本电池钉死两件事：删除覆盖全部分区；启动扫描只清孤儿、不误伤活会话。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { deriveSidecarPath } from '../../../../../apps/desktop/src/main/chat/ledger'
import { ChatStateStore } from '../../../../../apps/desktop/src/main/storage/chat/StateStore'
import { storagePathService } from '../../../../../apps/desktop/src/main/storage/core/PathService'

/** 一个会话的四个旁分区文件；顺带把成员容器建出来（活会话的判据是它在不在）。 */
function seedSession(sessionId: string, options: { withMemberDirectory: boolean }): string[] {
  if (options.withMemberDirectory) {
    mkdirSync(storagePathService.getMemberSessionPath(sessionId), { recursive: true })
  }
  const ledgerPath = storagePathService.getChatLedgerPath(sessionId)
  const paths = [
    ledgerPath,
    deriveSidecarPath(ledgerPath),
    storagePathService.getExecutionSpanLedgerPath(sessionId),
    storagePathService.getPromptAuditLedgerPath(sessionId),
  ]
  for (const path of paths) {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '{"secret":"用户删掉的那条对话全文"}\n', 'utf-8')
  }
  return paths
}

void test('删除会话连影子账本与 prompt 审计一起删，不碰其它会话（S1）', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-session-delete-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = new ChatStateStore()

  try {
    const doomed = seedSession('session-doomed', { withMemberDirectory: true })
    const bystander = seedSession('session-bystander', { withMemberDirectory: true })

    await store.deleteSession('session-doomed')

    for (const path of doomed) {
      assert.equal(existsSync(path), false, `旁分区未被删除：${path}`)
    }
    assert.equal(existsSync(storagePathService.getMemberSessionPath('session-doomed')), false)
    for (const path of bystander) {
      assert.ok(existsSync(path), `误删了别的会话的旁分区：${path}`)
    }
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('启动扫描清掉成员目录已消失的孤儿旁分区，活会话原样保留（S1）', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-session-orphan-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = new ChatStateStore()

  try {
    // 活会话：只有成员目录、还没保存过 manifest（新建会话的真实形态）。判据必须是目录在不在，
    // 用「有没有 manifest」当判据会把这种会话的账本当孤儿删掉。
    const live = seedSession('session-live', { withMemberDirectory: true })
    const orphan = seedSession('session-orphan', { withMemberDirectory: false })

    const removed = await store.purgeOrphanSidePartitions()

    assert.equal(removed, orphan.length)
    for (const path of orphan) {
      assert.equal(existsSync(path), false, `孤儿旁分区没被清掉：${path}`)
    }
    for (const path of live) {
      assert.ok(existsSync(path), `活会话（无 manifest）的旁分区被误删：${path}`)
    }

    // 幂等：再扫一次没有可删的了。
    assert.equal(await store.purgeOrphanSidePartitions(), 0)
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})
