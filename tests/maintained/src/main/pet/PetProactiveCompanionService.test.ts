import assert from 'node:assert/strict'
import { ScheduledTaskRun, SystemProactiveCompanionConfig } from '@velaros/ipc'
import { describe, test } from 'node:test'

import type { ScheduledTask } from '@velaros/ipc'
import type { MemoryRecallItem } from '@velaros-ai/memory'

import { PetProactiveCompanionService } from '../../../../../apps/desktop/src/main/pet/PetProactiveCompanionService'
import type {
  PetProactiveStateRecord,
  PetProactiveStateStore,
} from '../../../../../apps/desktop/src/main/storage/pet/PetProactiveStateStore'

const BaseConfig: SystemProactiveCompanionConfig = {
  enabled: true,
  voiceEnabled: true,
  observeMemory: true,
  quietHoursEnabled: false,
  quietHoursStart: 23,
  quietHoursEnd: 8,
  dailyInterruptionLimit: 6,
  globalCooldownMinutes: 30,
  topicCooldownMinutes: 360,
  upcomingTaskLeadMinutes: 30,
}

function task(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 'task-1',
    name: '发布 VelarOS',
    prompt: '检查并发布',
    schedule: { kind: 'interval', everyMs: 60_000 },
    workspaceRoot: null,
    enabled: true,
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function memory(overrides: Partial<MemoryRecallItem> = {}): MemoryRecallItem {
  return {
    id: 'memory-1',
    claimId: 'claim-1',
    conceptId: 'concept-1',
    conceptType: 'project',
    predicate: 'has_open_loop',
    title: 'VelarOS 发布还没完成',
    summary: '下一步需要完成发布回归',
    value: null,
    scopeType: 'global',
    scopeId: 'global',
    confidence: 1,
    salience: 1,
    activation: 1,
    updatedAt: 100,
    snapshotVersion: 1,
    retrievalReason: 'recent',
    evidenceIds: [],
    path: [],
    ...overrides,
  }
}

class MemoryStateStore implements Pick<PetProactiveStateStore, 'read' | 'write'> {
  public state: PetProactiveStateRecord = {
    lastDeliveredAt: 0,
    deliveryDay: '',
    deliveryCount: 0,
    topicDeliveredAt: {},
    decisions: [],
  }

  public read(): PetProactiveStateRecord {
    return structuredClone(this.state)
  }

  public write(state: PetProactiveStateRecord): void {
    this.state = structuredClone(state)
  }
}

function createFixture(options: {
  now?: number
  config?: Partial<SystemProactiveCompanionConfig>
  tasks?: ScheduledTask[]
  memories?: MemoryRecallItem[]
  initialState?: Partial<PetProactiveStateRecord>
} = {}): {
  service: PetProactiveCompanionService
  delivered: Array<{ message: string; speak: boolean }>
  finish: (task: ScheduledTask, run: ScheduledTaskRun) => void
  stateStore: MemoryStateStore
} {
  const now = options.now ?? new Date(2026, 6, 18, 14, 0).getTime()
  const delivered: Array<{ message: string; speak: boolean }> = []
  const stateStore = new MemoryStateStore()
  stateStore.state = { ...stateStore.state, ...options.initialState }
  let finishListener: ((task: ScheduledTask, run: ScheduledTaskRun) => void) | undefined
  const service = new PetProactiveCompanionService({
    memoryDomain: { recall: () => options.memories ?? [] },
    scheduledTasks: {
      listTasks: () => options.tasks ?? [],
      subscribeTaskFinished: (listener) => {
        finishListener = listener
        return () => {
          finishListener = undefined
        }
      },
    },
    stateStore,
    getConfig: () => ({ ...BaseConfig, ...options.config }),
    isMemoryEnabled: () => true,
    isPetEnabled: () => true,
    isBusy: () => false,
    deliver: (message, speak) => {
      delivered.push({ message, speak })
    },
    now: () => now,
  })
  return {
    service,
    delivered,
    stateStore,
    finish: (finishedTask, run) => finishListener?.(finishedTask, run),
  }
}

void describe('PetProactiveCompanionService', () => {
  void test('delivers one upcoming-task reminder and records the decision', async () => {
    const now = new Date(2026, 6, 18, 14, 0).getTime()
    const fixture = createFixture({
      now,
      tasks: [task({ nextRunAt: now + 10 * 60_000 })],
    })
    fixture.service.start()
    await fixture.service.evaluateNow()

    assert.equal(fixture.delivered.length, 1)
    assert.match(fixture.delivered[0]!.message, /发布 VelarOS/u)
    assert.equal(fixture.delivered[0]!.speak, true)
    assert.equal(fixture.stateStore.state.deliveryCount, 1)
    assert.equal(fixture.stateStore.state.decisions.at(-1)?.outcome, 'delivered')
    fixture.service.dispose()
  })

  void test('suppresses during quiet hours without consuming the daily budget', async () => {
    const now = new Date(2026, 6, 18, 23, 30).getTime()
    const fixture = createFixture({
      now,
      config: { quietHoursEnabled: true },
      tasks: [task({ nextRunAt: now + 10 * 60_000 })],
    })
    fixture.service.start()
    await fixture.service.evaluateNow()

    assert.deepEqual(fixture.delivered, [])
    assert.equal(fixture.stateStore.state.deliveryCount, 0)
    assert.equal(fixture.stateStore.state.decisions.at(-1)?.reason, 'quiet-hours')
    fixture.service.dispose()
  })

  void test('skips a topic on cooldown and can deliver the next useful candidate', async () => {
    const now = new Date(2026, 6, 18, 14, 0).getTime()
    const fixture = createFixture({
      now,
      memories: [memory()],
      tasks: [task({ nextRunAt: now + 10 * 60_000 })],
      initialState: {
        lastDeliveredAt: now - 31 * 60_000,
        topicDeliveredAt: { 'memory:claim-1': now - 60_000 },
      },
    })
    fixture.service.start()
    await fixture.service.evaluateNow()

    assert.equal(fixture.delivered.length, 1)
    assert.match(fixture.delivered[0]!.message, /定时任务/u)
    assert.deepEqual(
      fixture.stateStore.state.decisions.map(({ outcome, reason }) => [outcome, reason]),
      [
        ['suppressed', 'topic-cooldown'],
        ['delivered', 'policy-passed'],
      ]
    )
    fixture.service.dispose()
  })

  void test('reacts to a failed scheduled-task event and respects voice preference', async () => {
    const now = new Date(2026, 6, 18, 14, 0).getTime()
    const fixture = createFixture({ now, config: { voiceEnabled: false } })
    fixture.service.start()
    fixture.finish(task(), {
      id: 'run-1',
      taskId: 'task-1',
      startedAt: now - 1_000,
      finishedAt: now,
      status: 'failed',
      detail: 'network',
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    assert.deepEqual(fixture.delivered.map(({ speak }) => speak), [false])
    assert.match(fixture.delivered[0]!.message, /没完成/u)
    fixture.service.dispose()
  })

  void test('unsubscribes from task events while the pet mod runtime is stopped', async () => {
    const fixture = createFixture()
    fixture.service.start()
    fixture.service.stop()

    fixture.finish(task(), {
      id: 'run-after-stop',
      taskId: 'task-1',
      startedAt: 1,
      finishedAt: 2,
      status: 'failed',
      detail: 'ignored',
    })
    await Promise.resolve()

    assert.equal(fixture.delivered.length, 0)
    fixture.service.dispose()
  })
})
