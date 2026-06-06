import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { logRuntime } from '@velaros/core/logger'

import type { AirJellyGatewayRuntimeConfig } from './AirJellyGatewaySigner'

export interface AirJellySession {
  access_token: string
  refresh_token: string
  expires_at: number
}

/**
 * AirJelly Gateway 会话存储。
 *
 * 会同时读取桌面端自己的 session cache，以及 AirJelly 应用的 Supabase auth 文件；
 * 新登录/刷新后的 session 会写回桌面端 cache。
 */
class AirJellyGatewaySessionStore {
  private readonly log = logRuntime.tag('AirJellyGatewaySessionStore')

  /** 返回可用 session 候选，优先桌面端缓存，其次 AirJelly 应用缓存。 */
  public getSessionCandidates(config: AirJellyGatewayRuntimeConfig): AirJellySession[] {
    return [
      this.readSessionFile(config.sessionCachePath),
      this.readSessionFile(config.airJellyAuthStoragePath),
    ].filter((session): session is AirJellySession => !!session)
  }

  /** 删除 VelarOS 自己缓存的匹配 session；不会删除外部 AirJelly Desktop auth 文件。 */
  public forgetSession(config: AirJellyGatewayRuntimeConfig, session: AirJellySession): void {
    const cachedSession = this.readSessionFile(config.sessionCachePath)
    if (!cachedSession || !this.isSameSession(cachedSession, session)) return

    try {
      unlinkSync(config.sessionCachePath)
    } catch (error) {
      this.log.debug('删除 AirJelly 会话缓存失败', {
        path: config.sessionCachePath,
        error,
      })
    }
  }

  /** 规范化 auth 响应为 session，不写磁盘。 */
  public normalizeAuthResponse(
    session: Record<string, unknown>,
    previousRefreshToken: string
  ): AirJellySession {
    const accessToken = this.unwrapBearer(session.access_token)
    const refreshToken = String(session.refresh_token || '').trim()

    if (!accessToken) {
      throw new Error('AirJelly 登录没有返回 access token')
    }

    return {
      access_token: accessToken,
      refresh_token: refreshToken || previousRefreshToken,
      expires_at: this.resolveAuthExpiresAt(session),
    }
  }

  /** 规范化并持久化最新 session。 */
  public rememberSession(
    config: AirJellyGatewayRuntimeConfig,
    session: Record<string, unknown>,
    previousRefreshToken: string
  ): AirJellySession {
    const nextSession = this.normalizeAuthResponse(session, previousRefreshToken)

    try {
      mkdirSync(dirname(config.sessionCachePath), { recursive: true })
      writeFileSync(
        config.sessionCachePath,
        JSON.stringifyPretty({
            ...nextSession,
            saved_at: Math.floor(Date.now() / 1000),
          }),
        { mode: 0o600 }
      )
    } catch (error) {
      this.log.debug('写入 AirJelly 会话缓存失败，继续使用内存 session', {
        path: config.sessionCachePath,
        error,
      })
    }

    return nextSession
  }

  /** 读取单个 session 文件，支持直接 session 或嵌套 session 对象。 */
  private readSessionFile(path: string): Nullable<AirJellySession> {
    if (!path || !existsSync(path)) return null

    try {
      const raw = JSON.parse(readFileSync(path, 'utf8'))
      const direct = this.normalizeSession(raw)
      if (direct) return direct

      if (raw && isObject(raw)) {
        for (const value of Object.values(raw)) {
          const nested = this.normalizeSession(value)
          if (nested) return nested
        }
      }
    } catch (error) {
      this.log.debug('读取 AirJelly 会话文件失败', { path, error })
      return null
    }

    return null
  }

  /** 将 Supabase session 的多种可能形态归一化。 */
  private normalizeSession(value: unknown): Nullable<AirJellySession> {
    if (!value) return null

    if (isString(value)) {
      try {
        return this.normalizeSession(JSON.parse(value))
      } catch (error) {
        this.log.debug('解析嵌套 AirJelly 会话 JSON 字符串失败', { error })
        return null
      }
    }

    if (!isObject(value)) return null

    const record = value as Record<string, unknown>
    const candidate = record.currentSession || record.session || record
    const candidateRecord =
      candidate && isObject(candidate) ? (candidate as Record<string, unknown>) : {}
    const accessToken = this.unwrapBearer(candidateRecord.access_token)
    const refreshToken = String(candidateRecord.refresh_token || '').trim()

    if (!accessToken && !refreshToken) return null

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_at: this.resolveCachedExpiresAt(candidateRecord.expires_at, accessToken),
    }
  }

  private resolveAuthExpiresAt(session: Record<string, unknown>): number {
    const explicitExpiresAt = this.toPositiveInteger(session.expires_at)
    if (explicitExpiresAt) return explicitExpiresAt

    return Math.floor(Date.now() / 1000) + (this.toPositiveInteger(session.expires_in) ?? 3600)
  }

  private resolveCachedExpiresAt(value: unknown, accessToken: string): number {
    const explicitExpiresAt = this.toPositiveInteger(value)
    if (explicitExpiresAt) return explicitExpiresAt

    return accessToken.isBlank ? 0 : 1
  }

  private toPositiveInteger(value: unknown): Nullable<number> {
    const numericValue = Number(value)
    if (!Number.isFinite(numericValue) || numericValue <= 0) return null

    return Math.floor(numericValue)
  }

  /** 去掉可能带在 token 前面的 Bearer 前缀。 */
  private unwrapBearer(value: unknown): string {
    return String(value || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim()
  }

  private isSameSession(left: AirJellySession, right: AirJellySession): boolean {
    return left.access_token === right.access_token && left.refresh_token === right.refresh_token
  }
}

export { AirJellyGatewaySessionStore }
