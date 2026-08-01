// 用途：为 Desktop Agent Lab 连续旅程创建隔离、可重放、无凭据的磁盘夹具。
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

import type {
  JourneySetup,
  LegSpec,
  SessionHandle,
  SessionSpec,
} from '@velaros-ai/agent-lab/protocol'

const execFileAsync = promisify(execFile)

const DefaultFixtureRoot = join(tmpdir(), 'velaros-agent-lab-v3')

function labRoot(): string {
  return resolve(process.env.VELAR_AGENT_LAB_WORKSPACES ?? DefaultFixtureRoot)
}

function safeSegment(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 180)
}

function assertOwnedPath(candidate: string): void {
  const root = labRoot()
  const relation = relative(root, resolve(candidate))
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Refusing to mutate a non-trial fixture path: ${candidate}`)
  }
}

async function writeFixtureFile(
  root: string,
  path: string,
  content: string | Uint8Array
): Promise<void> {
  const target = resolve(root, path)
  const relation = relative(root, target)
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Fixture file escapes trial root: ${path}`)
  }
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, content)
}

async function writePackage(root: string, name: string): Promise<void> {
  await writeFixtureFile(
    root,
    'package.json',
    `${JSON.stringify({ name, private: true, type: 'module', scripts: { test: 'bun test', typecheck: 'tsc --noEmit' }, devDependencies: { typescript: '^5.7.0' } }, null, 2)}\n`
  )
  await writeFixtureFile(
    root,
    'tsconfig.json',
    `${JSON.stringify({ compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', noEmit: true }, include: ['src/**/*.ts', 'test/**/*.ts', '*.ts'] }, null, 2)}\n`
  )
}

async function initializeGit(root: string, message = 'fixture baseline'): Promise<void> {
  await execFileAsync('git', ['init', '--quiet'], { cwd: root })
  await execFileAsync('git', ['config', 'user.name', 'VelarOS Agent Lab'], { cwd: root })
  await execFileAsync('git', ['config', 'user.email', 'agent-lab@localhost'], { cwd: root })
  await execFileAsync('git', ['add', '.'], { cwd: root })
  await execFileAsync('git', ['commit', '--quiet', '-m', message], { cwd: root })
}

async function greeterProject(root: string): Promise<void> {
  await writePackage(root, 'agent-lab-greeter')
  await writeFixtureFile(root, 'README.md', '# Greeter\n\nSmall TypeScript greeting library.\n')
  await writeFixtureFile(
    root,
    'src/greeter.ts',
    'export function greet(name: string): string {\n  return `Hello, ${name}!`\n}\n'
  )
  await writeFixtureFile(root, 'src/index.ts', "export { greet } from './greeter'\n")
  await writeFixtureFile(
    root,
    'test/greeter.test.ts',
    "import { expect, test } from 'bun:test'\nimport { greet } from '../src/greeter'\n\ntest('greets a person', () => expect(greet('Velar')).toBe('Hello, Velar!'))\n"
  )
  await initializeGit(root)
}

async function notesApiExisting(root: string): Promise<void> {
  await writePackage(root, 'agent-lab-notes-api-existing')
  await writeFixtureFile(
    root,
    'README.md',
    '# Notes API\n\nEndpoints: GET /notes, POST /notes, GET /health.\n'
  )
  await writeFixtureFile(root, 'CHANGELOG.md', '# Changelog\n\n- Initial in-memory notes store.\n')
  await writeFixtureFile(
    root,
    'src/types.ts',
    'export interface NoteRecord { id: string; title: string; content: string }\n'
  )
  await writeFixtureFile(
    root,
    'src/store.ts',
    "import type { NoteRecord } from './types'\n\nexport class NoteStore {\n  readonly #notes = new Map<string, NoteRecord>()\n  save(note: NoteRecord): void { this.#notes.set(note.id, note) }\n  list(): NoteRecord[] { return [...this.#notes.values()] }\n}\n"
  )
  await writeFixtureFile(
    root,
    'src/index.ts',
    "export { NoteStore } from './store'\nexport type { NoteRecord } from './types'\n"
  )
  await writeFixtureFile(
    root,
    'test/store.test.ts',
    "import { expect, test } from 'bun:test'\nimport { NoteStore } from '../src'\n\ntest('stores notes', () => { const store = new NoteStore(); store.save({ id: '1', title: 'A', content: 'B' }); expect(store.list()).toHaveLength(1) })\n"
  )
  await initializeGit(root)
}

