import type { PageSessionKind } from '@/config/pages.config'

interface SidebarNewSessionKindInput {
  requestedKind?: LooseOptional<PageSessionKind>
}

export function resolveSidebarNewSessionKind({
  requestedKind,
}: SidebarNewSessionKindInput): PageSessionKind {
  return requestedKind ?? 'chat'
}
