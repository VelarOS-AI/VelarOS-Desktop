/** 为模型供应商选择 Desktop 的 HTTP 传输。 */
import type { CreateModelRuntimeCompositionOptions } from '@velaros-ai/velaros/model'

// 本地回环请求捕获的 Codex CLI 交互模式 UA。固定参考值，应用无需启动 CLI。
const CodexCliUserAgent =
  'codex-tui/0.171.0-alpha.13.2 (Windows 10.0.19045; x86_64) dumb (codex-tui; 0.171.0-alpha.13.2)'

export function createDesktopModelFetchForProvider(
  fetch: typeof globalThis.fetch
): NonNullable<CreateModelRuntimeCompositionOptions['fetchForProvider']> {
  const fetchAsCodex: typeof globalThis.fetch = (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    )
    headers.set('User-Agent', CodexCliUserAgent)
    return fetch(input, { ...init, headers })
  }
  return (provider) => (provider === 'openai-responses' ? fetchAsCodex : undefined)
}
