import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type ChatSendRequest, IpcChannel } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'
import type { ModelDriver } from '@velaros-ai/velaros/model'

import { ChatIpcRequestArgSchemas } from '../../../../../src/main/adapters/ipc/ChatRequestSchemas'
import { createConversationRuntime } from '../../../../../src/main/application/runtime/ConversationRuntime'
import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { createShellHostRegistry } from '../../../../../src/main/application/services/ShellHostRegistry'
import { ConversationSessionStore } from '../../../../../src/main/application/state/ConversationSessionStore'
import type {
  ConversationControlOptions,
  ConversationWorkspaceOptions,
} from '../../../../../src/main/domain/types/ConversationTypes'
import type { PersonMemoryBinding } from '../../../../../src/main/domain/types/PersonMemoryTypes'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const operation of cleanup.splice(0).reverse()) await operation()
})

function request(sessionId: string, personId?: Nullable<string>): ChatSendRequest {
  return {
    sessionId,
    personId,
    message: { role: 'user', textBlocks: ['执行任务'], toolCalls: [] },
  }
}

function memoryBinding(provider: 'local' | 'mem0'): PersonMemoryBinding {
  const unused = async (): Promise<never> => {
    throw new AppError(
      'INVARIANT',
      'Memory operations must not run during identity admission tests.'
    )
  }
  return {
    provider,
    source: `${provider}-test`,
    recall: unused,
    list: unused,
    remember: unused,
    remove: unused,
  }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-conversation-people-'))
  const stateRoot = join(root, 'sessions')
  await mkdir(join(root, 'execution'))
  await mkdir(join(root, 'preview'))
  const executionRoot = await realpath(join(root, 'execution'))
  const previewRoot = await realpath(join(root, 'preview'))
  let activeRoot = executionRoot
  const access = createSessionAccess()
  access.setAuthenticated(true)
  let account = 'first-account'
  const people = new PeopleService({
    templates: { list: async () => [] },
    store: new PeopleStore(join(root, 'people')),
    account: () => account,
    access,
  })
  const template = await people.saveTemplate(createPersonTemplateFixture())
  const shells = createShellHostRegistry()
  const opened: ConversationWorkspaceOptions[] = []
  const controls: ConversationControlOptions[] = []
  const memoryPeople: string[] = []
  let selectedMemory = memoryBinding('local')
  let configurations = 0
  let beforeConfigure = async (): Promise<void> => {}
  const unsupportedControl = async (): Promise<never> => {
    throw new AppError('INVARIANT', 'Only goal reads are expected by these admission tests.')
  }
  const model: ModelDriver = {
    id: 'identity-test-model',
    limits: { contextTokens: 8192, inputTokens: 4096, outputTokens: 4096 },
    estimate: async () => {
      throw new AppError('INVARIANT', 'Identity admission must not call a model.')
    },
    stream: () => {
      throw new AppError('INVARIANT', 'Identity admission must not call a model.')
    },
  }
  const options = {
    dataDir: stateRoot,
    nodeExecutable: process.execPath,
    shells,
    people,
    account: () => account,
    access,
    shellRoot: () => activeRoot,
    configure: async () => {
      configurations += 1
      await beforeConfigure()
      return { provider: 'test', model, confirmationMode: 'standard-open' as const }
    },
    memory: async (personId: string) => {
      memoryPeople.push(personId)
      return selectedMemory
    },
    open: async (workspace: ConversationWorkspaceOptions): Promise<never> => {
      opened.push(workspace)
      throw new AppError('UNAVAILABLE', 'Stopped before opening model or tools.')
    },
    control: async (control: ConversationControlOptions) => {
      controls.push(control)
      return {
        session: {
          getGoal: async () => null,
          listNotes: unsupportedControl,
          readNote: unsupportedControl,
          controlGoal: unsupportedControl,
        },
        trace: unsupportedControl,
        traceBranches: unsupportedControl,
        close: async () => {},
      }
    },
    stream: () => ({
      flush: async () => {},
      handleEvent: () => {},
      handleExecutionState: () => {},
    }),
  }
  const runtime = createConversationRuntime(options)
  const runtimes = [runtime]
  cleanup.push(async () => {
    for (const item of runtimes) await item.close()
    await shells.dispose()
    await rm(root, { recursive: true, force: true })
  })
  return {
    root,
    stateRoot,
    executionRoot,
    previewRoot,
    access,
    people,
    runtime,
    template,
    options,
    opened,
    controls,
    memoryPeople,
    configurations: () => configurations,
    selectedMemory: () => selectedMemory,
    selectMemory(binding: PersonMemoryBinding): void {
      selectedMemory = binding
    },
    beforeConfigure(operation: () => Promise<void>): void {
      beforeConfigure = operation
    },
    selectRoot(path: string): void {
      activeRoot = path
    },
    reopen() {
      const reopened = createConversationRuntime(options)
      runtimes.push(reopened)
      return reopened
    },
    switchAccount(next: string): void {
      account = next
      access.setAuthenticated(false)
      access.setAuthenticated(true)
    },
  }
}

