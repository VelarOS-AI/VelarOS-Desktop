# Chat LaTeX Rendering Design

## Scope

Enable LaTeX rendering only in chat message Markdown. Other Markdown surfaces, including component docs and skill previews, remain unchanged.

## Architecture

Chat messages already render through `ReactMarkdown` in `MessageMarkdownBlocks.tsx`. The integration will mirror AirJelly: add `remark-math` to the chat remark plugin list, add `rehype-katex` to the chat rehype plugin list, and import KaTeX CSS through the renderer global CSS entry.

To keep the rendering component focused and testable, the Markdown plugin arrays live in a small chat-only module. `MessageMarkdownBlocks.tsx` consumes those arrays for both complete messages and streaming chunks.

## Behavior

Inline math such as `$a^2 + b^2 = c^2$` renders as inline KaTeX. Block math such as `$$\int_0^1 x^2 dx$$` renders as a display formula. Existing GFM behavior, code block rendering, link handling, streaming caret handling, and message tail markers must keep their current behavior.

## Error Handling

KaTeX receives the Markdown AST from `rehype-katex`. Invalid formulas fall back to the plugin's normal rendering behavior rather than adding custom recovery logic in the chat component.

## Testing

Add a focused Bun test for the chat Markdown plugin configuration. Run the new test first to see it fail, then implement the minimal configuration and run it again. Finish with renderer typecheck or the narrowest relevant verification command available.
