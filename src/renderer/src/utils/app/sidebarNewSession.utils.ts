import type { PageSessionKind } from '@/pages/registry/pageRegistry'

interface SidebarNewSessionKindInput {
  requestedKind?: LooseOptional<PageSessionKind>
}

export function resolveSidebarNewSessionKind({
  requestedKind,
}: SidebarNewSessionKindInput): PageSessionKind {
  return requestedKind ?? 'chat'
}
