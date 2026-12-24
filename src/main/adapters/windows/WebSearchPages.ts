import { app, BrowserWindow, net, session } from 'electron'
import { WebSearchPages as HostWebSearchPages } from '@velaros-ai/host-runtime/WebSearchPages'
import { WebSearchPartition } from '@shared/browser/browserPartition'
import { userFacingError } from '@shared/UserFacingError'
import { tagVelarWindow } from './WindowIdentity'

export class WebSearchPages extends HostWebSearchPages {
  public constructor() {
    super({
      BrowserWindow,
      net,
      devTools: !app.isPackaged,
      session: () => session.fromPartition(WebSearchPartition),
      tag: (window) => tagVelarWindow(window, 'web-search'),
      error: userFacingError,
    })
  }
}
