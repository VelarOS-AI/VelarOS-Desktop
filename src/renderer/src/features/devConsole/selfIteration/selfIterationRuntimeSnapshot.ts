import type { SelfIterationTargetRuntimeSnapshot } from '@shared/types'

export function formatTargetDomOutline(
  snapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
): string {
  if (!snapshot || snapshot.domOutline.isEmpty) {
    return ''
  }

  return snapshot.domOutline
    .map((entry) => {
      const meta = [
        entry.role ? `role=${entry.role}` : null,
        entry.id ? `#${entry.id}` : null,
        entry.className ? `.${entry.className.replace(/\s+/g, '.')}` : null,
        entry.clickable ? 'clickable' : null,
        Object.is(entry.visible, false) ? 'hidden' : null,
        entry.label ? `"${entry.label}"` : null,
      ]
        .filter((value) => !!value)
        .join(' ')

      return `${'  '.repeat(entry.depth)}<${entry.tag}>${meta ? ` ${meta}` : ''}`
    })
    .join('\n')
}

export function formatTargetRuntimeSnapshotForPrompt(
  snapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
): string {
  if (!snapshot) {
    return '分身运行快照：不可用'
  }

  const visibleDom = snapshot.domOutline
    .filter((entry) => !Object.is(entry.visible, false))
    .slice(0, 70)
    .map((entry) => {
      const meta = [
        entry.role ? `role=${entry.role}` : null,
        entry.id ? `#${entry.id}` : null,
        entry.clickable ? 'clickable' : null,
        entry.label ? `"${entry.label}"` : null,
      ]
        .filter((value) => !!value)
        .join(' ')
      return `${'  '.repeat(entry.depth)}<${entry.tag}>${meta ? ` ${meta}` : ''}`
    })
    .join('\n')

  const recentConsole = snapshot.consoleEntries
    .slice(-25)
    .map((entry) => `[${entry.level}] ${entry.message}`)
    .join('\n')

  const runtimeErrors = snapshot.runtimeErrors
    .slice(-10)
    .map((entry) => `- ${entry.message}`)
    .join('\n')

  return [
    '[分身运行快照]',
    `生成时间：${new Date(snapshot.generatedAt).toISOString()}`,
    `进程状态：${snapshot.target.status}`,
    `调试端口：${snapshot.debugPort ?? '-'}`,
    `选中页面：${snapshot.title ?? '-'} (${snapshot.url ?? '-'})`,
    `就绪状态：${snapshot.readyState ?? '-'}`,
    `页面列表：${snapshot.pages.map((page) => `${page.type}:${page.title || page.url || page.id}`).join(' | ') || '-'}`,
    snapshot.error ? `检查错误：${snapshot.error}` : '检查错误：无',
    runtimeErrors ? `运行时错误：\n${runtimeErrors}` : '运行时错误：无',
    recentConsole ? `最近控制台：\n${recentConsole}` : '最近控制台：无',
    visibleDom ? `可见 DOM 轮廓：\n${visibleDom}` : '可见 DOM 轮廓：不可用',
  ].join('\n')
}

export function buildTargetSnapshotSummary(
  snapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
): string {
  if (!snapshot) {
    return '分身运行快照不可用'
  }

  const parts = [
    snapshot.error ? `错误：${snapshot.error}` : null,
    snapshot.url ? `url: ${snapshot.url}` : null,
    snapshot.readyState ? `ready：${snapshot.readyState}` : null,
    `页面：${snapshot.pages.length}`,
    `DOM：${snapshot.domOutline.length}`,
    `控制台：${snapshot.consoleEntries.length}`,
    `错误：${snapshot.runtimeErrors.length}`,
    snapshot.screenshot
      ? `截图：${snapshot.screenshot.width}x${snapshot.screenshot.height}`
      : null,
  ].filter((value) => !!value)

  return parts.join(' · ')
}

export function buildTargetSnapshotLedgerPayload(
  snapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
): Record<string, unknown> {
  if (!snapshot) {
    return {
      available: false,
    }
  }

  return {
    available: true,
    generatedAt: snapshot.generatedAt,
    debugPort: snapshot.debugPort,
    selectedPageId: snapshot.selectedPageId,
    title: snapshot.title,
    url: snapshot.url,
    readyState: snapshot.readyState,
    pageCount: snapshot.pages.length,
    domCount: snapshot.domOutline.length,
    consoleCount: snapshot.consoleEntries.length,
    runtimeErrorCount: snapshot.runtimeErrors.length,
    hasScreenshot: !!snapshot.screenshot,
    screenshotWidth: (isPresent(snapshot.screenshot?.width) ? snapshot.screenshot?.width : null),
    screenshotHeight: (isPresent(snapshot.screenshot?.height) ? snapshot.screenshot?.height : null),
    error: snapshot.error,
  }
}