test('chat IPC accepts explicit workspace or Person ownership but rejects an uncreated placeholder', () => {
  const schema = ChatIpcRequestArgSchemas[IpcChannel.Chat_Send]
  expect(schema.safeParse([request('workspace', null)]).success).toBe(true)
  expect(schema.safeParse([request('person', randomUUID())]).success).toBe(true)
  expect(schema.safeParse([request('placeholder')]).success).toBe(false)
  expect(schema.safeParse([request('invalid', 'not-a-person')]).success).toBe(false)
})

test('基础会话与人员会话均将当前选择的能力交给统一执行装配', async () => {
  const f = await fixture()
  const features = [{ id: 'review', generation: randomUUID(), grants: ['feature:review'] }]
  const manual = { ...request('manual-features', null), features }
  const schema = ChatIpcRequestArgSchemas[IpcChannel.Chat_Send]
  expect(schema.safeParse([manual]).success).toBe(true)
  const submission = f.runtime.resolve(manual.sessionId).submit(manual)
  await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[0].features).toEqual(features)
  expect(f.opened[0].person).toBeUndefined()

  const person = await f.people.create({ templateId: f.template.id, name: '测试人员' })
  const mixed = { ...request('person-features', person.id), features }
  expect(schema.safeParse([mixed]).success).toBe(true)
  const rejected = f.runtime.resolve(mixed.sessionId).submit(mixed)
  await expect(rejected.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(rejected.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened).toHaveLength(2)
  expect(f.opened[1].features).toEqual(features)
  expect(f.opened[1].person?.id).toBe(person.id)
  expect(f.configurations()).toBe(2)
})

