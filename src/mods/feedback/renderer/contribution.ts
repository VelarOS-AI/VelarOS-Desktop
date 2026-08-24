import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { FeedbackModId } from '../identity'

export const FeedbackRendererContribution = {
  modId: FeedbackModId,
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
