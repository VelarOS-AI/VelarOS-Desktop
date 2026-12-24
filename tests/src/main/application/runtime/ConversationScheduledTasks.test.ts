/** 用真实计划库、批准和开关边界验证项目任务操作；不同阶段的撤权不得写入。 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { afterEach, expect, spyOn, test } from 'bun:test'
import type { OperationContext } from '@velaros-ai/velaros/kernel'
import { createConversationScheduledTasks } from '../../../../../src/main/application/runtime/ConversationScheduledTasks'
import { ScheduledTaskService } from '../../../../../src/main/application/services/ScheduledTaskService'
import { ScheduledTaskStore } from '../../../../../src/main/infrastructure/storage/ScheduledTaskStore'
import { TestFeatureActivation } from '../../../../fixtures/builtinFeatures'

const close: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const clean of close.splice(0).reverse()) await clean()
})
const draft = {
  name: 'Release notes',
  prompt: 'Private release instructions',
  schedule: { start: '2099-03-09T13:30', frequency: 'daily' as const },
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-agent-schedule-'))
  close.push(() => rm(root, { recursive: true, force: true }))
  const features = new TestFeatureActivation('scheduled-tasks')
  const options = {
    path: join(root, 'tasks.json'),
    activation: () => features.access.signal('scheduled-tasks'),
    changed() {},
    run: async () => 'Private trial report',
    buildWorkflow: async () => ({
      sourceTrialRunId: 'trial',
      generatedAt: 0,
      summary: 'Private workflow',
      steps: ['Draft'],
      successCriteria: [],
      blockedConditions: [],
      outputContract: 'Text',
    }),
  }
  const service = new ScheduledTaskService(options)
  close.push(() => service.close())
  const project = join(root, 'project')
  let currentProjects = [project]
  let authorized = true
  let confirm: (message: string, signal: AbortSignal) => Promise<boolean> = async () => true
  const prompts: string[] = []
  const module = createConversationScheduledTasks(service, {
    sessionId: 'chat',
    locale: 'zh-CN',
    signal: options.activation(),
    assertCurrent: () => {
      if (!authorized) throw new Error('Session expired')
    },
    currentProjects: () => currentProjects,
    confirm: (message, signal) => {
      prompts.push(message)
      return confirm(message, signal)
    },
  })
  const invoke = (op: string, input: unknown = null, sessionId = 'chat') => {
    const call: OperationContext = {
      signal: new AbortController().signal,
      invocation: {
        id: 'call',
        sessionId,
        executionId: 'run',
        binding: module.binding,
        operation: op,
        input,
        inputFingerprint: 'input',
        requestFingerprint: 'request',
      },
      attach: () => {},
      recordEffect: () => {},
    }
    return module.operations[op]!.run(input, call)
  }
  return {
    service,
    options,
    features,
    invoke,
    project,
    prompts,
    setProjects: (roots: string[]) => {
      currentProjects = roots
    },
    expire: () => {
      authorized = false
    },
    setConfirm: (next: typeof confirm) => {
      confirm = next
    },
  }
}

test('仅投影项目任务摘要，用户确认草稿后保存归属，桌面修改与重启保留归属', async () => {
  const f = await fixture()
  await f.service.command({ action: 'save', draft })
  const globalId = (await f.service.list()).tasks[0]!.id
  await f.service.createProjectDraft(draft, '/another-project', () => {})
  expect(await f.invoke('list')).toEqual([])
  await expect(f.invoke('pause', { id: globalId })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    f.invoke('createDraft', { ...draft, projectRoot: '/another-project' })
  ).rejects.toMatchObject({ code: 'PERMISSION' })
  await expect(f.invoke('list', null, 'worker')).rejects.toMatchObject({ code: 'PERMISSION' })
  expect(f.prompts).toHaveLength(0)
  f.setConfirm(async () => false)
  await expect(f.invoke('createDraft', { ...draft, projectRoot: f.project })).rejects.toMatchObject(
    { code: 'PERMISSION' }
  )
  expect(await f.invoke('list')).toEqual([])
  f.setConfirm(async () => true)
  const { id } = (await f.invoke('createDraft', { ...draft, projectRoot: f.project })) as {
    id: string
  }
  expect(f.prompts.at(-1)).toContain(draft.prompt)
  expect(f.prompts.at(-1)).toContain(f.project)
  expect(await f.invoke('list')).toEqual([
    {
      id,
      name: draft.name,
      projectRoot: f.project,
      enabled: false,
      readiness: 'trial-required',
      nextAt: null,
    },
  ])
  await f.service.command({ action: 'save', id, draft: { ...draft, name: 'Reviewed task' } })
  await f.service.command({ action: 'trial', id })
  for (
    let attempt = 0;
    attempt < 100 &&
    (await f.service.list()).tasks.find((task) => task.id === id)?.readiness !== 'ready';
    attempt++
  )
    await delay(5)
  await f.service.command({ action: 'enable', id })
  f.setConfirm(async () => false)
  await expect(f.invoke('pause', { id })).rejects.toMatchObject({ code: 'PERMISSION' })
  expect((await f.service.list()).tasks.find((t) => t.id === id)?.enabled).toBe(true)
  f.setConfirm(async () => true)
  expect(await f.invoke('pause', { id })).toEqual({ id, enabled: false })
  expect(f.prompts.at(-1)).toContain('Reviewed task')
  await f.service.close()
  const restored = new ScheduledTaskService(f.options)
  close.push(() => restored.close())
  expect(await restored.listForProjects(() => [f.project])).toEqual([
    {
      id,
      name: 'Reviewed task',
      projectRoot: f.project,
      enabled: false,
      readiness: 'paused',
      nextAt: null,
    },
  ])
  expect(await restored.listForProjects(() => [])).toEqual([])
})

test('批准后复核项目、账户和目标，关闭再开启也不能恢复待确认调用', async () => {
  const f = await fixture()
  const id = await f.service.createProjectDraft(draft, f.project, () => {})
  f.setConfirm(async () => {
    f.setProjects([])
    return true
  })
  await expect(f.invoke('pause', { id })).rejects.toMatchObject({ code: 'PERMISSION' })
  f.setProjects([f.project])
  f.setConfirm(async () => {
    await f.service.command({ action: 'save', id, draft: { ...draft, name: 'Replaced' } })
    return true
  })
  await expect(f.invoke('pause', { id })).rejects.toMatchObject({ code: 'CONFLICT' })
  const waiting = Promise.withResolvers<AbortSignal>()
  const approve = Promise.withResolvers<boolean>()
  f.setConfirm(async (_message, signal) => {
    waiting.resolve(signal)
    return approve.promise
  })
  const pending = f.invoke('pause', { id })
  const approvalSignal = await waiting.promise
  await f.features.set('scheduled-tasks', false)
  expect(approvalSignal.aborted).toBe(true)
  await f.features.set('scheduled-tasks', true)
  approve.resolve(true)
  await expect(pending).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(f.invoke('list')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  const other = await fixture()
  other.setConfirm(async () => {
    other.expire()
    return true
  })
  await expect(
    other.invoke('createDraft', { ...draft, projectRoot: other.project })
  ).rejects.toThrow('Session expired')
  expect(await other.service.listForProjects(() => [other.project])).toEqual([])
})

test('暂停在批准后进入真实写队列，排队期间解除项目绑定会阻止提交', async () => {
  const f = await fixture()
  const id = await f.service.createProjectDraft(draft, f.project, () => {})
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const queued = Promise.withResolvers<void>()
  const persist = ScheduledTaskStore.prototype.write
  const writer = spyOn(ScheduledTaskStore.prototype, 'write').mockImplementationOnce(
    async function (this: ScheduledTaskStore, state) {
      entered.resolve()
      await release.promise
      return persist.call(this, state)
    }
  )
  const pause = f.service.pauseForProject.bind(f.service)
  const enqueue = spyOn(f.service, 'pauseForProject').mockImplementationOnce(
    (target, beforeApply) => {
      const operation = pause(target, beforeApply)
      queued.resolve()
      return operation
    }
  )
  try {
    const saving = f.service.command({ action: 'save', draft })
    await entered.promise
    const pending = f.invoke('pause', { id })
    await queued.promise
    await delay(0)
    f.setProjects([])
    release.resolve()
    await saving
    await expect(pending).rejects.toMatchObject({ code: 'PERMISSION' })
  } finally {
    release.resolve()
    enqueue.mockRestore()
    writer.mockRestore()
  }
})