test('durable session identity rejects reassignment, other accounts, corrupt files and unbound legacy directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-person-bindings-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const store = new ConversationSessionStore(join(root, 'sessions'))
  const assertCurrent = (): void => {}
  expect(await store.readOwner('welcome', 'owner', assertCurrent)).toBeNull()
  await expect(readdir(join(root, 'sessions'))).rejects.toMatchObject({ code: 'ENOENT' })

  const personId = randomUUID()
  await store.bindOwner('session', 'owner', personId, assertCurrent)
  const reopened = new ConversationSessionStore(join(root, 'sessions'))
  expect((await reopened.readOwner('session', 'owner', assertCurrent))?.personId).toBe(personId)
  expect(await reopened.readExecutionRoot('session', 'owner', personId, assertCurrent)).toBeNull()
  await reopened.bindOwner('session', 'owner', personId, assertCurrent)
  await expect(
    reopened.bindOwner('session', 'owner', randomUUID(), assertCurrent)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(reopened.readOwner('session', 'other', assertCurrent)).rejects.toMatchObject({
    code: 'PERMISSION',
  })
  const executionRoot = await realpath(root)
  await store.bindExecutionRoot('session', 'owner', personId, executionRoot, assertCurrent)
  expect(await reopened.readExecutionRoot('session', 'owner', personId, assertCurrent)).toBe(
    executionRoot
  )
  await reopened.bindExecutionRoot('session', 'owner', personId, executionRoot, assertCurrent)
  await expect(
    reopened.bindExecutionRoot('session', 'owner', personId, join(root, 'other'), assertCurrent)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(
    reopened.readExecutionRoot('session', 'other', personId, assertCurrent)
  ).rejects.toMatchObject({ code: 'PERMISSION' })

  const path = join(store.path('session'), 'person.json')
  const raw = '{invalid person binding'
  await writeFile(path, raw)
  await expect(store.readOwner('session', 'owner', assertCurrent)).rejects.toMatchObject({
    code: 'STORAGE_READ_FAILED',
  })
  await expect(store.bindOwner('session', 'owner', personId, assertCurrent)).rejects.toMatchObject({
    code: 'STORAGE_READ_FAILED',
  })
  await expect(
    store.bindExecutionRoot('session', 'owner', personId, executionRoot, assertCurrent)
  ).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  expect(await readFile(path, 'utf8')).toBe(raw)

  await mkdir(store.path('legacy'), { recursive: true })
  await expect(store.bindOwner('legacy', 'owner', personId, assertCurrent)).rejects.toMatchObject({
    code: 'STORAGE_READ_FAILED',
  })
  expect(await readdir(store.path('legacy'))).toEqual([])
})

test('ordinary workspaces execute without an implicit Person, retain cold control and reject identity or account changes', async () => {
  const f = await fixture()
  for (const space of ['system', 'project', 'browser']) {
    const sessionId = `ordinary-${space}`
    const submission = f.runtime.resolve(sessionId).submit({
      ...request(sessionId, null),
      space,
      workspaceRoot: space === 'project' ? f.executionRoot : undefined,
    })
    await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    const opened = f.opened.at(-1)!
    expect(opened.space).toBe(space)
    expect(opened.person).toBeUndefined()
    expect(opened.memory).toBeUndefined()
    expect(await f.reopen().getGoal(sessionId)).toBeNull()
    expect(f.controls.at(-1)?.binding).toEqual(opened.binding)
  }
  expect(f.memoryPeople).toEqual([])
  expect((await f.people.catalog()).people).toEqual([])

  const person = await f.people.create({ templateId: f.template.id, name: '工程人员' })
  const changed = f.runtime.resolve('ordinary-system').submit(request('ordinary-system', person.id))
  await expect(changed.accepted).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(changed.completed).rejects.toMatchObject({ code: 'CONFLICT' })
  f.switchAccount('another-account')
  await expect(f.runtime.getGoal('ordinary-system')).rejects.toMatchObject({ code: 'PERMISSION' })
})

test('workspace ownership is explicit, durable and scoped per session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-bindings-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const store = new ConversationSessionStore(join(root, 'sessions'))
  const assertCurrent = (): void => {}
  await store.bindOwner('workspace', 'owner', null, assertCurrent)
  expect((await store.readOwner('workspace', 'owner', assertCurrent))?.personId).toBeNull()
  await expect(
    store.bindOwner('workspace', 'owner', randomUUID(), assertCurrent)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const personId = randomUUID()
  await store.bindOwner('person', 'owner', personId, assertCurrent)
  await expect(store.bindOwner('person', 'owner', null, assertCurrent)).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  expect(store.executionBinding('a', 'owner', null).authorizationScope).not.toBe(
    store.executionBinding('b', 'owner', null).authorizationScope
  )
  expect(store.executionBinding('a', 'owner', personId).authorizationScope).toBe(
    store.executionBinding('b', 'owner', personId).authorizationScope
  )
})

test('omitted resource space follows request bindings instead of the shared browser page', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const runtime = createConversationRuntime({
    ...f.options,
    browser: () => ({
      port: () => {
        throw new AppError('INVARIANT', 'Admission must not operate the browser.')
      },
      environment: () => ({ browser: 'https://example.com/' }),
    }),
  })
  cleanup.push(() => runtime.close())
  for (const project of [false, true]) {
    const sessionId = project ? 'project-space' : 'system-space'
    const payload = request(sessionId, person.id)
    delete payload.space
    if (project) payload.workspaceRoot = f.executionRoot
    const submission = runtime.resolve(sessionId).submit(payload)
    await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(f.opened.at(-1)!.space).toBe(project ? 'project' : 'system')
  }
})

