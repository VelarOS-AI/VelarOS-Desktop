import type { PreloadApi } from '@velaros/ipc'

declare global {
  interface Window {
    api: PreloadApi
  }
}

export {}
