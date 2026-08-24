/**
 * CodeViewerPreviewRendererRegistry — 查看器预览渲染器拓展面（注册表）。
 *
 * 设计同 conversation-ui ToolRenderRegistry（Claude Code colocated render 模式）：
 * 具体预览格式（office / 未来 pdf / notebook 等）以声明式注册器注入,查看器内核只认
 * 注册表不认格式;未命中注册器的类型走既有降级链（文本 → 二进制提示 → 系统默认应用打开）。
 *
 * 使用方式：
 *   // 拓展渲染器 registration 文件中声明（组件建议 lazy,重依赖单独分 chunk）
 *   defineCodeViewerPreviewRenderer({ id: 'office', extensions: ['docx'], component: ... })
 *
 *   // desktop 装配点注册（renderers/index.ts）,stage 消费:
 *   const renderer = CodeViewerPreviewRendererRegistry.resolve(path, mediaType)
 */
import { toNullable } from '@velaros-ai/core'
import type { ComponentType } from 'react'

import type { CodeViewerPreviewFile } from './codeViewerTypes'

export interface CodeViewerPreviewRendererProps {
  file: CodeViewerPreviewFile
}

// check:dead-export-ok 声明生成需要给导出的 registration 工厂提供可命名返回类型。
export interface CodeViewerPreviewRendererRegistration {
  /** 注册器唯一 id（选项卡上持久引用,重复注册以 id 幂等覆盖）。 */
  id: string
  /** 命中的小写扩展名集合（不带点）。 */
  extensions: readonly string[]
  /** 扩展名未命中时的 mediaType 兜底判定（可选）。 */
  matchesMediaType?: (mediaType: string) => boolean
  /** owner Mod 停用时即时从 resolver 退场，已有文件回落默认预览链。 */
  isAvailable?: () => boolean
  /** 内嵌渲染的字节上限,超过走降级链（系统默认应用打开）;缺省不设限。 */
  maxBytes?: number
  /** 渲染组件（建议 lazy,由 CodeViewerPreviewPane 以 Suspense + 错误边界托管）。 */
  component: ComponentType<CodeViewerPreviewRendererProps>
}

/** registration 文件用的声明助手（纯透传,保住字面量类型推断）。 */
export function defineCodeViewerPreviewRenderer(
  registration: CodeViewerPreviewRendererRegistration
): CodeViewerPreviewRendererRegistration {
  return registration
}

/** 提取小写扩展名（不带点）;无扩展名返回 ''。 */
function fileExtensionOfPath(path: string): string {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? ''
  const dotIndex = name.lastIndexOf('.')
  if (dotIndex <= 0) return ''
  return name.slice(dotIndex + 1).toLowerCase()
}

class CodeViewerPreviewRendererRegistryClass {
  private readonly renderers = new Map<string, CodeViewerPreviewRendererRegistration>()

  /** 注册拓展渲染器;同 id 幂等覆盖（stage 装配点可重复调用）。 */
  public register(registration: CodeViewerPreviewRendererRegistration): this {
    this.renderers.set(registration.id, registration)
    return this
  }

  /** 按扩展名（首选）/ mediaType（兜底）解析命中的渲染器;未命中返回 null。 */
  public resolve(path: string, mediaType = ''): Nullable<CodeViewerPreviewRendererRegistration> {
    const extension = fileExtensionOfPath(path)
    const normalizedMediaType = mediaType.trim().toLowerCase()

    for (const registration of this.renderers.values()) {
      if (registration.isAvailable?.() === false) continue
      if (extension && registration.extensions.includes(extension)) return registration
      if (normalizedMediaType && registration.matchesMediaType?.(normalizedMediaType))
        return registration
    }

    return null
  }

  /** 按 id 取回注册器（预览选项卡渲染时用）。 */
  public get(id: string): Nullable<CodeViewerPreviewRendererRegistration> {
    const registration = this.renderers.get(id)
    return registration?.isAvailable?.() === false ? null : toNullable(registration)
  }
}

export const CodeViewerPreviewRendererRegistry = new CodeViewerPreviewRendererRegistryClass()
