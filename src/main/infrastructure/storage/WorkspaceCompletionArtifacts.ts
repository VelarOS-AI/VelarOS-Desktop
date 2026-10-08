import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { CompletionArtifactSnapshot, CompletionArtifactSource } from '@velaros-ai/velaros'

/** 独立核查只读取宿主工作区内完整、稳定的 UTF-8 普通文件。 */
interface WorkspaceCompletionArtifactsApi extends CompletionArtifactSource {}

/** 两次元数据向量及逐文件句柄核对覆盖读取期间的替换、修改和授权变化。 */
export class WorkspaceCompletionArtifacts implements WorkspaceCompletionArtifactsApi {
  private readonly providerId = `desktop-workspace-review:${randomUUID()}`

  public constructor(private readonly root: string) {}

  public async capture(
    identities: readonly string[],
    maxBytes: number,
    signal: AbortSignal
  ): Promise<CompletionArtifactSnapshot> {
    signal.throwIfAborted()
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      maxBytes > 1_000_000 ||
      identities.length > 32 ||
      new Set(identities).size !== identities.length
    )
      throw new AppError(
        'VALIDATION',
        'Invalid completion review byte budget or artifact identities'
      )
    const materials: Array<{ identity: string; text: string }> = []
    const issues: string[] = []
    const artifacts: Array<{ identity: string; revision: string; contentHash: string }> = []
    const snapshots = new Map<string, string>()
    const metadata = async (path: string, directory: boolean): Promise<string> => {
      signal.throwIfAborted()
      const value = await lstat(path, { bigint: true })
      if (value.isSymbolicLink() || (directory ? !value.isDirectory() : !value.isFile()))
        throw new AppError(
          'PERMISSION',
          'Artifact paths must contain only regular directories and files'
        )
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
      const targets = identities.map((identity) => {
        if (!identity.startsWith('file:') || identity.includes('\0'))
          throw new AppError('VALIDATION', 'Artifact identities must use the file: path prefix')
        const requested = identity.slice(5)
        if (!requested.trim()) throw new AppError('VALIDATION', 'Artifact paths must not be empty')
        // 宿主传入路径可能经过 /var 等系统别名，身份仍按原工作区作相对映射。
        const normalized = isAbsolute(requested)
          ? relative(resolve(this.root), requested)
          : requested
        const path = resolve(root, normalized)
        const scoped = relative(root, path)
        if (!scoped || scoped === '..' || scoped.startsWith(`..${sep}`) || isAbsolute(scoped))
          throw new AppError('PERMISSION', 'Artifact path is outside the current workspace')
        let parent = dirname(path)
        while (parent !== root) {
          directories.add(parent)
          parent = dirname(parent)
        }
        return { identity, path }
      })
      for (const path of directories) snapshots.set(path, await metadata(path, true))
      // 先固定全部文件的代次，再逐文件读取，最后一起核对，避免混合两个时间点的快照。
      for (const target of targets) {
        try {
          snapshots.set(target.path, await metadata(target.path, false))
        } catch (error) {
          Log.tag('CompletionArtifacts').debug('产物元数据读取留下核查缺口', { error })
          issues.push(`${target.identity}: ${AppError.getMessage(error)}`)
        }
      }
      for (const { identity, path } of targets) {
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
            if (stat.size > BigInt(remaining))
              throw new AppError('LIMIT', 'Complete artifact exceeds the current read budget')
            const bytes = Buffer.alloc(Number(stat.size) + 1)
            let offset = 0
            while (offset < bytes.length) {
              signal.throwIfAborted()
              const read = await handle.read(bytes, offset, bytes.length - offset, offset)
              if (read.bytesRead === 0) break
              offset += read.bytesRead
            }
            if (BigInt(offset) !== stat.size)
              throw new AppError('CONFLICT', 'Artifact size changed while reading')
            const content = bytes.subarray(0, offset)
            const nulOffset = content.indexOf(0)
            if (nulOffset >= 0)
              throw new AppError(
                'UNAVAILABLE',
                `Artifact contains a NUL byte at offset ${nulOffset}; inspect the file contents and use a binary artifact adapter when needed`
              )
            const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content)
            remaining -= offset
            const hash = createHash('sha256').update(content).digest('hex')
            materials.push({ identity, text })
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
      if (!isEmpty(issues)) return { fingerprint: { status: 'unknown' }, materials, issues }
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
}
