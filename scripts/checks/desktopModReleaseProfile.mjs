#!/usr/bin/env bun
// 用途：发布门禁——严格解析 Desktop 官方可选 Mod 发布清单，阻止未知、缺失或非布尔配置进入产物。
import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
} from '../../apps/desktop/src/shared/mods/DesktopModReleaseProfile.ts'

const publishedIds = listPublishedDesktopOptionalModIds(desktopModReleaseProfile)
const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

console.log('desktopModReleaseProfile: Desktop 官方可选 Mod 发布清单有效')
console.log(`  发布：${publishedIds.join(', ') || '无'}`)
console.log(`  排除：${excludedIds.join(', ') || '无'}`)