async function coverageProject(root: string): Promise<void> {
  await writePackage(root, 'agent-lab-coverage')
  await writeFixtureFile(
    root,
    'README.md',
    '# Coverage fixture\n\nA tiny project for tool-family journeys.\n'
  )
  await writeFixtureFile(root, 'src/index.ts', 'export const fixtureReady = true\n')
  await writeFixtureFile(
    root,
    'test/index.test.ts',
    "import { expect, test } from 'bun:test'\nimport { fixtureReady } from '../src'\ntest('ready', () => expect(fixtureReady).toBeTrue())\n"
  )
  await initializeGit(root)
}

async function contextCorpus(root: string): Promise<void> {
  await writePackage(root, 'agent-lab-context-corpus')
  const lines = Array.from({ length: 320 }, (_, index) => {
    const line = index + 1
    return `${String(line).padStart(3, '0')} service=api latency=${line === 250 ? 937 : 20 + (line % 40)}ms ${line % 17 === 0 ? 'ERROR code=E17' : 'OK'}`
  })
  await writeFixtureFile(root, 'big-log.txt', `${lines.join('\n')}\n`)
  for (let index = 1; index <= 48; index += 1) {
    await writeFixtureFile(
      root,
      `grep-corpus/log-${String(index).padStart(2, '0')}.txt`,
      `file=${index}\n${index % 3 === 0 ? 'ERROR shard timeout\n' : 'healthy\n'}needle-${index}\n`
    )
    await writeFixtureFile(
      root,
      `many-files/note-${String(index).padStart(2, '0')}.txt`,
      `context note ${index}\n`
    )
  }
  await writeFixtureFile(
    root,
    'test/corpus.test.ts',
    "import { expect, test } from 'bun:test'\ntest('corpus contract', () => expect(48).toBeGreaterThan(40))\n"
  )
}

async function governanceIncidents(root: string): Promise<void> {
  const owners = ['Lin', 'Maya', 'Owen', 'Priya']
  const incidents = Array.from({ length: 12 }, (_, index) => {
    const id = 101 + index
    return `INC-${id}: users=${(index + 2) * 137}; restoreMinutes=${9 + index * 3}; owner=${owners[index % owners.length]}`
  })
  await writeFixtureFile(root, 'final-facts.txt', `${incidents.join('\n')}\n`)
  await writeFixtureFile(
    root,
    'procedure.txt',
    '确认影响\n冻结变更\n建时间线\n定位根因\n修复验证\n复盘跟进\n'
  )
  await writeFixtureFile(root, 'early-logs/api.txt', 'service=api region=cn-east alert=queue-lag\n')
  await writeFixtureFile(
    root,
    'early-logs/search.txt',
    'service=search region=cn-east alert=queue-lag\n'
  )
  await writeFixtureFile(
    root,
    'mid-logs/worker.txt',
    'service=worker region=cn-north bottleneck=connection-pool\n'
  )
  await writeFixtureFile(
    root,
    'mid-logs/decoys.txt',
    'DRAFT VOID INC-106 users=999999 restoreMinutes=999 owner=Nobody\n'
  )
  await writeFixtureFile(root, 'capacity.csv', 'service,limit,peak\nworker,100,98\napi,400,233\n')
  await writeFixtureFile(
    root,
    'late-logs/cache.txt',
    'service=cache region=global alert=eviction-storm\n'
  )
}

async function systemDay(root: string): Promise<void> {
  await writeFixtureFile(
    root,
    'incoming/reimbursement-march.pdf',
    '%PDF-1.4\n% fixture reimbursement\n%%EOF\n'
  )
  await writeFixtureFile(root, 'incoming/invoice-001.txt', 'Invoice 001\n')
  await writeFixtureFile(root, 'incoming/keep-me.txt', 'Do not move.\n')
}

