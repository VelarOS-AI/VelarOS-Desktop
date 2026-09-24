import { BrowserModId } from './browser/identity'
import { ImageGenerationModId } from './image-generation/identity'
import { MemoryModId } from './memory/identity'
import { OfficeModId } from './office/identity'
import { ProjectModId } from './project/identity'
import { SystemModId } from './system/identity'
import { VideoGenerationModId } from './video-generation/identity'
import { WebSearchModId } from './web-search/identity'

/**
 * renderer/main 都可读取的纯身份目录。
 *
 * 这里不得导入 manifest、bindings 或 main/renderer contribution；它存在就是为了让环境同构校验
 * 不把另一进程的运行时代码拖进当前构建。
 */
export const DesktopOfficialModIds = Object.freeze([
  SystemModId,
  ProjectModId,
  BrowserModId,
  MemoryModId,
  OfficeModId,
  WebSearchModId,
  ImageGenerationModId,
  VideoGenerationModId,
] as const)

/**
 * 已接到当前 Platform 的官方功能。
 *
 * 旧 Mod 宿主已删除，官方功能的界面不再按主进程的 Mod 概览判定启用：某个领域接回当前 Platform
 * 之后把它的身份加进这里，它的页面、舞台、设置与空间才会出现；没接回的一律不显示，免得界面
 * 调用已经断开的通道。
 *
 * Project：文件树、预览、搜索、Git 状态装饰与选择/新建项目目录已接回；改动撤回还没有，界面上
 * 对应的操作会如实报错。
 * Memory：长期记忆（Platform ADR 0010）的开关与浏览、删除。
 */
const DesktopConnectedModIds: ReadonlySet<string> = new Set<string>([ProjectModId, MemoryModId])

export function isDesktopModConnected(modId: string): boolean {
  return DesktopConnectedModIds.has(modId)
}
