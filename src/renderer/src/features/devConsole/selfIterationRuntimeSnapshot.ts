import type { SelfIterationTargetRuntimeSnapshot } from '@shared/types'

export function formatTargetDomOutline(
  snapshot: SelfIterationTargetRuntimeSnapshot | null
): string {
  if (!snapshot?.domOutline.length) {
    return ''
  }

  return snapshot.domOutline
    .map((entry) => {
      const meta = [
        entry.role ? `role=${entry.role}` : null,
        entry.id ? `#${entry.id}` : null,
        entry.className ? `.${entry.className.replace(/\s+/g, '.')}` : null,
        entry.clickable ? 'clickable' : null,
        entry.visible === false ? 'hidden' : null,
        entry.label ? `"${entry.label}"` : null,
      ]
        .filter(Boolean)
        .join(' ')

      return `${'  '.repeat(entry.depth)}<${entry.tag}>${meta ? ` ${meta}` : ''}`
    })
    .join('\n')
}

export function formatTargetRuntimeSnapshotForPrompt(
  snapshot: SelfIterationTargetRuntimeSnapshot | null
): string {
  if (!snapshot) {
    return 'Target runtime snapshot: unavailable'
  }

  const visibleDom = snapshot.domOutline
    .filter((entry) => entry.visible !== false)
    .slice(0, 70)
    .map((entry) => {
      const meta = [
        entry.role ? `role=${entry.role}` : null,
        entry.id ? `#${entry.id}` : null,
        entry.clickable ? 'clickable' : null,
        entry.label ? `"${entry.label}"` : null,
      ]
        .filter(Boolean)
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
    '[Target Runtime Snapshot]',
    `Generated: ${new Date(snapshot.generatedAt).toISOString()}`,
    `Health source: ${snapshot.target.status}`,
    `Debug port: ${snapshot.debugPort ?? '-'}`,
    `Selected page: ${snapshot.title ?? '-'} (${snapshot.url ?? '-'})`,
    `Ready state: ${snapshot.readyState ?? '-'}`,
    `Pages: ${snapshot.pages.map((page) => `${page.type}:${page.title || page.url || page.id}`).join(' | ') || '-'}`,
    snapshot.error ? `Inspection error: ${snapshot.error}` : 'Inspection error: none',
    runtimeErrors ? `Runtime errors:\n${runtimeErrors}` : 'Runtime errors: none',
    recentConsole ? `Recent console:\n${recentConsole}` : 'Recent console: none',
    visibleDom ? `Visible DOM outline:\n${visibleDom}` : 'Visible DOM outline: unavailable',
  ].join('\n')
}

export function buildTargetSnapshotSummary(
  snapshot: SelfIterationTargetRuntimeSnapshot | null
): string {
  if (!snapshot) {
    return 'Target runtime snapshot unavailable.'
  }

  const parts = [
    snapshot.error ? `error: ${snapshot.error}` : null,
    snapshot.url ? `url: ${snapshot.url}` : null,
    snapshot.readyState ? `ready: ${snapshot.readyState}` : null,
    `pages: ${snapshot.pages.length}`,
    `dom: ${snapshot.domOutline.length}`,
    `console: ${snapshot.consoleEntries.length}`,
    `errors: ${snapshot.runtimeErrors.length}`,
    snapshot.screenshot
      ? `screenshot: ${snapshot.screenshot.width}x${snapshot.screenshot.height}`
      : null,
  ].filter(Boolean)

  return parts.join(' · ')
}

export function buildTargetSnapshotLedgerPayload(
  snapshot: SelfIterationTargetRuntimeSnapshot | null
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
    hasScreenshot: Boolean(snapshot.screenshot),
    screenshotWidth: snapshot.screenshot?.width ?? null,
    screenshotHeight: snapshot.screenshot?.height ?? null,
    error: snapshot.error,
  }
}