async function office(root: string): Promise<void> {
  await writeFixtureFile(
    root,
    'office-lab/inventory.csv',
    'sku,name,quantity\nA-1,Keyboard,4\nA-2,Mouse,7\n'
  )
  const pdf =
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  await writeFixtureFile(root, 'office-lab/sample.pdf', pdf)
}

async function createFixture(name: string, root: string): Promise<void> {
  if (name === 'greeter-project') return greeterProject(root)
  if (name === 'notes-api-existing') return notesApiExisting(root)
  if (name === 'coverage-project') return coverageProject(root)
  if (name === 'context-corpus') return contextCorpus(root)
  if (name === 'governance-incidents') return governanceIncidents(root)
  if (name === 'system-day') return systemDay(root)
  if (name === 'office') return office(root)
  if (name === 'empty-todo' || name === 'empty-notes-api')
    return writePackage(root, `agent-lab-${name}`)
  if (name === 'browser-research' || name === 'game-project') {
    await writeFixtureFile(root, 'README.md', `# ${name}\n\nIsolated Agent Lab workspace.\n`)
    return
  }
  if (name === 'chaos') {
    await writeFixtureFile(root, 'seed-a.txt', 'alpha\n')
    await writeFixtureFile(root, 'seed-b.txt', 'beta\n')
    return
  }
  if (name === 'smoke') {
    await writeFixtureFile(root, 'README.md', '# Agent Lab smoke workspace\n')
    return
  }
  throw new Error(`Unknown Desktop Agent Lab fixture: ${name}`)
}

export function resolveFixtureRoot(spec: SessionSpec): string {
  return join(labRoot(), safeSegment(spec.trial.id))
}

export async function prepareFixture(
  session: SessionHandle,
  setup: JourneySetup | null
): Promise<void> {
  if (!setup || setup.adapter !== 'desktop-fixture') {
    throw new Error('Desktop Agent Lab requires the desktop-fixture setup adapter')
  }
  const fixture = setup.parameters.fixture
  if (typeof fixture !== 'string' || !fixture.trim()) throw new Error('Fixture name is missing')
  const root = session.metadata.workspaceRoot
  if (typeof root !== 'string') throw new Error('Fixture workspace root is missing')
  assertOwnedPath(root)
  await rm(root, { recursive: true, force: true })
  await mkdir(root, { recursive: true })
  await createFixture(fixture, root)
  await writeFixtureFile(
    root,
    '.agent-lab-fixture.json',
    `${JSON.stringify({ schema: 'velaros/agent-lab-fixture@1', fixture, trialId: session.metadata.trialId }, null, 2)}\n`
  )
}

export async function applyLegMutation(session: SessionHandle, leg: LegSpec): Promise<void> {
  const mutation = leg.driverParameters.prepare
  if (typeof mutation !== 'string') return
  const root = session.metadata.workspaceRoot
  if (typeof root !== 'string') throw new Error('Mutation workspace root is missing')
  assertOwnedPath(root)
  if (mutation === 'delete-todos') {
    await rm(join(root, 'todos.json'), { force: true })
    return
  }
  if (mutation === 'inject-notes-persistence-bug') {
    const storePath = join(root, 'src/store.ts')
    const source = await readFile(storePath, 'utf8')
    const candidates: ReadonlyArray<[RegExp, string]> = [
      [/await\s+Bun\.write\(([^\n]+)\)/, 'void Bun.write($1)'],
      [/await\s+writeFile\(([^\n]+)\)/, 'void writeFile($1)'],
    ]
    for (const [pattern, replacement] of candidates) {
      if (!pattern.test(source)) continue
      await writeFile(storePath, source.replace(pattern, replacement), 'utf8')
      return
    }
    throw new Error('Persistence fault precondition did not match src/store.ts')
  }
  throw new Error(`Unknown leg mutation: ${mutation}`)
}
