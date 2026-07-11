import { describe, expect, test } from 'bun:test'

import { CdpExternalBrowserLauncher } from '../../../packages/browser-runtime/src/CdpExternalBrowserLauncher'

describe('CdpExternalBrowserLauncher', () => {
  test('launches Chrome with a native automation disclosure alongside CDP', async () => {
    let launchArgs: string[] = []
    const launcher = new CdpExternalBrowserLauncher({
      existsSync: () => true,
      mkdtemp: async () => '/tmp/velaros-cdp-test',
      readFile: async () => '9222\n/devtools/browser/test',
      rm: async () => undefined,
      unlink: async () => undefined,
      processKill: () => true,
      spawn: (_command, args) => {
        launchArgs = args
        return {
          pid: 123,
          exitCode: null,
          signalCode: null,
          killed: false,
          kill: () => true,
        }
      },
      fetch: async () =>
        new Response(
          JSON.stringify([
            {
              type: 'page',
              url: 'https://example.com/',
              title: 'Example',
              webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/test',
            },
          ])
        ),
      connectPageDriver: async () => ({}) as never,
    })

    const session = await launcher.launch({
      platform: 'darwin',
      url: 'https://example.com/',
    })

    expect(launchArgs).toContain('--remote-debugging-port=0')
    expect(launchArgs).toContain('--enable-automation')
    session.dispose()
  })
})
