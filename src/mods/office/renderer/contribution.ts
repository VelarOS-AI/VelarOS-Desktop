import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { OfficeModId } from '../identity'

import { officePreviewRenderer } from './code-viewer/officePreviewRenderer'

export const OfficeRendererContribution = {
  modId: OfficeModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {},
  runtimeProviders: [],
  specialWindows: [],
  brand: [],
  workspaceStages: [],
  chatSessionBoundaries: [],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [],
  navigationEffects: [],
  codeViewerPreviewRenderers: [officePreviewRenderer],
} satisfies DesktopRendererModContribution
