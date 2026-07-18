export interface HtmlArtifactPresentation {
  inline: 'artifact' | 'loading'
}

/**
 * 聊天流内联形态:流式期间只保留稳定的生成占位,协议 close 后最终 HTML 才平铺挂载。
 * 全屏层的开合不再从这里派生——它是用户可随时开关的持久状态(生成完毕自动落回页面,
 * 流中可手动关闭),由 HtmlArtifactBlock 的 layerOpen state 直接管理。
 */
export function resolveHtmlArtifactPresentation({
  hasRenderableArtifact,
  isStreaming,
}: {
  hasRenderableArtifact: boolean
  isStreaming: boolean
}): HtmlArtifactPresentation {
  if (isStreaming) return { inline: 'loading' }

  return { inline: hasRenderableArtifact ? 'artifact' : 'loading' }
}
