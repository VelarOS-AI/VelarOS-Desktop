import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

  /** 规范化并持久化最新 session。 */
  public rememberSession(
    config: AirJellyGatewayRuntimeConfig,
    session: Record<string, unknown>,
    previousRefreshToken: string
  ): AirJellySession {
    const accessToken = this.unwrapBearer(session.access_token)
    const refreshToken = String(session.refresh_token || '').trim()

    if (!accessToken) {
      throw new Error('AirJelly 登录没有返回 access token')
    }

    const nextSession = {
      access_token: accessToken,
      refresh_token: refreshToken || previousRefreshToken,
      expires_at:
        Number(session.expires_at || 0) ||
        Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600),
    }

    mkdirSync(dirname(config.sessionCachePath), { recursive: true })
    writeFileSync(
      config.sessionCachePath,
      JSON.stringify(
        {
          ...nextSession,
          saved_at: Math.floor(Date.now() / 1000),
        },
        null,
        2
      ),
      { mode: 0o600 }
    )

    return nextSession
  }

  /** 读取单个 session 文件，支持直接 session 或嵌套 session 对象。 */
  private readSessionFile(path: string): AirJellySession | null {
    if (!path || !existsSync(path)) {
      return null
    }

    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown
      const direct = this.normalizeSession(raw)
      if (direct) {
        return direct
      }

      if (raw && typeof raw === 'object') {
        for (const value of Object.values(raw)) {
          const nested = this.normalizeSession(value)
          if (nested) {
            return nested
          }
        }
      }
    } catch (error) {
      this.log.debug('failed to read AirJelly session file', { path, error })
      return null
    }

    return null
  }

  /** 将 Supabase session 的多种可能形态归一化。 */
  private normalizeSession(value: unknown): AirJellySession | null {
    if (!value) {
      return null
    }

    if (typeof value === 'string') {
      try {
        return this.normalizeSession(JSON.parse(value) as unknown)
      } catch (error) {
        this.log.debug('failed to parse nested AirJelly session JSON string', { error })
        return null
      }
    }

    if (typeof value !== 'object') {
      return null
    }

    const record = value as Record<string, unknown>
    const candidate = (record.currentSession || record.session || record) as Record<string, unknown>
    const accessToken = this.unwrapBearer(candidate.access_token)
    const refreshToken = String(candidate.refresh_token || '').trim()

    if (!accessToken && !refreshToken) {
      return null
    }

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_at: Number(candidate.expires_at || 0),
    }
  }

  /** 去掉可能带在 token 前面的 Bearer 前缀。 */
  private unwrapBearer(value: unknown): string {
    return String(value || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim()
  }
}

export { AirJellyGatewaySessionStore }
