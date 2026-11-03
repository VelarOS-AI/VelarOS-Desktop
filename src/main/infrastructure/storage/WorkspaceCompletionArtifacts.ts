import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

import type { CompletionArtifactSnapshot, CompletionArtifactSource } from '@velaros-ai/velaros'
import { isEmpty, Log, optionalWhen } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

/** 独立核查读取工作区内稳定的普通文件；大文件只传递完整字节哈希及元数据。 */
interface WorkspaceCompletionArtifactsApi extends CompletionArtifactSource {}

/** 两次元数据向量及逐文件句柄核对覆盖读取期间的替换、修改和授权变化。 */
export class WorkspaceCompletionArtifacts implements WorkspaceCompletionArtifactsApi {
  private readonly providerId = `desktop-workspace-review:${randomUUID()}`

  /** 缺失位置的目录提示预算；不递归遍历，也不把条目当作内容证据。 */
  private readonly locationLimits = {
    directories: 8,
    entriesPerDirectory: 64,
    entries: 256,
    bytes: 16_384,
  }

  public constructor(private readonly root: string) {}

  public async capture(
    identities: readonly string[],
    maxBytes: number,
    signal: AbortSignal
  ): Promise<CompletionArtifactSnapshot> {
    if (maxBytes > 1_000_000)
      throw new AppError('VALIDATION', 'Inline artifact budget exceeds 1000000 bytes')
    return this.captureSnapshot(identities, maxBytes, signal)
  }

