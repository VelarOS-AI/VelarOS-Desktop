# VelarOS Web Agent Bridge (official preview)

This Manifest V3 extension connects a signed-in ChatGPT page to VelarOS without treating the
website like an API. ChatGPT owns its conversation history and native model behavior; VelarOS
Kernel owns local tools, permissions and execution.

Every provider conversation has one visible surface owner:

- **Desktop-owned**: the user chats in VelarOS. ChatGPT is a background model host and the website
  conversation is not mirrored into the visible page.
- **Provider-owned**: the user chats on chatgpt.com. VelarOS creates only a headless Kernel
  execution session. It does not create a Desktop chat, workspace member or sidebar entry.

The extension uses ChatGPT's authenticated network interfaces for message transport. DOM code is
presentation-only: it hides compatibility envelopes and renders normalized VelarOS tool cards. The
extension never reads or exports ChatGPT cookies.

Transport to Desktop is a persistent WebSocket on `127.0.0.1:43137-43147`, authenticated by a
one-time pairing code and a random resume token.

## Development install

1. Install **Web Agent Bridge** from the VelarOS plugin marketplace with an authorized account.
2. Locate the extension directory from the installed plugin entry.
3. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select that
   directory.
4. Open and sign in to `https://chatgpt.com/`.
5. In VelarOS, use the global bridge button beside the account name and generate a pairing code.
6. Open this extension popup in the ChatGPT tab, enter the code, and connect.
7. In ChatGPT's `+` menu, choose the VelarOS workspace for that website conversation.

For source-tree development, step 2 can point directly to this directory.

## Supported in this preview

- Desktop-owned ChatGPT members under System, Project and Browser workspace groups.
- Provider-owned ChatGPT conversations explicitly bound to an invisible System, Project or Browser
  Kernel tool session from ChatGPT's native `+` menu.
- No message mirroring: a conversation is rendered only by its surface owner.
- Account-specific model discovery, context metadata and reasoning-effort mapping.
- Text, files, sources, generated images, web search and deep research.
- Versioned local tool contracts with normal VelarOS permission, execution and audit checks.
- Structured tool cards on Desktop or ChatGPT, depending on the surface owner.
- Pairing expiry, sequence/ACK replay and browser-restart recovery.

Provider-specific network logic lives in `providers/` and `content/chatgpt-network-main.js`.
Presentation-only website UI lives in `content/provider-surface-ui.js`. Future Claude, Gemini, Kimi
or GLM adapters can reuse the ownership and tool protocol without changing VelarOS Kernel.
