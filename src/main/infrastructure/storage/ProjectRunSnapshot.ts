import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { createTwoFilesPatch, diffLines } from 'diff'

import { Log } from '@velaros-ai/velaros/core'
import {
  createIgnorePolicy,
  DiscoverySkippedDirectoryNames,
  type IgnorePolicyApi,
} from '@velaros-ai/velaros/core/path-rules'
import { textCodec } from '@velaros-ai/velaros/core/text-files'

import {
  ConversationRunChangesLimits as Limits,
  type ConversationRunFileChange,
  type RunFileChanges,
} from '../../../shared/conversation/ConversationRunChanges'
import { parseProjectGitStatus } from '../../domain/rules/ProjectFilesRules'

interface FileVersion {
  hash: string
  text: Nullable<string>
  binary: boolean
}

interface ProjectSnapshot {
  files: Map<string, FileVersion>
  complete: boolean
}

const ScanLimits = {
  files: 50_000,
  bytes: 256 * 1024 * 1024,
  text: 32 * 1024 * 1024,
  fileBytes: 64 * 1024 * 1024,
  fileText: 1024 * 1024,
}
const skipDirectories = new Set(DiscoverySkippedDirectoryNames)
const executeFile = promisify(execFile)
const log = Log.tag('ProjectRunSnapshot')

/** 在 worker 中读取单轮项目文件基线；正文有界，不从不完整扫描推断新增或删除。 */
export class ProjectRunSnapshot {
  private before?: ProjectSnapshot
  private after?: ProjectSnapshot
  private dirty: Nullable<string[]> = null
  private readonly ignore: IgnorePolicyApi

  public constructor(private readonly root: string) {
    this.ignore = createIgnorePolicy(root, { rulesFrom: 'repository' })
  }

  public async ready(signal?: AbortSignal): Promise<void> {
    this.dirty = await readDirtyPaths(this.root)
    this.before = await scanProject(this.root, this.ignore, signal)
  }

  public async capture(signal?: AbortSignal): Promise<void> {
    this.after = await scanProject(this.root, this.ignore, signal)
  }

  public finish(): { baselineDirtyPaths: Nullable<string[]>; observed: RunFileChanges } {
    const before = this.before
    const after = this.after
    const observed: RunFileChanges = { files: [], omittedFiles: 0, error: null }
    if (!before || !after) {
      observed.error = 'Project observation is unavailable.'
      return { baselineDirtyPaths: this.dirty, observed }
    }
    if (!before.complete || !after.complete) observed.error = 'Project observation is incomplete.'
    let patchChars = 0
    let patchFiles = 0
    for (const path of [...new Set([...before.files.keys(), ...after.files.keys()])].sort()) {
      const previous = before.files.get(path)
      const current = after.files.get(path)
      if (previous?.hash === current?.hash) continue
      if ((!previous && !before.complete) || (!current && !after.complete)) continue
      if (observed.files.length >= Limits.files) {
        observed.omittedFiles++
        continue
      }
      const oldText = previous ? previous.text : ''
      const newText = current ? current.text : ''
      const binary = !!(previous?.binary || current?.binary)
      const file: ConversationRunFileChange = {
        root: this.root,
        path,
        status: !previous ? 'added' : !current ? 'deleted' : 'modified',
        additions: 0,
        deletions: 0,
        binary,
        patches: [],
        patchOmitted: true,
        statsOmitted: binary || oldText === null || newText === null,
      }
      if (!file.statsOmitted && oldText !== null && newText !== null) {
        const parts = diffLines(oldText, newText, { timeout: 500 })
        if (!parts) file.statsOmitted = true
        for (const part of parts ?? []) {
          if (part.added) file.additions += part.count ?? 0
          if (part.removed) file.deletions += part.count ?? 0
        }
        const patch =
          file.additions + file.deletions <= Limits.patchLinesPerFile
            ? createTwoFilesPatch(
                `a/${path}`,
                `b/${path}`,
                oldText,
                newText,
                undefined,
                undefined,
                { timeout: 500 }
              )
            : undefined
        if (
          patch &&
          patchFiles < Limits.patchFiles &&
          patch.length <= Limits.patchCharsPerFile &&
          patchChars + patch.length <= Limits.patchCharsTotal
        ) {
          file.patches = [patch]
          file.patchOmitted = false
          patchChars += patch.length
          patchFiles++
        }
      }
      observed.files.push(file)
    }
    return { baselineDirtyPaths: this.dirty, observed }
  }
}

