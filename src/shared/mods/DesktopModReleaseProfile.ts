import { compact, isBoolean, isEmpty, isRecord } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import releaseProfileJson from '../../../resources/mods/release-mods.json'

const ScheduledTasksModId = 'velaros.scheduled-tasks' as const
const FlaggedTasksModId = 'velaros.flagged-tasks' as const
const OfficeModId = 'velaros.office' as const
const ComputerUseModId = 'velaros.computer-use' as const
const WebSearchModId = 'velaros.web-search' as const
const ImageGenerationModId = 'velaros.image-generation' as const
const VideoGenerationModId = 'velaros.video-generation' as const
const CliConnectorsModId = 'velaros.cli-connectors' as const

/**
 * 可由 Desktop 发布清单决定是否随正式版交付的官方 Mod 闭集。
 *
 * 首次启动的 System / Project / Memory / Browser 与两个隐藏宿主适配器不进入这份名单。
 * 其余官方 Mod 默认只发布到远端 Mod 市场；显式设为 true 才会随某个定制发行包内置。
 */
export const DesktopConfigurableBundledModIds = [
  FlaggedTasksModId,
  OfficeModId,
  ComputerUseModId,
  WebSearchModId,
  ImageGenerationModId,
  VideoGenerationModId,
  CliConnectorsModId,
  ScheduledTasksModId,
] as const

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
      'resources/mods/release-mods.json 必须声明 schemaVersion: 1 与 mods 对象'
    )
  }
  const rawMods = value.mods
  if (!isRecord(rawMods)) {
    throw new AppError(
      'VALIDATION',
      'resources/mods/release-mods.json 必须声明 schemaVersion: 1 与 mods 对象'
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
        'resources/mods/release-mods.json 与可配置官方 Mod 闭集不一致',
        !isEmpty(unknownIds) ? `未知：${unknownIds.join(', ')}` : '',
        !isEmpty(missingIds) ? `缺失：${missingIds.join(', ')}` : '',
      ]).join('；')
    )
  }

  const mods = Object.fromEntries(
    DesktopConfigurableBundledModIds.map((id) => {
      const published = rawMods[id]
      if (!isBoolean(published)) {
        throw new AppError('VALIDATION', `resources/mods/release-mods.json 的 ${id} 必须是 boolean`)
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
