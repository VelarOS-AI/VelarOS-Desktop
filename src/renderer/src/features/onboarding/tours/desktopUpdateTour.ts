import type { TourDefinition } from '../model/tourTypes'

/**
 * 更新引导以目标版本组成独立 id，因此每个可更新版本只自动展示一次。
 * 它复用主 TourHost，避免和新手引导叠出第二层遮罩。
 */
export function createDesktopUpdateTour(targetVersion: string): TourDefinition {
  return {
    id: `desktop-update:${targetVersion}`,
    version: 1,
    steps: [
      {
        id: 'desktop-update-entry',
        anchorId: 'sidebar-desktop-update',
        titleKey: 'tour.desktopUpdateTitle',
        bodyKey: 'tour.desktopUpdateBody',
        ctaKey: 'tour.desktopUpdateCta',
        placement: 'right',
        missingAnchor: 'skip',
        advance: { kind: 'next' },
      },
    ],
  }
}
