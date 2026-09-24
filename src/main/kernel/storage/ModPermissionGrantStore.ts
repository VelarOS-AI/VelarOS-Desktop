import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isArray, isEmpty, isPlainObject, isString, Log, stringifyPretty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { storagePathService } from '../../platform/bootstrap/assembly/SharedResources'

/**
 * Ring 0 权限授权的**落盘账本**：每个 mod 一份已授权权限位集合。
 *
 * ## 为什么是独立文件而不是 mod-registry.json 的一个节
 * 授权集与 pack 的启停/版本是两条独立的生命周期：卸载一个 mod 再装回来，用户不应该
 * 「莫名其妙还留着上次的授权」；而停用再启用不该要求重新授权。把它塞进注册表会让这两条
 * 语义纠缠在同一份写入里，且注册表的每次启停写盘都要顺带重写授权集——授权是安全数据，
 * 不该跟着一个高频写入的文件一起被覆盖。
 *
 * ## 粒度：per-mod × per-permission，批准不跨 mod 泛化
 * 一次批准只写一个 `(modId, permission)` 二元组。**没有**「批准 mod A 的 fs:read 就等于批准
 * mod B 的 fs:read」这种传播，也没有「批准 fs:read 顺带给 fs:write」的家族放大——
 * 权限位是不透明标识，宿主不解释它的包含关系（解释了就会有人写 `fs:*`）。
 *
 * ## 缓存与写盘
 * 判定路径（`isGranted`）是同步内存查表：权限判定不该有 IO 抖动，也不该因为盘上暂时读不到
 * 就 fail-open。首帧由 `load()` 从盘上灌入；`grant` / `revoke` 先改内存再落盘，写盘失败只记
 * 诊断——**内存里的授权仍然生效到本次进程结束**，因为用户确实点了同意；下次启动读不到就
 * 再问一次（fail-closed 方向的降级，不会静默放宽）。
 */

type ModPermissionGrantFile = Record<string, readonly string[]>

const ModPermissionGrantFileName = 'mod-permissions.json'

class DesktopModPermissionGrantStore {
  private readonly log = Log.tag('DesktopModPermissionGrantStore')
  private readonly grants = new Map<string, Set<string>>()
  private loaded = false
  private readonly revocations = new Map<string, number>()
  private persistenceTail: Promise<void> = Promise.resolve()

  private invalidate(modId: string, permission = ''): void {
    const key = `${modId}\u0000${permission}`
    this.revocations.set(key, (this.revocations.get(key) ?? 0) + 1)
  }

  public createGrantLease(modId: string, permission: string) {
    const modKey = `${modId}\u0000`
    const key = `${modId}\u0000${permission}`
    const modRevision = this.revocations.get(modKey)
    const revision = this.revocations.get(key)
    const isCurrent = () =>
      this.revocations.get(modKey) === modRevision && this.revocations.get(key) === revision
    return Object.freeze({
      isCurrent,
      grant: async (): Promise<boolean> => {
        if (!isCurrent()) return false
        await this.grant(modId, permission)
        return isCurrent() && this.isGranted(modId, permission)
      },
    })
  }

  public constructor(
    private readonly directory: string = storagePathService.getModPacksDir(),
    private readonly fileName: string = ModPermissionGrantFileName
  ) {}

  private get filePath(): string {
    return join(this.directory, this.fileName)
  }

  /** 启动时灌一次内存表；读不到（首次运行 / 文件损坏）按空表继续，等于全部未授权。 */
  public async load(): Promise<void> {
    this.grants.clear()
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const record: unknown = JSON.parse(raw)
      if (isPlainObject(record)) {
        for (const [modId, permissions] of Object.entries(record)) {
          if (!isArray(permissions)) continue
          const clean = permissions.filter(
            (value): value is string => isString(value) && !isEmpty(value)
          )
          if (!isEmpty(clean)) this.grants.set(modId, new Set(clean))
        }
      }
    } catch {
      // arch-guard:silent-catch-ok 首次运行没有这个文件是常态；损坏文件按「没有任何授权」处理（fail-closed），
      // 读不出来与读出空表对判定是同一件事，没有可供上层区分的行为。
    }
    this.loaded = true
  }

  /**
   * 判定用的同步查表。
   *
   * `load()` 之前一律返回 false：装配顺序出问题时应当表现为"什么都没授权、去问用户"，
   * 而不是"查不到就放行"。
   */
  public isGranted(modId: string, permission: string): boolean {
    if (!this.loaded) return false
    return !!this.grants.get(modId)?.has(permission)
  }

  public listGrantsForMod(modId: string): readonly string[] {
    return [...(this.grants.get(modId) ?? [])].sort()
  }

  public async grant(modId: string, permission: string): Promise<void> {
    const existing = this.grants.get(modId) ?? new Set<string>()
    if (existing.has(permission)) return
    existing.add(permission)
    this.grants.set(modId, existing)
    await this.persist()
  }

  /** 导入确认页的一次批准原子写入；不会把未勾选权限混进账本。 */
  public async grantMany(modId: string, permissions: readonly string[]): Promise<void> {
    const existing = this.grants.get(modId) ?? new Set<string>()
    let changed = false
    for (const permission of permissions) {
      const normalized = permission.trim()
      if (isEmpty(normalized) || existing.has(normalized)) continue
      existing.add(normalized)
      changed = true
    }
    if (!changed) return
    this.grants.set(modId, existing)
    await this.persist()
  }

  /** 导入/更新确认页的完整裁决：未勾选的旧授权也会被收回。 */
  public async replaceGrantsForMod(modId: string, permissions: readonly string[]): Promise<void> {
    this.invalidate(modId)
    const normalized = new Set(
      permissions
        .map((permission) => permission.trim())
        .filter((permission) => !isEmpty(permission))
    )
    if (normalized.size === 0) this.grants.delete(modId)
    else this.grants.set(modId, normalized)
    await this.persist()
  }

  /** 撤销一位；撤销后该 mod 下次用到它会重新弹授权卡。 */
  public async revoke(modId: string, permission: string): Promise<boolean> {
    this.invalidate(modId, permission)
    const existing = this.grants.get(modId)
    if (!existing?.delete(permission)) return false
    if (existing.size === 0) this.grants.delete(modId)
    await this.persist()
    return true
  }

  /** 撤销某 mod 的全部授权（卸载时调用：装回来是一个新的信任决定）。 */
  public async revokeAll(modId: string): Promise<boolean> {
    this.invalidate(modId)
    if (!this.grants.delete(modId)) return false
    await this.persist()
    return true
  }

  private async persist(): Promise<void> {
    const file: ModPermissionGrantFile = {}
    for (const [modId, permissions] of this.grants) {
      if (permissions.size === 0) continue
      file[modId] = [...permissions].sort()
    }
    const write = this.persistenceTail.then(async () => {
      try {
        await mkdir(this.directory, { recursive: true })
        await writeFile(this.filePath, stringifyPretty(file), 'utf8')
      } catch (error) {
        // 写盘失败不回滚内存；诊断保留，下一次持久化继续按调用顺序执行。
        this.log.warn('mod_permissions.persist_failed', { error: AppError.getMessage(error) })
      }
    })
    this.persistenceTail = write
    await write
  }
}

export { DesktopModPermissionGrantStore, ModPermissionGrantFileName }
