/**
 * Bun 单测运行在 Node-ish 宿主中；`electron` 包不会提供真实的 `ipcMain` 等运行时。
 * preload 中用 `mock.module` 占位，便于加载依赖 `@electron-toolkit/typed-ipc/main` 的模块树。
 */
import { mock } from 'bun:test'

const ipcMainStub = {
  on: (): void => undefined,
  handle: (): void => undefined,
  removeAllListeners: (): void => undefined,
  removeHandler: (): void => undefined,
}

const appStub = {
  isPackaged: true,
  getPath: (): string => '/tmp/velaros-bun-test-electron-user-data',
  getVersion: (): string => '0.0.0-test',
}

const nativeImageStub = {
  createEmpty: (): ReturnType<typeof createNativeImageStub> => createNativeImageStub(),
  createFromBuffer: (bytes: Buffer): ReturnType<typeof createNativeImageStub> =>
    createNativeImageStub(bytes),
}

function createNativeImageStub(bytes: Buffer<ArrayBufferLike> = Buffer.alloc(0)): {
  isEmpty: () => boolean
  getSize: () => { width: number; height: number }
  resize: () => ReturnType<typeof createNativeImageStub>
  toBitmap: () => Buffer<ArrayBufferLike>
  toPNG: () => Buffer<ArrayBufferLike>
} {
  return {
    isEmpty: () => false,
    getSize: () => ({ width: 1, height: 1 }),
    resize: () => createNativeImageStub(bytes),
    toBitmap: () => Buffer.alloc(64 * 64 * 4),
    toPNG: () => bytes,
  }
}

void mock.module('electron', () => ({
  ipcMain: ipcMainStub,
  app: appStub,
  BrowserWindow: class BrowserWindowStub {},
  shell: {
    openExternal: async (): Promise<void> => undefined,
    openPath: async (): Promise<string> => '',
    showItemInFolder: (): void => undefined,
  },
  dialog: {},
  nativeImage: nativeImageStub,
  session: {},
  contextBridge: { exposeInMainWorld: (): void => undefined },
  default: { ipcMain: ipcMainStub, app: appStub, nativeImage: nativeImageStub },
}))
