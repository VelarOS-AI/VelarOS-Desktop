import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import type { AirJellyGatewayRuntimeConfig } from './AirJellyGatewaySigner'

export interface AirJellySession {
  access_token: string
  refresh_token: string
  expires_at: number
}

class AirJellyGatewaySessionStore {
  getSessionCandidates(config: AirJellyGatewayRuntimeConfig): AirJellySession[] {
    return [
      this.readSessionFile(config.sessionCachePath),
      this.readSessionFile(config.airJellyAuthStoragePath),
    ].filter((session): session is AirJellySession => !!session)
  }

  rememberSession(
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
    } catch {
      return null
    }

    return null
  }

  private normalizeSession(value: unknown): AirJellySession | null {
    if (!value) {
      return null
    }

    if (typeof value === 'string') {
      try {
        return this.normalizeSession(JSON.parse(value) as unknown)
      } catch {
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

  private unwrapBearer(value: unknown): string {
    return String(value || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim()
  }
}

export { AirJellyGatewaySessionStore }
