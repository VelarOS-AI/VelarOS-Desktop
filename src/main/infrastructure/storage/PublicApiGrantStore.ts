/** 本机应用授权由主进程独占；设置和 HTTP 入口共享同一个实例。 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'

import type {
  PublicApiApplication,
  PublicApiIssueRequest,
  PublicApiIssueResult,
  PublicApiScope,
  PublicApiResources,
} from '@velaros/ipc'
import { z } from 'zod'

import { readErrnoCode } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { PublicApiApplicationSchema, PublicApiIssueSchema } from './PublicApiGrantSchema'

const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/u)
const RetiredGrantFile = z.strictObject({
  version: z.literal(1),
  owner: DigestSchema,
  apps: z.array(z.unknown()),
})
const StoredApplicationSchema = PublicApiApplicationSchema.extend({
  digest: DigestSchema,
})
const GrantFileSchema = z.strictObject({
  version: z.literal(2),
  owner: DigestSchema,
  apps: z
    .array(StoredApplicationSchema)
    .refine((apps) => new Set(apps.map(({ appId }) => appId)).size === apps.length),
})

type StoredApplication = z.infer<typeof StoredApplicationSchema>
interface SessionGrants {
  owner: string
  apps: Map<string, StoredApplication>
}

/** 仅使用宿主已核验的身份与登录会话族，续期不改变此归属。 */
export interface PublicApiGrantSession {
  readonly accountId: string
  readonly sessionFamilyId: string
}

const SecretBytes = 32
const TokenPattern = /^vpa1\.[A-Za-z0-9_-]{43}\.([A-Za-z0-9._-]{1,128})$/u

export class PublicApiGrantStore {
  private cached?: SessionGrants
  private pendingClear = false

  public constructor(
    private readonly filePath: string,
    private readonly getAccountSession: () => Nullable<PublicApiGrantSession>,
    private readonly resourceRoot: string,
    private readonly validateGrant: (
      scopes: readonly PublicApiScope[],
      resources: PublicApiResources
    ) => void
  ) {}

  public get hasSession(): boolean {
    return this.currentOwner() !== null
  }

  public list(): PublicApiApplication[] {
    const grants = this.current()
    return grants ? Array.from(grants.apps.values(), describeApplication) : []
  }

  /** 同一应用重新签发即轮换。只有写盘成功的这次回执带明文。 */
  public issue(input: PublicApiIssueRequest): PublicApiIssueResult {
    const { owner, apps } = this.requireSession()
    const app = PublicApiIssueSchema.parse(input)
    this.validateGrant(app.scopes, app.resources)
    const token = `vpa1.${randomBytes(SecretBytes).toString('base64url')}.${app.appId}`
    const records = new Map(apps)
    records.set(app.appId, {
      ...app,
      digest: createHash('sha256').update(token).digest('hex'),
    })
    this.save({ owner, apps: records })
    return { app: describeApplication(app), token }
  }

  public setScopes(
    appId: string,
    scopes: readonly PublicApiScope[],
    resources?: PublicApiResources
  ): PublicApiApplication {
    const { owner, apps } = this.requireSession()
    const current = apps.get(appId)
    if (!current) throw new AppError('NOT_FOUND', 'Public API application does not exist.')
    const updated = {
      ...current,
      scopes: PublicApiApplicationSchema.shape.scopes.parse(scopes),
      resources:
        resources === undefined
          ? current.resources
          : PublicApiApplicationSchema.shape.resources.parse(resources),
    }
    this.validateGrant(updated.scopes, resources === undefined ? {} : updated.resources)
    this.save({ owner, apps: new Map(apps).set(appId, updated) })
    return describeApplication(updated)
  }

  public revoke(appId: string): boolean {
    const grants = this.current()
    if (!grants?.apps.has(appId)) return false
    const apps = new Map(grants.apps)
    apps.delete(appId)
    this.save({ owner: grants.owner, apps })
    return true
  }

  public authenticate(token: string): Nullable<PublicApiApplication> {
    const match = TokenPattern.exec(token)
    if (!match) return null
    const app = this.current()?.apps.get(match[1])
    if (!app) return null
    const digest = createHash('sha256').update(token).digest()
    return timingSafeEqual(digest, Buffer.from(app.digest, 'hex')) ? describeApplication(app) : null
  }

  /** 真正退出或替换登录时同步撤销。即使下次采用同一共享会话族也要重新授权。 */
  public clearSession(): void {
    this.cached = undefined
    this.pendingClear = true
    rmSync(this.filePath, { force: true })
    this.pendingClear = false
  }

  private requireSession(): SessionGrants {
    const grants = this.current()
    if (!grants) throw new AppError('AUTH', 'A current desktop session is required.')
    return grants
  }

  private currentOwner(): Nullable<string> {
    const session = this.getAccountSession()
    if (!session?.accountId || !session.sessionFamilyId || !this.resourceRoot) return null
    // 多个数据根可能共用凭据目录，资源授权仅适用于签发时的数据根。
    return createHash('sha256')
      .update(JSON.stringify([session.accountId, session.sessionFamilyId, this.resourceRoot]))
      .digest('hex')
  }

  private current(): Nullable<SessionGrants> {
    const owner = this.currentOwner()
    if (!owner) return null
    // 回收遇到磁盘错误时继续拒绝复用旧文件，直到成功清除。
    if (this.pendingClear) this.clearSession()
    const stored = this.cached ?? this.read()
    if (stored && stored.owner !== owner) this.clearSession()
    this.cached = stored?.owner === owner ? stored : { owner, apps: new Map() }
    return this.cached
  }

  private read(): Nullable<SessionGrants> {
    try {
      const data: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      // 旧授权没有资源命名空间。重新签发时原子替换，避免把权限推断给新 provider。
      if (RetiredGrantFile.safeParse(data).success) return null
      const file = GrantFileSchema.parse(data)
      return {
        owner: file.owner,
        apps: new Map(file.apps.map((app) => [app.appId, app])),
      }
    } catch (error) {
      if (readErrnoCode(error) !== 'ENOENT') throw error
      return null
    }
  }

  private save(grants: SessionGrants): void {
    writeJsonFileAtomicallySync(
      this.filePath,
      { version: 2, owner: grants.owner, apps: [...grants.apps.values()] },
      { mode: 0o600 }
    )
    this.cached = grants
  }
}

function describeApplication({
  appId,
  name,
  scopes,
  resources,
}: PublicApiApplication): PublicApiApplication {
  return {
    appId,
    name,
    scopes: [...scopes],
    resources: structuredClone(resources),
  }
}
