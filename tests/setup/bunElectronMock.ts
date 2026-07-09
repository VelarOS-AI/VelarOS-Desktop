import { AppError } from '@velaros/core/error'

type MockIpcRenderer = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  on: (channel: string, listener: (...args: unknown[]) => void) => () => void
  sendSync: (channel: string, ...args: unknown[]) => unknown
}

const globalWithWindow = globalThis as typeof globalThis & {
  window?: typeof globalThis & {
    electron?: {
      ipcRenderer: MockIpcRenderer
    }
  }
}

globalWithWindow.window ??= globalThis
globalWithWindow.window.electron ??= {
  ipcRenderer: {
    invoke: async (channel) => {
      throw new AppError('IPC', `Unexpected IPC invoke in test: ${channel}`)
    },
    on: () => () => undefined,
    sendSync: (channel) => {
      throw new AppError('IPC', `Unexpected sync IPC in test: ${channel}`)
    },
  },
}
