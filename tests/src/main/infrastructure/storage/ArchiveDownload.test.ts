/** 通过 PluginStore 和真实 v2 ZIP 验证作者发行的写盘、校验、登记与清理。 */
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, expect, mock, test } from 'bun:test'
import JSZip from 'jszip'

import { FeatureArchiveLimits } from '../../../../../src/main/domain/rules/FeatureRules'
import type {
  ArchiveDownloadProgress,
  ArchiveIntegrity,
} from '../../../../../src/main/infrastructure/storage/ArchiveDownload'
import { FeatureImport } from '../../../../../src/main/infrastructure/storage/FeatureImport'
import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

const roots: string[] = []
const release = { id: '@publisher/notes', version: '1.2.3' }
const sample = Uint8Array.of(8, 16, 24)

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-author-archive-'))
  roots.push(root)
  return {
    root,
    staging: join(root, 'staging'),
    store: new PluginStore(root, join(root, 'catalog')),
    controller: new AbortController(),
  }
}

function integrity(bytes: Uint8Array): ArchiveIntegrity {
  return { size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function trackProgress() {
  const events: (number | 'verifying' | 'installing')[] = []
  const progress: ArchiveDownloadProgress = {
    received(bytes) {
      events.push(bytes)
    },
    verifying() {
      events.push('verifying')
    },
    installing() {
      events.push('installing')
    },
  }
  return { events, progress }
}

async function authorZip(): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    'feature.json',
    JSON.stringify({
      schemaVersion: 2,
      ...release,
      name: 'Notes',
      description: 'Local notes',
      hostApi: '^1.0.0',
      instructions: 'guide.md',
    })
  )
  zip.file('guide.md', 'Author instructions')
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

test('首块进度对应已落盘字节，完整校验后由 FeatureImport 登记受控 v2 ZIP', async () => {
  const {
    root,
    store,
    staging,
    controller: { signal },
  } = await fixture()
  const importer = new FeatureImport(join(root, 'import-staging'))
  const bytes = await authorZip()
  const first = bytes.subarray(0, 13)
  const received = Promise.withResolvers<void>()
  const { events, progress } = trackProgress()
  let source!: ReadableStreamDefaultController<Uint8Array>
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller
        controller.enqueue(first)
      },
    })
  )
  const installing = store.withAuthorArchive(
    response,
    integrity(bytes),
    signal,
    {
      ...progress,
      received(count) {
        progress.received(count)
        received.resolve()
      },
    },
    async (path) => {
      expect(path.endsWith('.zip')).toBe(true)
      expect(await readFile(path)).toEqual(Buffer.from(bytes))
      if (process.platform !== 'win32') {
        expect((await stat(path)).mode & 0o777).toBe(0o600)
        expect((await stat(dirname(path))).mode & 0o777).toBe(0o700)
      }
      const imported = await importer.prepare(path, signal, undefined, release)
      try {
        expect(imported.definition.author?.schemaVersion).toBe(2)
        expect(
          await importer.readInstructions(imported.directory, imported.definition.instructions)
        ).toBe('Author instructions')
        return imported.definition.distributionId
      } finally {
        await imported.release()
      }
    }
  )
  await Promise.race([received.promise, installing])
  try {
    const [directory] = await readdir(staging)
    const [name] = await readdir(join(staging, directory!))
    expect(await readFile(join(staging, directory!, name!))).toEqual(Buffer.from(first))
    expect(events).toEqual([13])
  } finally {
    source.enqueue(bytes.subarray(13, 51))
    source.enqueue(bytes.subarray(51))
    source.close()
  }
  expect(await installing).toBe(release.id)
  expect(events).toEqual([13, 51, bytes.byteLength, 'verifying', 'installing'])
  expect(await readdir(staging)).toEqual([])
  expect(await readdir(join(root, 'import-staging'))).toEqual([])
})

for (const [name, expected, code, events] of [
  [
    '发行长度超过硬上限',
    { ...integrity(sample), size: FeatureArchiveLimits.archiveBytes + 1 },
    'LIMIT',
    [],
  ],
  ['非法发行长度', { ...integrity(sample), size: 1.5 }, 'VALIDATION', []],
  ['实收超过声明', { ...integrity(sample), size: 2 }, 'LIMIT', []],
  ['实收不足', { ...integrity(sample), size: 4 }, 'VALIDATION', [3, 'verifying']],
  [
    '等长但摘要不符',
    { ...integrity(sample), sha256: '0'.repeat(64) },
    'VALIDATION',
    [3, 'verifying'],
  ],
] as const) {
  test(`${name}时清理 ZIP 且不进入安装`, async () => {
    const {
      store,
      staging,
      controller: { signal },
    } = await fixture()
    const tracking = trackProgress()
    const register = mock(async () => {})
    await expect(
      store.withAuthorArchive(new Response(sample), expected, signal, tracking.progress, register)
    ).rejects.toMatchObject({ code })
    expect(tracking.events).toEqual([...events])
    expect(register).not.toHaveBeenCalled()
    expect(await readdir(staging)).toEqual([])
  })
}

