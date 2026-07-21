# VelarOS Web Agent Bridge (official preview)

This Manifest V3 extension uses a signed-in `chatgpt.com` tab as a private temporary model transport
for one VelarOS workspace. It never reads or exports ChatGPT cookies, modifies the visible ChatGPT
conversation, or opens an internal provider conversation. Transport is a persistent WebSocket to the
VelarOS loopback service on `127.0.0.1:43137-43147`, authenticated with a one-time pairing code plus
a random resume token.

The extension is distributed by the official `web-agent-bridge` resource plugin. The Cloud account
grant is a separate gate: official accounts are allowed by default, while regular accounts need an
active administrator grant. Installing or side-loading the extension does not bypass that check.

## Development install

1. Install **Web Agent Bridge** from the VelarOS plugin marketplace with an authorized account.
2. In the plugin entry, locate the installed extension directory.
3. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select that
   extension directory.
4. Open and sign in to `https://chatgpt.com/`.
5. In a VelarOS System, Project, or Browser workspace, select **Web Remote / ChatGPT Web**, click the
   plug icon, and generate a code.
6. Open the extension popup in the ChatGPT tab, enter the code, and connect.

For source-tree development, step 2 can point directly to this directory.

The ChatGPT provider adapter receives normalized AI SDK `LanguageModelV3` requests and uses the
page's own authenticated network interfaces for isolated temporary requests, replies, cancellation,
and file upload. It does not inspect, fill, click, scrape, or navigate the ChatGPT page. Raw prompt
snapshots and provider compatibility markers never appear in the visible ChatGPT conversation;
VelarOS owns all rendering. Provider-specific network logic lives in
`content/chatgpt-network-main.js`, so future Claude, Gemini, Kimi, or GLM adapters can be added
without changing the VelarOS model runtime.

## Supported in this preview

- Independent ChatGPT tabs for multiple VelarOS workspace sessions.
- VelarOS-authoritative AI SDK prompt snapshots sent as isolated temporary provider requests.
- Up to four file parts and 20 MB total per model request.
- Standard AI SDK tool calls executed by the normal VelarOS tool and permission runtime.
- Immediate cancellation, pairing expiry, sequence/ACK replay, browser restart recovery, and
  automatic cleanup when a bound tab closes or leaves `chatgpt.com`.
