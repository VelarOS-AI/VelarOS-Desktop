import { type ReactElement, useState } from 'react'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { toNullable } from '@velaros-ai/core'

import { BrowserElementPickerButton } from '../../components/chat/browser/chrome/BrowserElementPickerButton'
import { BrowserHeaderControls } from '../../components/chat/browser/chrome/BrowserHeaderControls'
import { BrowserSaveRecipeStepButton } from '../../components/chat/browser/chrome/BrowserSaveRecipeStepButton'
import { BrowserWorkspaceStage } from '../../components/chat/browser/workspace/BrowserWorkspaceStage'
import type { ChatBrowserWorkspaceSurfaceModel } from '../../hooks/chat/browser/useChatBrowserWorkspaceSurface'

interface DesktopControlledBrowserSurfaceViewProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  sessionId: string
  onElementPicked: (selection: BrowserElementSelection) => void
  onRequestClose: () => void
}

/**
 * Desktop Agent 表面的正式受控浏览器。
 *
 * 它复用聊天页 Browser Runtime 的 attach/stage/picker 链路，和 Agent 浏览器工具操作
 * 同一个 WebContents；旁边已有的本地 debug webview 仍保持独立多标签预览用途。
 */
export function DesktopControlledBrowserSurfaceView({
  browserSurface,
  sessionId,
  onElementPicked,
  onRequestClose,
}: DesktopControlledBrowserSurfaceViewProps): ReactElement {
  const stage = browserSurface.stage
  const [lastSelection, setLastSelection] = useState<Nullable<BrowserElementSelection>>(null)

  const handlePicked = (selection: BrowserElementSelection): void => {
    setLastSelection(selection)
    onElementPicked(selection)
  }

  const persistentAction = <BrowserElementPickerButton stage={stage} onPicked={handlePicked} />
  const collapsibleActions = (
    <BrowserSaveRecipeStepButton sessionId={sessionId} selection={lastSelection} />
  )
  // 表面关闭只隐藏并保留受控页面；真正的空间退出由 Agent 切换工具完成，
  // 避免用户点 X 后把正在执行的 Browser 身份变成“身份仍在、context 已清空”。
  const toolbar = (
    <BrowserHeaderControls
      controller={stage}
      browserSiteUrls={browserSurface.browserSiteUrls}
      onSelectBrowserSite={browserSurface.selectBrowserSite}
      onOpenBrowserHome={onRequestClose}
      onNavigateAddress={browserSurface.openBrowserLink}
      persistentAction={persistentAction}
      collapsibleActions={collapsibleActions}
    />
  )

  return (
    <BrowserWorkspaceStage
      viewportRef={stage.viewportRef}
      webviewRef={stage.webviewRef}
      currentUrl={toNullable(stage.addressUrl ?? browserSurface.browserContext?.url)}
      currentUrlLabel={stage.addressLabel}
      hasPresentedPage={!!stage.pageState.url}
      isNavigating={stage.isNavigating}
      isPagePending={stage.isPagePending}
      isSettingViewport={stage.isSettingViewport}
      isZooming={stage.isZooming}
      isZoomOverlayVisible={stage.isZoomOverlayVisible}
      pageZoomFactor={stage.pageZoomFactor}
      viewport={stage.pageState.viewport}
      browserViewMode={stage.browserViewMode}
      presentationError={stage.presentationError}
      renderWebview={browserSurface.browserAutomationMode === 'webview'}
      toolbarSlot={toolbar}
      webviewPartition={browserSurface.webviewPartition}
      onNavigateAddress={browserSurface.openBrowserLink}
      onReload={() => void stage.navigate('reload')}
      onPageZoom={stage.setPageZoom}
      onViewportResize={stage.setViewport}
    />
  )
}