test('HTTP 错误、无正文和正文传输失败均不交给登记方', async () => {
  const {
    store,
    staging,
    controller: { signal },
  } = await fixture()
  const register = mock(async () => {})
  const tracking = trackProgress()
  const transferError = new Error('Interrupted transfer')
  for (const [response, error] of [
    [new Response(sample, { status: 503 }), { code: 'NETWORK' }],
    [new Response(null, { status: 204 }), { code: 'NETWORK' }],
    [
      new Response(
        new ReadableStream({
          start(stream) {
            stream.error(transferError)
          },
        })
      ),
      transferError,
    ],
  ] as const) {
    await expect(
      store.withAuthorArchive(response, integrity(sample), signal, tracking.progress, register)
    ).rejects.toMatchObject(error)
    expect(await readdir(staging)).toEqual([])
  }
  expect(register).not.toHaveBeenCalled()
  expect(tracking.events).toEqual([])
})

test('作者发行响应若带非 HTTPS 最终地址，则取消正文并拒绝登记', async () => {
  const {
    store,
    controller: { signal },
  } = await fixture()
  const cancel = mock(() => {})
  const response = new Response(new ReadableStream({ cancel }))
  Object.defineProperty(response, 'url', { value: 'http://release.invalid/notes.zip' })
  const register = mock(async () => {})
  await expect(
    store.withAuthorArchive(response, integrity(sample), signal, undefined, register)
  ).rejects.toMatchObject({ code: 'SECURITY' })
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(register).not.toHaveBeenCalled()
})

test('等待下一块时可直接取消未绑定 signal 的响应并回收部分 ZIP', async () => {
  const { store, staging, controller } = await fixture()
  const cancel = mock((_reason: unknown) => {})
  const received = Promise.withResolvers<void>()
  const tracking = trackProgress()
  const progress = {
    ...tracking.progress,
    received(bytes: number) {
      tracking.progress.received(bytes)
      received.resolve()
    },
  }
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(source) {
        source.enqueue(sample.subarray(0, 1))
      },
      cancel,
    })
  )
  const register = mock(async () => {})
  const installing = store.withAuthorArchive(
    response,
    integrity(sample),
    controller.signal,
    progress,
    register
  )
  await Promise.race([received.promise, installing])
  const reason = new Error('User cancelled the download')
  controller.abort(reason)
  await expect(installing).rejects.toBe(reason)
  expect(cancel).toHaveBeenCalledWith(reason)
  expect(tracking.events).toEqual([1])
  expect(register).not.toHaveBeenCalled()
  expect(await readdir(staging)).toEqual([])
})

for (const stage of ['before', 'verifying', 'installing'] as const) {
  test(`在 ${stage} 取消不会调用登记或留下临时文件`, async () => {
    const { store, staging, controller } = await fixture()
    const reason = new Error('User cancelled the installation')
    const cancel = () => controller.abort(reason)
    if (stage === 'before') cancel()
    const progress = trackProgress().progress
    if (stage !== 'before') progress[stage] = cancel
    const register = mock(async () => {})
    await expect(
      store.withAuthorArchive(
        new Response(sample),
        integrity(sample),
        controller.signal,
        progress,
        register
      )
    ).rejects.toBe(reason)
    expect(register).not.toHaveBeenCalled()
    expect(await readdir(staging)).toEqual([])
  })
}

test('并发登记各自持有临时 ZIP，回调拒绝只清理本次文件', async () => {
  const { store, staging, controller } = await fixture()
  const entered = Promise.withResolvers<string>()
  const finish = Promise.withResolvers<void>()
  const bytes = await authorZip()
  const start = <T>(register: (path: string) => Promise<T>) =>
    store.withAuthorArchive(
      new Response(new Uint8Array(bytes)),
      integrity(bytes),
      controller.signal,
      undefined,
      register
    )
  const first = start(async (path) => {
    entered.resolve(path)
    await finish.promise
    return 'registered'
  })
  const firstPath = await Promise.race([entered.promise, first])
  const registrationError = new Error('Registration failed')
  try {
    await expect(
      start(async (path) => {
        expect(dirname(path)).not.toBe(dirname(firstPath))
        expect(await readFile(path)).toEqual(Buffer.from(bytes))
        throw registrationError
      })
    ).rejects.toBe(registrationError)
    expect(await readdir(staging)).toHaveLength(1)
    expect(await readFile(firstPath)).toEqual(Buffer.from(bytes))
    // 已登记的回执由回调裁定，较晚到达的取消不能丢弃它。
    controller.abort()
  } finally {
    finish.resolve()
  }
  expect(await first).toBe('registered')
  expect(await readdir(staging)).toEqual([])
})