async function scanProject(
  root: string,
  policy: IgnorePolicyApi,
  signal?: AbortSignal
): Promise<ProjectSnapshot> {
  const snapshot: ProjectSnapshot = { files: new Map(), complete: true }
  const directories = ['']
  let bytes = 0
  let textBytes = 0
  let visited = 0
  for (const directory of directories) {
    signal?.throwIfAborted()
    try {
      const entries = (await readdir(join(root, directory), { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name)
      )
      const ignored = await policy.ignoredAmong(
        entries.map((entry) => ({
          absolutePath: join(root, directory, entry.name),
          isDirectory: entry.isDirectory(),
        }))
      )
      for (const entry of entries) {
        signal?.throwIfAborted()
        const path = directory ? `${directory}/${entry.name}` : entry.name
        const absolutePath = join(root, path)
        if (
          ignored.has(absolutePath) ||
          (entry.isDirectory() && skipDirectories.has(entry.name)) ||
          entry.name === '.git'
        )
          continue
        if (++visited > ScanLimits.files || bytes >= ScanLimits.bytes) {
          snapshot.complete = false
          return snapshot
        }
        if (entry.isDirectory()) {
          directories.push(path)
          continue
        }
        try {
          const stat = await lstat(absolutePath)
          if (stat.isSymbolicLink()) {
            snapshot.files.set(path, {
              hash: `link:${await readlink(absolutePath)}`,
              text: null,
              binary: true,
            })
            continue
          }
          if (!stat.isFile()) continue
          if (stat.size > ScanLimits.fileBytes || bytes + stat.size > ScanLimits.bytes) {
            snapshot.complete = false
            continue
          }
          const hash = createHash('sha256')
          const chunks: Buffer[] = []
          let fileBytes = 0
          const keepText =
            stat.size <= ScanLimits.fileText && textBytes + stat.size <= ScanLimits.text
          const stream = createReadStream(absolutePath, { signal })
          for await (const chunk of stream) {
            const buffer = chunk as Buffer
            fileBytes += buffer.length
            bytes += buffer.length
            if (fileBytes > ScanLimits.fileBytes || bytes > ScanLimits.bytes) {
              stream.destroy()
              break
            }
            hash.update(buffer)
            if (keepText) chunks.push(buffer)
          }
          const final = await lstat(absolutePath)
          if (
            fileBytes !== stat.size ||
            stat.size !== final.size ||
            stat.mtimeMs !== final.mtimeMs
          ) {
            snapshot.complete = false
            continue
          }
          const decoded = keepText ? textCodec.decode(Buffer.concat(chunks)) : null
          const text = decoded?.content ?? null
          if (text !== null) textBytes += fileBytes
          snapshot.files.set(path, { hash: hash.digest('hex'), text, binary: keepText && !decoded })
        } catch (error) {
          if (signal?.aborted) throw error
          log.debug('项目文件观察失败', { path, error })
          snapshot.complete = false
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      log.caught('项目目录观察失败', error)
      snapshot.complete = false
    }
  }
  return snapshot
}

async function readDirtyPaths(root: string): Promise<Nullable<string[]>> {
  try {
    const options = { cwd: root, windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }
    const { stdout: prefix } = await executeFile('git', ['rev-parse', '--show-prefix'], options)
    const { stdout } = await executeFile(
      'git',
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', '.'],
      options
    )
    return parseProjectGitStatus(stdout, prefix.trim()).map(({ path }) => path)
  } catch (error) {
    if (/not a git repository/iu.test(String((error as { stderr?: string }).stderr))) return []
    log.caught('项目 Git 基线读取失败', error)
    return null
  }
}
