import type { PreloadApi } from './apiContract'

declare global {
  interface Window {
    api: PreloadApi
  }
}

export {}
