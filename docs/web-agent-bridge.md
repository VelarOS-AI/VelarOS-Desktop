# Web Agent Bridge

## Purpose

Web Agent Bridge connects a signed-in website model to VelarOS Kernel without converting the
website into an API provider. The provider owns conversation history, context, model behavior and
native capabilities. VelarOS owns local tool visibility, permissions, execution and audit.

The bridge has two presentation modes, but one tool protocol and one Kernel execution path. A
provider conversation always has exactly one visible surface owner:

| `surfaceOwner` | Visible conversation | Model host | Local execution |
| -------------- | -------------------- | ---------- | --------------- |
| `desktop`      | VelarOS Desktop      | ChatGPT    | VelarOS Kernel  |
| `provider`     | ChatGPT website      | ChatGPT    | VelarOS Kernel  |

This invariant prevents feedback loops, duplicate messages and two competing copies of one
conversation.

## Desktop-owned conversations

A Desktop-owned website conversation is a normal member of a System, Project or Browser group. It
reuses that workspace's resource identity and tool policy while ChatGPT owns the remote context.

Desktop sends only the new message, attachments, current provider binding and a tool-contract
refresh when required. The extension sends the provider turn through the signed-in page's network
interfaces and returns normalized events. Desktop renders text, sources, files and tool cards.
Nothing is typed into, scraped from or navigated in the visible website.

This is the existing path for users who want VelarOS to be the conversation surface.

## Provider-owned conversations

Device pairing is global and lives beside the Desktop account controls; it is not owned by a chat
session. When the user sends a message directly on chatgpt.com, Desktop does not create a
`ChatSession`, a workspace member, an archive or a sidebar row. The extension adds a VelarOS
workspace selector to ChatGPT's native `+` menu. Only after the user binds the current website
conversation to System, a known Project root or a known Browser site does Main create an internal
`web-kernel:*` execution session and issue a short-lived tool contract.

The provider-owned lifecycle is:

1. The extension observes the native website conversation request at the network boundary.
2. It resolves the opaque workspace binding selected for that provider conversation. With no
   selection, the request stays completely native and no contract is injected.
3. It requests a headless contract using a stable provider surface ID and the opaque binding ID.
4. Main resolves that ID against its live workspace catalog, creates or reuses an invisible
   ToolContext and returns only the allowed catalog.
5. The extension adds the contract to the provider request without changing the text displayed in
   the website composer.
6. If the model returns a `velaros_tool_call`, the extension withholds that compatibility turn from
   the visible surface and asks Kernel to execute it.
7. Kernel validates the contract, catalog revision, tool name, input, permission and concurrency
   boundary before execution.
8. The extension sends the result as a hidden continuation in the same provider conversation.
9. The provider's final reply is delivered to the website. Desktop receives no conversation event.

Provider-owned sessions are bounded and disposable. At most 32 inactive mappings are retained per
paired device; older mappings are released, and their ToolContext is aborted. This bound is an
implementation resource limit, not a model-context limit.

## Transport versus presentation

Sending and receiving use provider network responses. DOM code is not part of transport. A small
presentation layer is allowed to:

- hide tool-contract, tool-call, acknowledgement and tool-result envelopes;
- hide intermediate compatibility messages after a page reload;
- render normalized VelarOS tool progress and completion cards on the website.
- add the workspace selector to the provider's native composer menu.

If website markup changes, the network bridge and Kernel execution remain independent. A broken
presentation selector may expose an ugly compatibility message, but it cannot authorize or execute
a tool.

## Tool-contract lease

Website models do not expose an API tool-registration field. A long conversation may remember that
tools exist while forgetting the current names or schemas. The bridge therefore establishes a
versioned lease inside the conversation:

- a contract ID identifies the current execution agreement;
- a catalog revision binds the exact visible tool set;
- every call and result contains both values;
- the catalog is renewed after a change, explicit uncertainty, bounded turn count or bounded time;
- `velaros_tool_catalog` recovers the current list;
- `velaros_tool_schema` recovers exact input schemas on demand;
- stale, unknown, malformed or out-of-scope calls are denied before ToolExecutor runs.

The envelope is never an authorization token. Main's live ToolRegistry, workspace policy,
permission confirmation mode and ToolExecutor remain authoritative.

## Workspace and sub-agent boundaries

Desktop-owned conversations keep the selected System, Project or Browser identity. Project
Desktop-owned conversations may expose `dispatch_agent`; their children are independent provider
conversations with a maximum of two active children and no recursive dispatch.

Provider-owned conversations deliberately have no visible Desktop workspace. Their headless
ToolContext is explicitly bound from the website menu to System, one known Project root or one
known Browser site. Project bindings may expose `dispatch_agent` under the same policy as a normal
project session; System and Browser bindings are narrowed by their own tool-space policy. No target
is inferred from whichever Desktop page happens to be open.

## Provider-native capabilities

The adapter publishes the signed-in account's actual model catalog, including availability,
context-window metadata, native capabilities and configurable reasoning efforts. Desktop-owned
conversations map these values into the shared Desktop composer. Provider-owned conversations keep
the website's own controls.

Web search, deep research, image generation and file upload remain provider-native. They do not
consume local tool slots unless the provider explicitly calls a VelarOS tool.

## Transport and security

- The server listens only on `127.0.0.1` within ports `43137-43147`.
- A WebSocket upgrade must originate from an allowed Chrome extension origin.
- Pairing codes are one-time and short-lived; resume tokens are 256-bit random values.
- Desktop protects the resume token with operating-system secure storage.
- Each local VelarOS installation has an independent device identity, edition and version.
- Website bindings use device-scoped opaque IDs; local project paths and Desktop session IDs are
  never sent to the page.
- Increasing command sequences, acknowledgements and idempotent event IDs support reconnect replay.
- Socket frames, messages, catalogs, attachments and result payloads have explicit bounds.
- Provider cookies are neither read nor exported.
- Provider-owned tool calls are serial within one surface; independent human conversations remain
  independent.
- Permission and execution audit are retained even when no Desktop conversation is rendered.

Account and provider limits still apply. A web subscription is not API quota, and the bridge does
not bypass authentication, usage policy or provider-side risk controls.

## Packaging and local testing

```bash
node scripts/build/buildResourcePlugins.mjs web-agent-bridge
node scripts/build/packagePluginArtifacts.mjs web-agent-bridge
```

Until a browser-store release exists, load the extension directory from `chrome://extensions` with
**Load unpacked**. Provider-specific transport stays under
`extensions/velaros-web-agent/providers/` and
`extensions/velaros-web-agent/content/chatgpt-network-main.js`. Website-only card rendering stays
in `extensions/velaros-web-agent/content/provider-surface-ui.js`.

Provider APIs remain private and may change. New Claude, Gemini, Kimi or GLM adapters must preserve
the single-surface-owner invariant and the same local Kernel security boundary.
