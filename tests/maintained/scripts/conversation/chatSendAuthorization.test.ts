import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

// 从仓库根目录运行此测试；直接提取真实发送方法验证异步授权。
// ChatService 的模块图包含 Electron 主进程对象；只编译真实 handleSend 方法，
// 避免加载整个应用，方法内容和真实登录代次判断均不替换。
const root = process.cwd()
const requireFromRoot = createRequire(path.join(root, 'package.json'))
const ts = requireFromRoot('typescript') as typeof import('typescript')
const { AppError } = requireFromRoot('@velaros-ai/core/error')
const { isArray, toNullable } = requireFromRoot('@velaros-ai/core')
const { createSessionAccess } = await import(
  pathToFileURL(path.join(root, 'src/main/platform/application/runtime/SessionAccess.ts')).href
)
const servicePath = path.join(root, 'src/main/platform/application/services/ChatService.ts')
const source = ts.createSourceFile(servicePath, readFileSync(servicePath, 'utf8'), ts.ScriptTarget.Latest, true)
const service = source.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === 'ChatService'
)
assert.ok(service && ts.isClassDeclaration(service), 'ChatService class must exist')
const method = service.members.find(
  (node) => ts.isMethodDeclaration(node) && node.name.getText(source) === 'handleSend'
)
assert.ok(method && ts.isMethodDeclaration(method), 'handleSend method must exist')
const compiled = ts.transpileModule(`class ChatService { ${method.getText(source)} }`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText
const handleSend = new Function(
  'AppError', 'isArray', 'toNullable', `${compiled}\nreturn ChatService.prototype.handleSend;`
)(AppError, isArray, toNullable) as (
  this: unknown,
  win: unknown,
  payload: unknown,
  lease: { assertCurrent(): void },
  onSubmitted?: (completed: Promise<void>) => void
) => Promise<void>

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function fixture() {
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const authorization = access.createLease()
  const accepted = deferred<void>()
  const completed = deferred<void>()
  const submitted = deferred<void>()
  const events: unknown[][] = []
  const captures: unknown[] = []
  const errors: unknown[][] = []
  let submissions = 0
  const payload = {
    sessionId: 'session-1',
    messages: [{ role: 'user', textBlocks: ['continue'] }],
    hookSubmission: { commandId: 'command-1' },
    space: 'workspace',
  }
  const folders = { folders: [{ memberSessionIds: [payload.sessionId] }] }
  const runtime = {
    kind: 'conversation',
    submit(_win: unknown, request: unknown, onAccepted: () => void) {
      assert.equal(request, payload)
      submissions += 1
      onAccepted()
      submitted.resolve()
      return { accepted: accepted.promise, completed: completed.promise }
    },
  }
  const context = {
    folderRegistryStore: { load: async () => folders },
    options: { execution: { resolve: async () => runtime } },
    recordHookEvent: (...args: unknown[]) => events.push(args),
    memoryEvidenceBridge: { captureUserMessage: (event: unknown) => captures.push(event) },
    toMemoryUserMessageEvent: (request: unknown) => request,
    log: { error: (...args: unknown[]) => errors.push(args) },
  }
  return {
    access, authorization, accepted, completed, submitted, events, captures,
    errors, payload, folders, runtime, context, submissions: () => submissions,
  }
}

for (const waitAt of ['folder', 'binding'] as const) {
  void test(`ChatService rejects a previous login lease after ${waitAt} lookup awaits`, async () => {
    const f = fixture()
    const entered = deferred<void>()
    const resume = deferred<void>()
    if (waitAt === 'folder') {
      f.context.folderRegistryStore.load = async () => {
        entered.resolve()
        await resume.promise
        return f.folders
      }
    } else {
      f.context.options.execution.resolve = async () => {
        entered.resolve()
        await resume.promise
        return f.runtime
      }
    }
    let confirmed = false
    const sending = handleSend.call(f.context, {}, f.payload, f.authorization, () => { confirmed = true })
    await entered.promise
    f.access.setAuthenticated(false)
    f.access.setAuthenticated(true)
    // 新登录本身可用，但已跨过注销边界的本次请求不能被复活。
    assert.doesNotThrow(() => f.access.createLease().assertCurrent())
    const rejected = assert.rejects(sending, (error: unknown) =>
      error instanceof AppError && (error as { code: string }).code === 'AUTH'
    )
    resume.resolve()
    await rejected
    assert.equal(f.submissions(), 0)
    assert.equal(confirmed, false)
    assert.deepEqual(f.events, [])
    assert.deepEqual(f.captures, [])
  })
}

void test('ChatService preserves admission and completion receipts for the current login lease', async () => {
  const f = fixture()
  let receipt: Promise<void> | undefined
  let returned = false
  const sending = handleSend.call(f.context, {}, f.payload, f.authorization, (completed) => {
    receipt = completed
  }).then(() => { returned = true })
  await f.submitted.promise
  assert.equal(f.submissions(), 1)
  assert.equal(returned, false)
  assert.equal(receipt, undefined)
  assert.deepEqual(f.events, [])
  assert.deepEqual(f.captures, [f.payload])

  f.accepted.resolve()
  await sending
  assert.equal(returned, true)
  assert.equal(receipt, f.completed.promise)
  assert.equal(f.events.length, 1)
  assert.equal(f.events[0][0], 'chat.send.accepted')
  let executionFinished = false
  const observing = (receipt as Promise<void> | undefined)!.then(() => { executionFinished = true })
  await Promise.resolve()
  assert.equal(executionFinished, false)
  f.completed.resolve()
  await observing
  assert.equal(executionFinished, true)
  assert.deepEqual(f.errors, [])
})