test('execution fixes the owned Person and memory before model configuration, and only Hooks may recover canonical identity', async () => {
  const f = await fixture()
  const first = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const second = await f.people.create({ templateId: f.template.id, name: '质量人员' })
  expect(await f.runtime.getPersonOfSession('welcome')).toBeNull()
  expect(await f.runtime.getGoal('welcome')).toBeNull()
  await expect(readdir(f.stateRoot)).rejects.toMatchObject({ code: 'ENOENT' })
  const missing = f.runtime.resolve('session').submit(request('session'))
  await expect(missing.accepted).rejects.toMatchObject({ code: 'VALIDATION' })
  await expect(missing.completed).rejects.toMatchObject({ code: 'VALIDATION' })
  expect(f.configurations()).toBe(0)

  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  f.beforeConfigure(async () => {
    entered.resolve()
    await release.promise
  })
  const fixedMemory = f.selectedMemory()
  const starting = f.runtime.resolve('session').submit(request('session', first.id))
  await entered.promise
  f.selectMemory(memoryBinding('mem0'))
  release.resolve()
  await expect(starting.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(starting.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[0].person).toEqual(first)
  expect(f.opened[0].memory).toBe(fixedMemory)
  expect(f.opened[0].features).toBeUndefined()
  expect(f.memoryPeople).toEqual([first.id])
  expect((await f.reopen().getPersonOfSession('session'))?.id).toBe(first.id)

  const changing = f.runtime.resolve('session').submit(request('session', second.id))
  await expect(changing.accepted).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(changing.completed).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(f.configurations()).toBe(1)

  const hook = f.runtime.resolve('session').submit({
    ...request('session'),
    hookSubmission: { commandId: 'trusted-command', deliveryId: 'trusted-delivery' },
  })
  await expect(hook.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(hook.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[1].person?.id).toBe(first.id)
  const ordinary = f.runtime.resolve('session').submit(request('session'))
  await expect(ordinary.accepted).rejects.toMatchObject({ code: 'VALIDATION' })
  await expect(ordinary.completed).rejects.toMatchObject({ code: 'VALIDATION' })

  f.switchAccount('second-account')
  const otherTemplate = await f.people.saveTemplate(createPersonTemplateFixture())
  const other = await f.people.create({ templateId: otherTemplate.id, name: '另一测试人员' })
  const foreign = f.runtime.resolve('session').submit(request('session', other.id))
  await expect(foreign.accepted).rejects.toMatchObject({ code: 'PERMISSION' })
  await expect(foreign.completed).rejects.toMatchObject({ code: 'PERMISSION' })
  await expect(f.runtime.debugTrace('session')).rejects.toMatchObject({ code: 'PERMISSION' })
  expect(f.configurations()).toBe(2)
})

test('an account change while Person ownership is being resolved cannot publish a session binding', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '产品人员' })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const runtime = createConversationRuntime({
    ...f.options,
    people: {
      list: () => f.people.list(),
      get: async () => {
        entered.resolve()
        await release.promise
        return person
      },
    },
  })
  cleanup.push(() => runtime.close())
  const starting = runtime.resolve('session').submit(request('session', person.id))
  await entered.promise
  f.switchAccount('second-account')
  release.resolve()
  await expect(starting.accepted).rejects.toMatchObject({ code: 'AUTH' })
  await expect(starting.completed).rejects.toMatchObject({ code: 'AUTH' })
  expect(f.configurations()).toBe(0)
  expect(f.memoryPeople).toEqual([])
  await expect(readdir(f.stateRoot)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('preparing execution keeps summary defaults but rejects detail reads without a handle', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  f.beforeConfigure(async () => {
    entered.resolve()
    await release.promise
  })
  const submission = f.runtime.resolve('session').submit(request('session', person.id))
  try {
    await entered.promise
    expect(await f.runtime.getGoal('session')).toBeNull()
    expect(await f.runtime.listNotes('session')).toEqual({ items: [], nextAfter: null })
    expect(await f.runtime.debugTrace('session')).toEqual({
      sessionId: 'session',
      branches: [],
      turns: [],
      omitted: 0,
    })
    await expect(f.runtime.readNote('session', { key: 'plan', revision: 1 })).rejects.toMatchObject(
      {
        code: 'UNAVAILABLE',
      }
    )
    expect(f.controls).toEqual([])
    expect(f.opened).toEqual([])
  } finally {
    release.resolve()
    await Promise.allSettled([submission.accepted, submission.completed])
  }
})

test('execution and idle control share a durable directory that display changes cannot replace', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const store = new ConversationSessionStore(f.stateRoot)
  const assertCurrent = (): void => {}
  f.beforeConfigure(async () => {
    throw new AppError(
      'UNAVAILABLE',
      'Model configuration failed before opening execution resources.'
    )
  })
  const unconfigured = f.runtime.resolve('session').submit(request('session', person.id))
  await expect(unconfigured.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(unconfigured.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(
    await store.readExecutionRoot('session', 'first-account', person.id, assertCurrent)
  ).toBeNull()
  expect(await f.runtime.getGoal('session')).toBeNull()
  expect(f.controls).toEqual([])

  f.beforeConfigure(async () => {})
  const starting = f.runtime.resolve('session').submit(request('session', person.id))
  await expect(starting.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(starting.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(await store.readExecutionRoot('session', 'first-account', person.id, assertCurrent)).toBe(
    f.executionRoot
  )
  const binding = f.opened[0].binding
  f.selectRoot(f.previewRoot)
  const reopened = f.reopen()
  expect(await reopened.getGoal('session')).toBeNull()
  expect(f.controls[0].shellRoot).toBe(f.executionRoot)
  expect(f.controls[0].binding).toEqual(binding)

  const changed = reopened.resolve('session').submit({
    ...request('session', person.id),
    workspaceRoot: f.previewRoot,
  })
  await expect(changed.accepted).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(changed.completed).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(f.opened).toHaveLength(1)
  expect(await store.readExecutionRoot('session', 'first-account', person.id, assertCurrent)).toBe(
    f.executionRoot
  )

  const retained = reopened.resolve('session').submit(request('session', person.id))
  await expect(retained.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(retained.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[1].shellRoot).toBe(f.executionRoot)
  expect(f.opened[1].binding).toEqual(binding)
})