  public async read(
    identity: string,
    expected: CompletionArtifactSnapshot['fingerprint'],
    maxBytes: number,
    signal: AbortSignal
  ): Promise<CompletionArtifactSnapshot> {
    signal.throwIfAborted()
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16_777_216)
      throw new AppError('VALIDATION', 'Evidence source budget must be 1..16777216 bytes')
    if (
      expected.status !== 'versioned' ||
      expected.providerId !== this.providerId ||
      !expected.artifacts.some((artifact) => artifact.identity === identity)
    )
      throw new AppError('PERMISSION', 'Evidence identity is not authorized in this snapshot')
    const identities = expected.artifacts.map((artifact) => artifact.identity)
    const before = await this.captureSnapshot(identities, 8192, signal)
    if (!this.sameSnapshot(expected, before.fingerprint))
      throw new AppError('STALE', 'Artifact generation, directory binding or authorization changed')
    // 单文件原文有独立内存上限；前后均核对完整授权集合，不把局部哈希当作整个快照。
    const selected = await this.captureSnapshot([identity], maxBytes, signal)
    const after = await this.captureSnapshot(identities, 8192, signal)
    if (!this.sameSnapshot(expected, after.fingerprint))
      throw new AppError('STALE', 'Artifact generation, directory binding or authorization changed')
    const material = selected.materials.find((entry) => entry.identity === identity)
    const actual =
      selected.fingerprint.status === 'versioned'
        ? selected.fingerprint.artifacts.find((entry) => entry.identity === identity)
        : undefined
    const target = expected.artifacts.find((entry) => entry.identity === identity)!
    if (
      actual &&
      (actual.contentHash !== target.contentHash || actual.revision !== target.revision)
    )
      throw new AppError('STALE', 'Artifact changed during on-demand reading')
    return {
      fingerprint: after.fingerprint,
      materials: selected.materials,
      issues:
        !material || material.metadata || !isEmpty(selected.issues)
          ? [...selected.issues, '完整 UTF-8 原文不可用或超过本次读取字节上限']
          : [],
    }
  }

  private sameSnapshot(
    before: CompletionArtifactSnapshot['fingerprint'],
    after: CompletionArtifactSnapshot['fingerprint']
  ): boolean {
    return (
      before.status === 'versioned' &&
      after.status === 'versioned' &&
      before.providerId === after.providerId &&
      before.token === after.token &&
      before.authorization === after.authorization &&
      JSON.stringify(before.artifacts) === JSON.stringify(after.artifacts)
    )
  }

  private async captureSnapshot(
    identities: readonly string[],
    maxBytes: number,
    signal: AbortSignal
  ): Promise<CompletionArtifactSnapshot> {
    signal.throwIfAborted()
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      maxBytes > 16_777_216 ||
      identities.length > 32 ||
      new Set(identities).size !== identities.length
    )
      throw new AppError(
        'VALIDATION',
        'Invalid completion review byte budget or artifact identities'
      )
    const materials: Array<CompletionArtifactSnapshot['materials'][number]> = []
    const issues: string[] = []
    const artifacts: Array<{ identity: string; revision: string; contentHash: string }> = []
    const snapshots = new Map<string, string>()
    const minimumBytes = new Map<string, number>()
    const locationDirectories = new Set<string>()
    const metadata = async (path: string, directory: boolean): Promise<string> => {
      signal.throwIfAborted()
      const value = await lstat(path, { bigint: true })
      if (!directory && value.isDirectory() && !value.isSymbolicLink())
        locationDirectories.add(path)
      if (value.isSymbolicLink() || (directory ? !value.isDirectory() : !value.isFile()))
        throw new AppError(
          'PERMISSION',
          'Artifact paths must contain only regular directories and files'
        )
      if (!directory) {
        const bytes = Number(value.size)
        minimumBytes.set(
          path,
          Math.min(bytes, Buffer.byteLength(JSON.stringify({ bytes, sha256: '0'.repeat(64) })))
        )
      }
      return JSON.stringify(
        [
          value.dev,
          value.ino,
          value.mode,
          value.uid,
          value.gid,
          value.size,
          value.mtimeNs,
          value.ctimeNs,
          value.birthtimeNs,
        ].map(String)
      )
    }
    try {
      const root = await realpath(this.root)
      let remaining = maxBytes
      const directories = new Set([root])
      const targets: Array<{ identity: string; path: string }> = []
      snapshots.set(root, await metadata(root, true))
      // 先固定全部文件的代次，再逐文件读取，最后一起核对，避免混合两个时间点的快照。
      for (const identity of identities) {
        let locationDirectory: string | undefined
        try {
          if (!identity.startsWith('file:') || identity.includes('\0'))
            throw new AppError('VALIDATION', 'Artifact identities must use the file: path prefix')
          const requested = identity.slice(5)
          if (!requested.trim())
            throw new AppError('VALIDATION', 'Artifact paths must not be empty')
          // 宿主传入路径可能经过 /var 等系统别名，身份仍按原工作区作相对映射。
          const normalized = isAbsolute(requested)
            ? relative(resolve(this.root), requested)
            : requested
          const path = resolve(root, normalized)
          const scoped = relative(root, path)
          if (!scoped || scoped === '..' || scoped.startsWith(`..${sep}`) || isAbsolute(scoped))
            throw new AppError('PERMISSION', 'Artifact path is outside the current workspace')
          locationDirectory = root
          const parents: string[] = []
          for (let parent = dirname(path); parent !== root; parent = dirname(parent))
            parents.push(parent)
          // 从根逐层核对，单个缺失或越界身份不能遮蔽同批次内可读的证据。
          for (const parent of parents.reverse()) {
            if (!snapshots.has(parent)) snapshots.set(parent, await metadata(parent, true))
            directories.add(parent)
            locationDirectory = parent
          }
          snapshots.set(path, await metadata(path, false))
          targets.push({ identity, path })
        } catch (error) {
          signal.throwIfAborted()
          Log.tag('CompletionArtifacts').debug('产物元数据读取留下核查缺口', { error })
          issues.push(`${identity}: ${AppError.getMessage(error)}`)
          if (locationDirectory) locationDirectories.add(locationDirectory)
        }
      }
      let reserved = targets.reduce((sum, target) => sum + (minimumBytes.get(target.path) ?? 0), 0)
      for (const { identity, path } of targets) {
        reserved -= minimumBytes.get(path) ?? 0
        const before = snapshots.get(path)
        if (!before) continue
        signal.throwIfAborted()
        try {
          const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
          try {
            const stat = await handle.stat({ bigint: true })
            const signature = JSON.stringify(
              [
                stat.dev,
                stat.ino,
                stat.mode,
                stat.uid,
                stat.gid,
                stat.size,
                stat.mtimeNs,
                stat.ctimeNs,
                stat.birthtimeNs,
              ].map(String)
            )
            if (signature !== before || !stat.isFile())
              throw new AppError('CONFLICT', 'Artifact changed before reading')
            if (stat.size > BigInt(Number.MAX_SAFE_INTEGER))
              throw new AppError('LIMIT', 'Artifact size cannot be represented exactly')
            // 先为其余文件保留正文或元数据的最小空间，避免前一文件耗尽整个材料预算。
            const metadataOnly = stat.size > BigInt(Math.max(0, remaining - reserved))
            const descriptor = { bytes: Number(stat.size), sha256: '0'.repeat(64) }
            if (metadataOnly && Buffer.byteLength(JSON.stringify(descriptor)) > remaining)
              throw new AppError('LIMIT', 'Artifact metadata exceeds the current read budget')
            const bytes = Buffer.alloc(metadataOnly ? 65_536 : Number(stat.size) + 1)
            const digest = createHash('sha256')
            let offset = 0
            while (metadataOnly || offset < bytes.length) {
              signal.throwIfAborted()
              const start = metadataOnly ? 0 : offset
              const read = await handle.read(bytes, start, bytes.length - start, offset)
              if (read.bytesRead === 0) break
              digest.update(bytes.subarray(start, start + read.bytesRead))
              offset += read.bytesRead
              if (BigInt(offset) > stat.size)
                throw new AppError('CONFLICT', 'Artifact size changed while reading')
            }
            if (BigInt(offset) !== stat.size)
              throw new AppError('CONFLICT', 'Artifact size changed while reading')
            const hash = digest.digest('hex')
            const metadata = { bytes: offset, sha256: hash }
            // UTF-8 源码可包含 NUL；大产物元数据不解码、不摘录正文，更不据此断言内容通过。
            const text = metadataOnly
              ? JSON.stringify(metadata)
              : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
                  bytes.subarray(0, offset)
                )
            remaining -= Buffer.byteLength(text)
            materials.push({ identity, text, metadata: optionalWhen(metadataOnly, metadata) })
            artifacts.push({
              identity,
              contentHash: hash,
              revision: createHash('sha256').update(before).digest('hex'),
            })
          } finally {
            await handle.close()
          }
        } catch (error) {
          signal.throwIfAborted()
          Log.tag('CompletionArtifacts').debug('完整产物读取留下核查缺口', { error })
          issues.push(`${identity}: ${AppError.getMessage(error)}`)
        }
      }
      for (const [path, before] of snapshots)
        if ((await metadata(path, directories.has(path))) !== before)
          issues.push(`${relative(root, path) || '.'}: 核查读取期间产物或目录发生变化`)
      if ((await realpath(this.root)) !== root) issues.push('核查读取期间工作区绑定变化')
      signal.throwIfAborted()
      if (!isEmpty(issues))
        return {
          fingerprint: { status: 'unknown' },
          materials,
          issues,
          locations: await this.locateDirectories(root, locationDirectories, metadata, signal),
        }
      const token = createHash('sha256')
        .update(JSON.stringify([...snapshots]))
        .digest('hex')
      return {
        fingerprint: {
          status: 'versioned',
          providerId: this.providerId,
          token,
          authorization: createHash('sha256')
            .update(JSON.stringify([root, [...snapshots]]))
            .digest('hex'),
          artifacts,
          cost: { coverage: 'complete', charges: [] },
        },
        materials,
        issues,
      }
    } catch (error) {
      signal.throwIfAborted()
      return {
        fingerprint: { status: 'unknown' },
        materials: [],
        issues: [AppError.getMessage(error)],
      }
    }
  }

  /** 前后核对根与全部父目录，拒绝符号链接或变更；提示中的文件仍需按完整快照重新取证。 */
  private async locateDirectories(
    root: string,
    candidates: ReadonlySet<string>,
    metadata: (path: string, directory: boolean) => Promise<string>,
    signal: AbortSignal
  ): Promise<NonNullable<CompletionArtifactSnapshot['locations']>> {
    const locations: Array<NonNullable<CompletionArtifactSnapshot['locations']>[number]> = []
    let observed = 0
    let bytes = 2
    for (const directory of candidates) {
      if (
        locations.length >= this.locationLimits.directories ||
        observed >= this.locationLimits.entries ||
        bytes >= this.locationLimits.bytes
      )
        break
      signal.throwIfAborted()
      try {
        const scoped = relative(root, directory)
        if (scoped === '..' || scoped.startsWith(`..${sep}`) || isAbsolute(scoped)) continue
        const chain = [directory]
        for (let parent = directory; parent !== root;) {
          parent = dirname(parent)
          chain.unshift(parent)
        }
        const before = []
        for (const path of chain) before.push(await metadata(path, true))
        const hint = {
          directory: relative(root, directory).split(sep).join('/') || '.',
          files: [] as string[],
          directories: [] as string[],
          truncated: false,
        }
        const baseBytes = Buffer.byteLength(JSON.stringify(hint)) + 1
        if (bytes + baseBytes > this.locationLimits.bytes) break
        bytes += baseBytes
        let entries = 0
        for await (const entry of await opendir(directory)) {
          signal.throwIfAborted()
          if (
            ++entries > this.locationLimits.entriesPerDirectory ||
            ++observed > this.locationLimits.entries
          ) {
            hint.truncated = true
            break
          }
          if (!entry.isFile() && !entry.isDirectory()) continue
          const path = relative(root, resolve(directory, entry.name)).split(sep).join('/')
          const identity = entry.isFile() ? `file:${path}` : path
          const added = Buffer.byteLength(JSON.stringify(identity)) + 1
          if (bytes + added > this.locationLimits.bytes) {
            hint.truncated = true
            break
          }
          bytes += added
          if (entry.isFile()) hint.files.push(identity)
          else hint.directories.push(identity)
        }
        const after = []
        for (const path of chain) after.push(await metadata(path, true))
        if (
          (await realpath(this.root)) !== root ||
          JSON.stringify(before) !== JSON.stringify(after)
        )
          continue
        locations.push(hint)
      } catch (error) {
        signal.throwIfAborted()
        Log.tag('CompletionArtifacts').debug('目录定位提示不可用，保留原证据缺口', { error })
      }
    }
    return locations
  }
}
