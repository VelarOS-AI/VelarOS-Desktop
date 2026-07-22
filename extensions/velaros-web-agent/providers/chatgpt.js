;(() => {
  const registry = globalThis.VelarOSWebAgentProviderAdapters || []
  registry.push({
    id: 'chatgpt',
    origin: 'https://chatgpt.com/',
    mainScript: 'content/chatgpt-network-main.js',
    relayScript: 'content/chatgpt-network.js',
    surfaceScript: 'content/provider-surface-ui.js',
    capabilities: [
      { kind: 'language.generate', execution: 'provider', optional: false, streaming: true },
      { kind: 'web.search', execution: 'provider', optional: true, streaming: false },
      { kind: 'research.deep', execution: 'provider', optional: true, streaming: true },
      { kind: 'file.input', execution: 'provider', optional: true, inputMediaTypes: ['image/*'] },
      { kind: 'file.output', execution: 'provider', optional: true, outputMediaTypes: ['image/*'] },
      {
        kind: 'image.generate',
        execution: 'provider',
        optional: true,
        outputMediaTypes: ['image/png', 'image/webp'],
      },
    ],
  })
  Object.defineProperty(globalThis, 'VelarOSWebAgentProviderAdapters', {
    value: registry,
    configurable: false,
    writable: false,
  })
})()
