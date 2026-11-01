import type { TourDefinition } from '../model/tourTypes'

/**
 * 更新入口教学使用稳定 id，不随安装包版本重复展示。
 * 它复用主 TourHost，避免和新手引导叠出第二层遮罩。
 */
export const DesktopUpdateTour: TourDefinition = {
  id: 'desktop-update',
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
