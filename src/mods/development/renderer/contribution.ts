import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { DevelopmentModId } from '../identity'

export const DevelopmentRendererContribution = {
  modId: DevelopmentModId,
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
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
