# Web Agent Bridge

## Purpose

Web Agent Bridge lets a signed-in web chat act as an AI SDK language-model provider for VelarOS.
API-backed and webpage-backed models enter the same `ModelRequestService`, `streamText`, context
compiler, tool loop, permission policy, cancellation path, and chat event stream. The extension is a
provider transport adapter, not a second Agent runtime.

The first adapter supports ChatGPT. Later Claude, Gemini, Kimi, or GLM adapters reuse the same
`LanguageModelV3` bridge contract and implement only their provider network translation.

## Runtime architecture

| Concern                                                  | Owner                                |
| -------------------------------------------------------- | ------------------------------------ |
| System, Project, or Browser workspace identity           | VelarOS                              |
| Canonical prompt, history, memory and context compaction | VelarOS AI SDK runtime               |
| Tool schemas, allow-list, approval, execution and audit  | VelarOS AI SDK runtime               |
| Pairing, account authorization, reconnect and replay     | Desktop bridge control plane         |
| AI SDK request/stream serialization over WebSocket       | Web Remote provider + Desktop bridge |
| Private webpage request/SSE adaptation                   | Chrome extension provider adapter    |
| Provider-native web search                               | Web chat provider                    |
| Account entitlement and expiration                       | VelarOS Cloud                        |

`LanguageModelV3` is the internal canonical model boundary. Because `AbortSignal`, `URL`,
`Uint8Array`, `Date`, and `ReadableStream` cannot be copied directly into JSON, the provider script
converts each call into a versioned JSON-safe mirror containing the normalized prompt, files, tools,
tool choice, response format, model settings and context digest. The extension returns standard
AI SDK stream parts such as `text-delta`, `tool-call`, `finish`, and `error`.

## Context and visible UI isolation

VelarOS is the only authoritative context. The signed-in ChatGPT page is an authenticated network
host and is never treated as the conversation UI.

Every model call carries a complete canonical snapshot and a context digest. The ChatGPT adapter
sends each snapshot through a new isolated request with `history_and_training_disabled` enabled. It
does not reuse the visible conversation, append to ChatGPT sidebar history, or navigate the bound tab
to the provider's internal conversation. Responses and tool calls are rendered only by VelarOS.

The raw snapshot and provider compatibility codec still have to be sent to the selected provider for
inference. They are isolated from the user-visible ChatGPT page; they are not hidden from the provider
service itself.

## Authorization model

- Official and administrator accounts have implicit long-term access.
- A regular account needs an `account_feature_grants` row for `web-agent-bridge`.
- A grant can be long-term or expire after 1–3650 days.
- Revoked and expired grants disappear from the account feature snapshot and plugin manifest.
- Desktop performs an online authorization check before pairing, resuming, and opening a model
  stream.
- The provider script cannot register while the account feature or installed plugin is unavailable.
  Side-loading the extension therefore does not unlock the Desktop provider.

Administration changes are audited as `account.web-agent-bridge.granted` or
`account.web-agent-bridge.revoked`.

## Model and tool flow

1. Desktop creates a six-digit, five-minute pairing code for the current VelarOS session.
2. The extension pairs one signed-in provider tab over a loopback-only WebSocket and receives a
   random resume token. The tab only supplies authenticated network access; its visible conversation
   remains untouched.
3. Normal chat execution resolves `web-remote` through `createLanguageModelFactory()` like any API
   provider.
4. The provider serializes the AI SDK `LanguageModelV3CallOptions`; Desktop forwards the normalized
   request to the bound extension.
5. The ChatGPT adapter translates that snapshot into an isolated temporary provider request without
   reading or writing the page DOM and without opening the resulting provider conversation.
6. A normal response becomes standard AI SDK text stream parts. A VelarOS tool request becomes a
   standard AI SDK `tool-call` part.
7. The existing VelarOS tool executor applies normal visibility, permission, approval, result
   serialization and audit rules. Its `tool-result` is included in the next canonical AI SDK call.
8. Cancellation aborts the normal execution signal, the provider stream, the bridge request and the
   provider fetch/WebSocket.

ChatGPT's private endpoint does not currently expose registration of arbitrary client tools. The
ChatGPT adapter therefore uses `<velaros_tool_call>` only as a private provider-compatibility codec.
That marker is parsed inside the extension and never forms a second Desktop tool protocol or tool
runtime.

Up to four file parts and 20 MB total are forwarded through ChatGPT's authenticated upload
interface. Missing provider capabilities such as exact token usage are reported as unavailable; the
adapter does not fabricate values.

## Transport security

- The server listens only on `127.0.0.1` within ports `43137–43147`.
- The WebSocket upgrade must originate from a Chrome extension origin.
- Pairing codes are one-time and short-lived; binding tokens are 256-bit random values.
- Tokens are scoped to one VelarOS session binding and expire after eight hours of inactivity.
- Commands use increasing sequence numbers and acknowledgements; unacknowledged commands replay
  after resume. Extension events use unique IDs and idempotent acknowledgements.
- Socket frames and normalized model requests are bounded.
- Chat provider cookies are neither read nor exported.
- Provider requests use temporary history mode and never navigate the bound tab to an internal
  conversation.
- Closing a bound tab or navigating away from the supported provider disconnects the binding.

## Packaging and local testing

```bash
node scripts/build/buildResourcePlugins.mjs web-agent-bridge
node scripts/build/packagePluginArtifacts.mjs web-agent-bridge
```

The installed plugin exposes its `extension` directory in the Desktop bridge panel. Until a signed
browser-store release exists, load that directory from `chrome://extensions` using **Load unpacked**.
The ChatGPT network interface is private and may change. Compatibility updates stay isolated to
`extensions/velaros-web-agent/content/chatgpt-network-main.js`; failures are explicit and never fall
back to DOM automation.

Using a web account does not turn its subscription into API quota. Availability, limits, and allowed
automation remain governed by the selected chat provider and account.

## Current adapter boundary

- Standard AI SDK text, image/file input, tool calls, tool results, cancellation, replay, temporary
  provider requests and multiple workspace bindings are supported.
- The current private ChatGPT response is normalized after the provider response completes; the
  protocol already supports incremental stream parts, so provider adapters can add token-level
  forwarding without changing VelarOS chat execution.
- Exact usage, log probabilities, and every provider-specific structured-output feature may be
  unavailable on the webpage endpoint.
- Claude, Gemini, Kimi, and GLM need their own network adapter and manifest host permission; they do
  not fork the VelarOS model runtime or tool loop.
