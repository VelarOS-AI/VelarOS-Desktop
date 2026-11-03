import type electron from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  readPermissionDetailString,
  WebviewPermissionCheckAllowList,
} from '../../domain/rules/PermissionsRules'

export type SessionPermissionRequestHandler = NonNullable<
  Parameters<electron.Session['setPermissionRequestHandler']>[0]
>

/** Electron session 只交付权限安装能力；运行时实例由组合根提供。 */
export type PermissionSession = Pick<
  electron.Session,
  'setPermissionRequestHandler' | 'setPermissionCheckHandler' | 'setDevicePermissionHandler'
>

interface SessionPermissionInput {
  permission: string
  requestingUrl: Nullable<string>
  embeddingOrigin: Nullable<string>
  url: Nullable<string>
}

interface SessionPermissionServiceOptions {
  admitRendererPermission(input: SessionPermissionInput): boolean
}

interface BrowserRegistration {
  handler: SessionPermissionRequestHandler
  pending: Set<(allowed: boolean) => void>
}

interface SessionPermissions {
  browser?: BrowserRegistration
}

/** 按 session 持有权限基线与浏览器注册；释放注册时拒绝尚未完成的请求。 */
export interface SessionPermissionServiceApi {
  installRendererSession(session: PermissionSession): void
  installBrowserSession(session: PermissionSession): void
  registerBrowserHandler(
    session: PermissionSession,
    handler: SessionPermissionRequestHandler
  ): () => void
  dispose(): void
}

export class SessionPermissionService implements SessionPermissionServiceApi {
  private readonly log = Log.tag('SessionPermissions')
  private readonly sessions = new Map<PermissionSession, SessionPermissions>()
  private closed = false

  constructor(private readonly options: SessionPermissionServiceOptions) {}

  public installRendererSession(session: PermissionSession): void {
    this.install(session, true)
  }

  public installBrowserSession(session: PermissionSession): void {
    this.install(session, false)
  }

  public registerBrowserHandler(
    session: PermissionSession,
    handler: SessionPermissionRequestHandler
  ): () => void {
    this.installBrowserSession(session)
    const permissions = this.sessions.get(session)!
    const previous = permissions.browser
    const registration: BrowserRegistration = { handler, pending: new Set() }
    permissions.browser = registration
    if (previous) this.rejectPending(previous)
    return () => {
      if (permissions.browser !== registration) return
      permissions.browser = undefined
      this.rejectPending(registration)
    }
  }

  public dispose(): void {
    if (this.closed) return
    this.closed = true
    for (const permissions of this.sessions.values()) {
      const registration = permissions.browser
      permissions.browser = undefined
      if (registration) this.rejectPending(registration)
    }
    this.sessions.clear()
    // session 保持拒绝处理器；设置 null 会重新启用 Chromium 默认权限行为。
  }

  private install(session: PermissionSession, renderer: boolean): void {
    if (this.closed) throw new AppError('UNAVAILABLE', 'Session permission service is closed.')
    if (this.sessions.has(session)) return
    const permissions: SessionPermissions = {}
    session.setPermissionRequestHandler((contents, permission, callback, details) => {
      this.handleRequest(permissions, contents, permission, callback, details)
    })
    session.setPermissionCheckHandler((contents, permission, origin, details) => {
      if (this.closed) return false
      if (!renderer) return WebviewPermissionCheckAllowList.has(permission)
      try {
        return this.options.admitRendererPermission({
          permission,
          requestingUrl: origin || null,
          embeddingOrigin: readPermissionDetailString(details, 'embeddingOrigin'),
          url: this.readContentsUrl(contents),
        })
      } catch (error) {
        this.log.warn('Session permission check failed', { error, permission })
        return false
      }
    })
    session.setDevicePermissionHandler(() => false)
    this.sessions.set(session, permissions)
  }

  private handleRequest(
    permissions: SessionPermissions,
    ...[contents, permission, callback, details]: Parameters<SessionPermissionRequestHandler>
  ): void {
    const registration = permissions.browser
    let settled = false
    const settle = (allowed: boolean): void => {
      if (settled) return
      settled = true
      registration?.pending.delete(settle)
      try {
        callback(allowed)
      } catch (error) {
        this.log.warn('Session permission callback failed', { error, permission })
      }
    }
    if (this.closed) {
      settle(false)
      return
    }
    try {
      if (registration) {
        registration.pending.add(settle)
        registration.handler(contents, permission, settle, details)
      } else {
        settle(
          this.options.admitRendererPermission({
            permission,
            requestingUrl: readPermissionDetailString(details, 'requestingUrl'),
            embeddingOrigin: readPermissionDetailString(details, 'embeddingOrigin'),
            url: this.readContentsUrl(contents),
          })
        )
      }
    } catch (error) {
      this.log.warn('Session permission request failed', { error, permission })
      settle(false)
    }
  }

  private rejectPending(registration: BrowserRegistration): void {
    for (const settle of [...registration.pending]) settle(false)
  }

  private readContentsUrl(contents: Nullable<electron.WebContents>): Nullable<string> {
    if (!contents || contents.isDestroyed()) return null
    return contents.getURL() || null
  }
}
