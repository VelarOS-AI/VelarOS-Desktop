import { BrowserModId } from '@velaros-ai/browser/core/contracts'
import { compact, isBoolean, isEmpty, isRecord } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { GameModId } from '@velaros-ai/game/contracts'

import releaseProfileJson from '../../../release-mods.json'
import { PetModId } from '../pet/PetMod'

/**
 * 可由 Desktop 发布清单决定是否随正式版交付的官方 Mod 闭集。
 *
 * System / Project / Development / Web Agent Bridge 属宿主必需件，不进入这份名单，也不允许
 * 发布配置把它们裁掉。新增可选官方 Mod 必须先扩充此闭集；release-mods.json 少一项时门禁会
 * 直接失败，避免新能力仅因注册进 Composition 就意外进入正式版。
 */
export const DesktopConfigurableBundledModIds = [BrowserModId, GameModId, PetModId] as const

export type DesktopConfigurableBundledModId = (typeof DesktopConfigurableBundledModIds)[number]

export interface DesktopModReleaseProfile {
  readonly schemaVersion: 1
  readonly mods: Readonly<Record<DesktopConfigurableBundledModId, boolean>>
}

/** 严格解析发布清单：未知、缺失或非 boolean 的 Mod 位一律拒绝构建/启动。 */
export function parseDesktopModReleaseProfile(value: unknown): DesktopModReleaseProfile {
  if (!isRecord(value) || value.schemaVersion !== 1) {
    throw new AppError(
      'VALIDATION',
      'apps/desktop/release-mods.json 必须声明 schemaVersion: 1 与 mods 对象'
    )
  }
  const rawMods = value.mods
  if (!isRecord(rawMods)) {
    throw new AppError(
      'VALIDATION',
      'apps/desktop/release-mods.json 必须声明 schemaVersion: 1 与 mods 对象'
    )
  }

  const expectedIds = new Set<string>(DesktopConfigurableBundledModIds)
  const configuredIds = Object.keys(rawMods)
  const unknownIds = configuredIds.filter((id) => !expectedIds.has(id))
  const missingIds = DesktopConfigurableBundledModIds.filter((id) => !Object.hasOwn(rawMods, id))
  if (!isEmpty(unknownIds) || !isEmpty(missingIds)) {
    throw new AppError(
      'VALIDATION',
      compact([
        'apps/desktop/release-mods.json 与可配置官方 Mod 闭集不一致',
        !isEmpty(unknownIds) ? `未知：${unknownIds.join(', ')}` : '',
        !isEmpty(missingIds) ? `缺失：${missingIds.join(', ')}` : '',
      ]).join('；')
    )
  }

  const mods = Object.fromEntries(
    DesktopConfigurableBundledModIds.map((id) => {
      const published = rawMods[id]
      if (!isBoolean(published)) {
        throw new AppError('VALIDATION', `apps/desktop/release-mods.json 的 ${id} 必须是 boolean`)
      }
      return [id, published]
    })
  ) as Record<DesktopConfigurableBundledModId, boolean>

  return Object.freeze({ schemaVersion: 1, mods: Object.freeze(mods) })
}

export const desktopModReleaseProfile = parseDesktopModReleaseProfile(releaseProfileJson)

export function listPublishedDesktopOptionalModIds(
  profile: DesktopModReleaseProfile = desktopModReleaseProfile
): readonly DesktopConfigurableBundledModId[] {
  return DesktopConfigurableBundledModIds.filter((id) => profile.mods[id])
}
