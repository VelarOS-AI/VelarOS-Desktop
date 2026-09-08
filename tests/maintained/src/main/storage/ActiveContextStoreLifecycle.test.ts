import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ActiveContextStore } from '../../../../../src/main/storage/chat/ActiveContextStore'
import { storagePathService } from '../../../../../src/main/storage/core/PathService'

async function fixture(run: (store: ActiveContextStore) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'velar-active-context-lifecycle-'))
  const previousRoot = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', root)
  try {
    await run(new ActiveContextStore())
  } finally {
    Reflect.set(storagePathService, 'resolvedDataRootDir', previousRoot)
    await rm(root, { recursive: true, force: true })
  }
}

function holdSave(store: ActiveContextStore) {
  const save = Reflect.get(store, 'saveArtifacts').bind(store)
  let release!: () => void
  let entered!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  Reflect.set(store, 'saveArtifacts', async (...args: unknown[]) => {
    entered()
    await gate
    return save(...args)
  })
  return { started, release: () => release() }
}

const requirement = (id: string) => ({ id, kind: 'requirement' as const, title: id, content: id })

test('删除封闭在途活动上下文写入，迟到目标不复活，独立新任务仍能写入', async () =>
  fixture(async (store) => {
    const hold = holdSave(store)
    const writing = store.upsert('deleted', requirement('late'))
    await hold.started
    const deleting = store.deleteSession('deleted')
    assert.deepEqual(await store.listActive('deleted'), [])
    hold.release()
    await assert.rejects(writing)
    await deleting
    await assert.rejects(store.upsert('deleted', requirement('later')))
    assert.deepEqual(await new ActiveContextStore().listActive('deleted'), [])
    await store.upsert('new-task', requirement('current'))
    assert.equal((await store.listActive('new-task'))[0].id, 'current')
  }))

test('同步退出保存换代后重新合并活动上下文，保留同步写入的最新目标', async () =>
  fixture(async (store) => {
    await store.upsert('live', requirement('existing'))
    const changes: string[][] = []
    store.subscribe((_sessionId, artifacts) => {
      changes.push(artifacts.map((artifact) => artifact.id))
    })
    const hold = holdSave(store)
    const writing = store.upsert('live', requirement('async'))
    await hold.started
    const existing = await store.listActive('live')
    store.saveArtifactsSync('live', [
      ...existing,
      { ...existing[0], id: 'sync', title: 'sync', content: 'latest' },
    ])
    hold.release()
    await writing
    assert.deepEqual(
      (await new ActiveContextStore().listActive('live')).map((artifact) => artifact.id).sort(),
      ['async', 'existing', 'sync']
    )
    assert.deepEqual(changes, [['async']])
  }))

test('同步删除也使在途活动上下文失效，不留下可恢复的旧约束', async () =>
  fixture(async (store) => {
    const hold = holdSave(store)
    const writing = store.upsert('deleted-sync', requirement('late'))
    await hold.started
    store.deleteSessionSync('deleted-sync')
    hold.release()
    await assert.rejects(writing)
    await store.closeSessionWrites('deleted-sync')
    assert.deepEqual(await new ActiveContextStore().listActive('deleted-sync'), [])
  }))

test('治理决定在提交后返回最新统计，归档通知与恢复读数一致', async () =>
  fixture(async (store) => {
    await store.upsert('governed', requirement('old'))
    const changed: string[] = []
    store.subscribe((_sessionId, artifacts) => {
      changed.push(...artifacts.map((artifact) => artifact.status))
    })
    const result = await store.applyGovernanceDecision('governed', {
      artifactId: 'old',
      suggestionId: 'old:suggest-archive',
      action: 'suggest-archive',
      decision: 'accept',
    })
    assert.equal(result.artifact?.status, 'archived')
    assert.equal(result.report.activeCount, 0)
    assert.equal(result.report.archivedCount, 1)
    assert.deepEqual(changed, ['active', 'archived'])
    assert.deepEqual(await new ActiveContextStore().listActive('governed'), [])
  }))
