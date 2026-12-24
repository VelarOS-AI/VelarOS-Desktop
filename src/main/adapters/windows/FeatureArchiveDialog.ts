import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

import { getVelarWindowIdentity } from './WindowIdentity'

/** 保存位置只来自发起请求的主窗口上的原生对话框。 */
export async function pickFeatureArchiveDestination(
  event: IpcMainInvokeEvent,
  id: string
): Promise<Nullable<string>> {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (
    !owner ||
    owner.isDestroyed() ||
    owner.webContents !== event.sender ||
    event.senderFrame !== event.sender.mainFrame ||
    getVelarWindowIdentity(owner)?.kind !== 'main'
  )
    throw new AppError('FORBIDDEN', 'Feature export requires the main window')

  const name = id.replace(/^@velaros-ai\/skill-|^@/u, '').replace(/[^a-z0-9._-]/giu, '-')
  const result = await dialog.showSaveDialog(owner, {
    defaultPath: `velaros-${name}.zip`,
    filters: [{ name: 'ZIP', extensions: ['zip'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  })
  return result.canceled ? null : result.filePath
}
