import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type ChatSendRequest, IpcChannel } from '@velaros/ipc'
import type { ChatStreamNoticeEvent, StreamStatePayload } from '@velaros/ipc/protocol'
import { afterEach, expect, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'
import type { ModelDriver } from '@velaros-ai/velaros/model'

import { ChatIpcRequestArgSchemas } from '../../../../../src/main/adapters/ipc/ChatRequestSchemas'
import { ConversationContexts } from '../../../../../src/main/application/runtime/ConversationContexts'
import { createConversationRuntime } from '../../../../../src/main/application/runtime/ConversationRuntime'
import { personInstructions } from '../../../../../src/main/application/runtime/PersonContext'
import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { createShellHostRegistry } from '../../../../../src/main/application/services/ShellHostRegistry'
import { WorkspaceRootService } from '../../../../../src/main/application/services/WorkspaceRootService'
import { ConversationSessionStore } from '../../../../../src/main/application/state/ConversationSessionStore'
import type {
  ConversationControlOptions,
  ConversationWorkspaceOptions,
} from '../../../../../src/main/domain/types/ConversationTypes'
import type { MemoryBinding } from '../../../../../src/main/domain/types/MemoryTypes'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { TestFeatureActivation } from '../../../../fixtures/builtinFeatures'
import {
  createPersonTemplateFixture,
  createPersonTemplateStoreFixture,
} from '../../../../fixtures/personTemplate'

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

function memoryBinding(provider: 'local' | 'mem0', source = `${provider}-test`): MemoryBinding {
  const unused = async (): Promise<never> => {
    throw new AppError(
      'INVARIANT',
      'Memory operations must not run during identity admission tests.'
    )
  }
  return {
    provider,
    source,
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
  const people = new PeopleService({
    unbindPerson: async () => {},
    templates: { list: async () => [createPersonTemplateFixture()] },
    store: new PeopleStore(join(root, 'people')),
    imported: createPersonTemplateStoreFixture(join(root, 'imported')),
  })
  const template = createPersonTemplateFixture()
  const shells = createShellHostRegistry()
  const opened: ConversationWorkspaceOptions[] = []
  const controls: ConversationControlOptions[] = []
  const memoryPeople: Array<Nullable<string>> = []
  const userMemory = memoryBinding('local', 'user-test')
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
    handoff: async () => null,
    dataDir: stateRoot,
    skillCaptureEnabled: () => false,
    nodeExecutable: process.execPath,
    shells,
    people,
    access,
    shellRoot: () => activeRoot,
    configure: async () => {
      configurations += 1
      await beforeConfigure()
      return { provider: 'test', model, confirmationMode: 'standard-open' as const }
    },
    memoryForRun: () => {
      const snapshot = selectedMemory
      return async (personId: Nullable<string>) => {
        memoryPeople.push(personId)
        return personId === null ? userMemory : snapshot
      }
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
          getPlan: async () => null,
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
    selectMemory(binding: MemoryBinding): void {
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
    switchAccount(_next: string): void {
      access.setAuthenticated(false)
      access.setAuthenticated(true)
    },
    signOut(): void {
      access.setAuthenticated(false)
    },
  }
}

test('chat IPC accepts basic conversations, explicit people and omitted current selection', () => {
  const schema = ChatIpcRequestArgSchemas[IpcChannel.Chat_Send]
  expect(schema.safeParse([request('workspace', null)]).success).toBe(true)
  expect(schema.safeParse([request('person', randomUUID())]).success).toBe(true)
  expect(schema.safeParse([request('basic')]).success).toBe(true)
  expect(schema.safeParse([request('invalid', 'not-a-person')]).success).toBe(false)
})

test('招募后的首轮执行拿到仓库入口与快照根目录，封面只在档案展示', async () => {
  const f = await fixture()
  const repository = join(f.root, 'source')
  await mkdir(repository)
  await writeFile(join(repository, 'AGENTS.md'), '从技能目录读取与任务有关的文件。')
  await writeFile(join(repository, 'README.md'), '# 简历封面')
  const template = await f.people.importTemplate({ source: 'local', directory: repository })
  const person = await f.people.create({ templateId: template.id, name: '工程助手' })
  const submission = f.runtime
    .resolve('imported-person')
    .submit(request('imported-person', person.id))
  await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  const instructions = personInstructions(f.opened[0]?.person).join('\n')
  expect(instructions).toContain('从技能目录读取与任务有关的文件。')
  expect(instructions).toContain(
    JSON.stringify(join(f.root, 'imported', 'entries', template.id, 'repository'))
  )
  expect(instructions).not.toContain('# 简历封面')
})

test('基础会话与人员会话均将当前选择的能力交给统一执行装配', async () => {
  const f = await fixture()
  const features = [{ id: 'review', generation: randomUUID() }]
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

test('基础会话无需人员，换人创建私有上下文并保留可见会话身份', async () => {
  const f = await fixture()
  const basic = f.runtime.resolve('session').submit(request('session'))
  await expect(basic.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(basic.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  const first = f.opened[0]
  expect(first.person).toBeUndefined()
  expect(first.memory?.source).toBe('user-test')
  expect(await f.reopen().getGoal('session')).toBeNull()
  expect(f.controls[0].dataDir).toBe(first.dataDir)
  expect(f.controls[0].binding).toEqual(first.binding)
  const person = await f.people.create({ templateId: f.template.id, name: '工程人员' })
  const changed = f.runtime.resolve('session').submit(request('session', person.id))
  await expect(changed.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(changed.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[1].sessionId).toBe('session')
  expect(f.opened[1].dataDir).not.toBe(first.dataDir)
  expect(f.opened[1].resourcesDir).toBe(first.resourcesDir)
  f.switchAccount('another-account')
  expect(await f.runtime.getGoal('session')).toBeNull()
})

test('未登录基础会话进入本机执行，不创建隐式人员，并可跨登录重新打开', async () => {
  const f = await fixture()
  f.signOut()
  const submission = f.runtime.resolve('local-session').submit(request('local-session', null))
  await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened).toHaveLength(1)
  expect(f.opened[0].person).toBeUndefined()
  expect(f.opened[0].memory?.source).toBe('user-test')
  expect(f.opened[0].participants).toEqual([])
  expect(await f.reopen().getGoal('local-session')).toBeNull()
  f.switchAccount('first-account')
  expect(await f.runtime.getGoal('local-session')).toBeNull()
})

test('本机人物与会话不因账号退出失去绑定，未知人物仍被拒绝', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '账号成员' })
  const submission = f.runtime
    .resolve('private-session')
    .submit(request('private-session', person.id))
  await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  f.signOut()
  expect(await f.runtime.getGoal('private-session')).toBeNull()
  const rejected = f.runtime.resolve('local-person').submit(request('local-person', randomUUID()))
  await expect(rejected.accepted).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(rejected.completed).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(f.opened).toHaveLength(1)
})

test('项目展示绑定不选择执行模式', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  let projects: string[] = []
  const runtime = createConversationRuntime({
    ...f.options,
    projectRoots: () => projects,
    browser: () => ({
      port: () => {
        throw new AppError('INVARIANT', 'Admission must not operate the browser.')
      },
      environment: () => ({ browser: 'https://example.com/' }),
    }),
  })
  cleanup.push(() => runtime.close())
  for (const project of [false, true]) {
    const sessionId = project ? 'bound-project' : 'basic'
    projects = project ? [f.previewRoot] : []
    const payload = request(sessionId, person.id)
    const submission = runtime.resolve(sessionId).submit(payload)
    await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(f.opened.at(-1)!.projects).toEqual(projects)
    expect(f.opened.at(-1)!.shellRoot).toBe(f.executionRoot)
    expect(Object.hasOwn(f.opened.at(-1)!, 'space')).toBe(false)
  }
})

test('定时任务只读取本轮开始时绑定且目前仍属于同一会话的项目', async () => {
  const f = await fixture()
  const features = new TestFeatureActivation('scheduled-tasks')
  const sessionId = 'project-schedule'
  let projects = [f.previewRoot, f.executionRoot]
  const runtime = createConversationRuntime({
    ...f.options,
    featureAccess: features.access,
    projectRoots: (id) => (id === sessionId ? projects : []),
    open: async (workspace) => {
      const scope = workspace.scheduledTaskScope!
      expect(scope.currentProjects()).toEqual([f.previewRoot, f.executionRoot])
      projects = [f.executionRoot, join(f.root, 'added-this-turn')]
      expect(scope.currentProjects()).toEqual([f.executionRoot])
      projects = []
      expect(scope.currentProjects()).toEqual([])
      throw new AppError('UNAVAILABLE', 'Project scope checked before opening the model.')
    },
  })
  cleanup.push(() => runtime.close())
  const submission = runtime.resolve(sessionId).submit(request(sessionId))
  await expect(submission.accepted).rejects.toThrow('Project scope checked')
  await expect(submission.completed).rejects.toThrow('Project scope checked')
})

test('损坏的项目绑定只跳过项目上下文，基础会话仍能进入执行', async () => {
  const f = await fixture()
  const workspace = new WorkspaceRootService({
    directories: {
      recentProjectsPath: join(f.root, 'recent-projects.json'),
      sessionPath: (id) => join(f.root, 'resources', id),
      scratchPath: () => f.executionRoot,
    },
  })
  await mkdir(join(f.root, 'resources', 'session'), { recursive: true })
  const resourcesPath = join(f.root, 'resources', 'session', 'resources.json')
  await writeFile(resourcesPath, '{broken bindings')
  const runtime = createConversationRuntime({
    ...f.options,
    shellRoot: (id) => workspace.getExecutionRootPath(id),
    projectRoots: (id) => workspace.getOverview(id).projectRoots.map((root) => root.path),
  })
  cleanup.push(async () => {
    await runtime.close()
    await workspace.close()
  })
  const submission = runtime.resolve('session').submit(request('session'))
  await expect(submission.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(submission.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened).toHaveLength(1)
  expect(f.opened[0].shellRoot).toBe(f.executionRoot)
  expect(f.opened[0].projects).toEqual([])
  expect(await readFile(resourcesPath, 'utf8')).toBe('{broken bindings')
})

test('执行固定本轮人员与提供方，后续请求使用当前人员上下文', async () => {
  const f = await fixture()
  const first = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const second = await f.people.create({ templateId: f.template.id, name: '质量人员' })
  expect(await f.runtime.getPersonOfSession('welcome')).toBeNull()
  expect(await f.runtime.getGoal('welcome')).toBeNull()
  await expect(readdir(f.stateRoot)).rejects.toMatchObject({ code: 'ENOENT' })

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
  await expect(changing.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(changing.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.configurations()).toBe(2)
  expect(f.opened[1].dataDir).not.toBe(f.opened[0].dataDir)

  const hook = f.runtime.resolve('session').submit({
    ...request('session'),
    hookSubmission: { commandId: 'trusted-command', deliveryId: 'trusted-delivery' },
  })
  await expect(hook.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(hook.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[2].person?.id).toBe(second.id)
  const ordinary = f.runtime.resolve('session').submit(request('session'))
  await expect(ordinary.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(ordinary.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })

  f.switchAccount('second-account')
  const otherTemplate = createPersonTemplateFixture()
  const other = await f.people.create({ templateId: otherTemplate.id, name: '另一测试人员' })
  const foreign = f.runtime.resolve('session').submit(request('session', other.id))
  await expect(foreign.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(foreign.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened.at(-1)?.person?.id).toBe(other.id)
  expect(f.configurations()).toBe(5)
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

test('stopping and deleting local conversations survive account changes and do not reload Person configuration', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const unavailable = new AppError('STORAGE_READ_FAILED', 'Person configuration is unreadable.')
  let failPersonReads = false
  let personReads = 0
  let hold = false
  let entered = Promise.withResolvers<void>()
  const runtime = createConversationRuntime({
    ...f.options,
    people: {
      list: () => f.people.list(),
      get: async (id) => {
        personReads += 1
        if (failPersonReads) throw unavailable
        return f.people.get(id)
      },
    },
    configure: async (_request, signal) => {
      if (hold) {
        entered.resolve()
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        )
        signal.throwIfAborted()
      }
      return f.options.configure()
    },
  })
  cleanup.push(() => runtime.close())
  const port = runtime.resolve('session')
  const first = port.submit(request('session', person.id))
  await expect(first.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(first.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  failPersonReads = true
  await expect(runtime.getPersonOfSession('session')).rejects.toBe(unavailable)
  const readsBeforeControl = personReads
  f.switchAccount('second-account')
  await port.cancel()
  expect(personReads).toBe(readsBeforeControl)
  f.switchAccount('first-account')

  hold = true
  for (const action of ['stop', 'delete']) {
    failPersonReads = false
    entered = Promise.withResolvers<void>()
    const starting = port.submit(request('session', person.id))
    const settled = Promise.allSettled([starting.accepted, starting.completed])
    await entered.promise
    failPersonReads = true
    const readsBeforeStop = personReads
    expect((await port.status()).running).toBe(true)
    expect(await port.pending('input')).toEqual({ available: false })
    if (action === 'stop') expect((await port.cancel()).aborted).toBe(true)
    else await runtime.deleteSession('session')
    await settled
    expect(personReads).toBe(readsBeforeStop)
    expect((await port.status()).running).toBe(false)
  }
  const store = new ConversationSessionStore(f.stateRoot)
  expect(await store.read('session', 'velaros-desktop:local', () => {})).toBeNull()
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
      contextId: null,
      contexts: [],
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
    (await store.read('session', 'velaros-desktop:local', assertCurrent))?.executionRoot ?? null
  ).toBeNull()
  expect(await f.runtime.getGoal('session')).toBeNull()
  expect(f.controls).toEqual([])

  f.beforeConfigure(async () => {})
  const starting = f.runtime.resolve('session').submit(request('session', person.id))
  await expect(starting.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(starting.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(
    (await store.read('session', 'velaros-desktop:local', assertCurrent))?.executionRoot ?? null
  ).toBe(f.executionRoot)
  const binding = f.opened[0].binding
  f.selectRoot(f.previewRoot)
  const reopened = f.reopen()
  expect(await reopened.getGoal('session')).toBeNull()
  expect(f.controls[0].shellRoot).toBe(f.executionRoot)
  expect(f.controls[0].binding).toEqual(binding)

  const changed = reopened.resolve('session').submit(request('session', person.id))
  await expect(changed.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(changed.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened).toHaveLength(2)
  expect(
    (await store.read('session', 'velaros-desktop:local', assertCurrent))?.executionRoot ?? null
  ).toBe(f.executionRoot)

  const retained = reopened.resolve('session').submit(request('session', person.id))
  await expect(retained.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(retained.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[2].shellRoot).toBe(f.executionRoot)
  expect(f.opened[2].binding).toEqual(binding)
})

test('直接选择媒体模型始终只生成一份，保存后在同一个运行里替换占位', async () => {
  const f = await fixture()
  const notices: ChatStreamNoticeEvent[] = []
  const states: StreamStatePayload[] = []
  const prompts: string[] = []
  const generated = Promise.withResolvers<{ bytes: Uint8Array; mediaType: string }>()
  const runtime = createConversationRuntime({
    ...f.options,
    configure: async () => ({
      provider: 'test',
      modelId: 'test-video',
      mediaGenerator: {
        kind: 'video',
        generate: (prompt) => {
          prompts.push(prompt)
          return generated.promise
        },
      },
    }),
    stream: () => ({
      flush: async () => {},
      handleEvent: (event) => notices.push(event),
      handleExecutionState: (state) => states.push(state),
    }),
  })
  cleanup.push(() => runtime.close())
  const sessionId = 'generated-media-test'
  const submission = request(sessionId)
  submission.message.textBlocks = ['请生成三个海边视频']
  const reply = runtime.resolve(sessionId).submit(submission)
  await reply.accepted
  expect(notices).toMatchObject([
    { kind: 'conversation-media', payload: { block: { kind: 'video', status: 'generating' } } },
  ])
  generated.resolve({ bytes: Uint8Array.of(1, 2, 3), mediaType: 'video/mp4' })
  await reply.completed
  expect(prompts).toEqual(['请生成三个海边视频'])
  expect(notices[1]).toMatchObject({
    kind: 'conversation-media',
    payload: { block: { status: 'ready', src: expect.stringMatching(/^velaros-media:/) } },
  })
  expect(states.at(-1)?.kind).toBe('done')
  const store = new ConversationSessionStore(f.stateRoot)
  const files = await readdir(join(store.path(sessionId), 'media'))
  expect(files).toHaveLength(1)
  expect(Array.from(await readFile(join(store.path(sessionId), 'media', files[0]!)))).toEqual([
    1, 2, 3,
  ])
})

test('已有会话下一轮读取最新成员配置，删除后自动以普通会话继续', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '成员' })
  const run = async (personId?: Nullable<string>, code = 'UNAVAILABLE') => {
    const submission = f.runtime.resolve('editing').submit(request('editing', personId))
    await expect(submission.accepted).rejects.toMatchObject({ code })
    await expect(submission.completed).rejects.toMatchObject({ code })
  }
  await run(person.id)
  const edited = await f.people.update({
    personId: person.id,
    expectedRevision: 0,
    name: '新姓名',
    instructions: '仅使用核实过的来源。',
    responseStyle: 'detailed',
    capabilities: ['review'],
  })
  await run()
  expect(f.opened[0].person).toEqual(person)
  expect(f.opened[1].person).toEqual(edited)
  expect(personInstructions(f.opened[1].person)).toContain(edited.configuration.instructions)
  expect(f.memoryPeople).toEqual([person.id, person.id])
  await f.people.remove({ personId: person.id, expectedRevision: 1 })
  expect(await f.reopen().getPersonOfSession('editing')).toBeNull()
  await run(person.id, 'NOT_FOUND')
  expect(f.opened).toHaveLength(2)
  await run()
  expect(f.opened[2].person).toBeUndefined()
  expect(f.opened[2].dataDir).not.toBe(f.opened[1].dataDir)
  expect(f.memoryPeople).toEqual([person.id, person.id, null])
  await run(null)
  expect(f.opened[3].dataDir).toBe(f.opened[2].dataDir)
})

test('关闭人才库和记忆后，持久会话和旧成员选择都以基础聊天继续', async () => {
  const f = await fixture()
  const features = new TestFeatureActivation('people', 'memory')
  const person = await f.people.create({ templateId: f.template.id, name: '已招募成员' })
  let memberReads = 0
  const runtime = createConversationRuntime({
    ...f.options,
    featureAccess: features.access,
    projectRoots: () => [f.executionRoot],
    people: {
      get: (id) => {
        memberReads++
        return f.people.get(id)
      },
      list: () => {
        memberReads++
        return f.people.list()
      },
    },
  })
  cleanup.push(() => runtime.close())
  const run = async (personId?: Nullable<string>) => {
    const submission = runtime.resolve('history').submit(request('history', personId))
    const results = await Promise.allSettled([submission.accepted, submission.completed])
    for (const result of results) {
      expect(result).toMatchObject({
        status: 'rejected',
        reason: { message: 'Stopped before opening model or tools.' },
      })
    }
    return f.opened.at(-1)!
  }
  const initial = await run(person.id)
  expect(initial.person?.id).toBe(person.id)
  expect(initial.projectMemory).toBeDefined()
  const contexts = new ConversationContexts(f.options, initial, async () => {}, {
    people: features.access.signal('people'),
    memory: features.access.signal('memory'),
  })
  cleanup.push(() => contexts.close())
  await features.set('people', false)
  await features.set('memory', false)
  expect(contexts.participants()).toEqual([])
  const prepare = (profile: string) =>
    contexts.prepare(
      { sessionId: `child-${profile}`, parentSessionId: 'history', profile, task: null },
      new AbortController().signal
    )
  await expect(prepare(person.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await prepare('worker')).memory).toBeUndefined()
  const reads = memberReads
  expect(await runtime.getPersonOfSession('history')).toBeNull()
  for (const id of [undefined, person.id]) {
    const plain = await run(id)
    expect(plain.person).toBeUndefined()
    expect(plain.participants).toEqual([])
    expect(plain.memory).toBeUndefined()
    expect(plain.projectMemory).toBeUndefined()
    expect(plain.memoryForPerson).toBeUndefined()
  }
  expect(memberReads).toBe(reads)
  expect(f.memoryPeople).toEqual([person.id])
  await features.set('people', true)
  await features.set('memory', true)
  await expect(prepare(person.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(initial.projectMemory!.list()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await runtime.getPersonOfSession('history')).toBeNull()
  expect((await run(person.id)).person?.id).toBe(person.id)
  expect(f.memoryPeople).toEqual([person.id, person.id])
})

test('未登录且人才库和记忆关闭时，旧成员请求能完成一轮基础聊天', async () => {
  const f = await fixture()
  f.signOut()
  const features = new TestFeatureActivation()
  const states: StreamStatePayload[] = []
  const model: ModelDriver = {
    id: 'local-chat',
    nativeTools: true,
    limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
    estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'fixture' }),
    async *stream() {
      yield {
        type: 'tool-call',
        value: { id: 'answer', name: 'done', input: { message: '基础聊天已完成' } },
      }
      yield { type: 'finish', reason: 'stop' }
    },
  }
  const runtime = createConversationRuntime({
    ...f.options,
    open: undefined,
    featureAccess: features.access,
    configure: async () => ({
      provider: 'local',
      model,
      assistantModel: false,
      confirmationMode: 'standard-open',
    }),
    stream: () => ({
      ...f.options.stream(),
      handleExecutionState: (state) => states.push(state),
    }),
  })
  cleanup.push(() => runtime.close())
  const run = runtime.resolve('local-chat').submit(request('local-chat', randomUUID()))
  await Promise.all([run.accepted, run.completed])
  expect(states.at(-1)?.kind).toBe('done')
  expect(await runtime.getPersonOfSession('local-chat')).toBeNull()
  expect(f.memoryPeople).toEqual([])
})

test('删除人员不改变已经开始的本轮身份，下一轮自动转为普通会话', async () => {
  const f = await fixture()
  const person = await f.people.create({ templateId: f.template.id, name: '开发人员' })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  f.beforeConfigure(async () => {
    entered.resolve()
    await release.promise
  })
  const run = f.runtime.resolve('active').submit(request('active', person.id))
  await entered.promise
  try {
    await f.people.remove({ personId: person.id, expectedRevision: 0 })
  } finally {
    release.resolve()
  }
  await expect(run.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(run.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[0].person).toEqual(person)
  const next = f.reopen().resolve('active').submit(request('active'))
  await expect(next.accepted).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  await expect(next.completed).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(f.opened[1].person).toBeUndefined()
  expect(f.memoryPeople).toEqual([person.id, null])
})

test('模型准备期间关掉再打开人才库和记忆，旧提交只获得基础聊天', async () => {
  const f = await fixture()
  const features = new TestFeatureActivation('people', 'memory')
  const person = await f.people.create({ templateId: f.template.id, name: '已选择成员' })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  f.beforeConfigure(async () => {
    entered.resolve()
    await release.promise
  })
  const runtime = createConversationRuntime({ ...f.options, featureAccess: features.access })
  cleanup.push(() => runtime.close())
  const send = runtime.resolve('preparing').submit(request('preparing', person.id))
  const done = Promise.allSettled([send.accepted, send.completed])
  try {
    await entered.promise
    for (const id of ['people', 'memory']) {
      await features.set(id, false)
      await features.set(id, true)
    }
  } finally {
    release.resolve()
  }
  await done
  expect(f.opened).toHaveLength(1)
  expect(f.opened[0].person).toBeUndefined()
  expect(f.opened[0].participants).toEqual([])
  expect(f.opened[0].memory).toBeUndefined()
  expect(f.memoryPeople).toEqual([])
})
