export const GuidelineModules = ['diagram', 'mockup', 'interactive', 'chart', 'art'] as const

/** show_widget 可按需加载的说明模块。 */
export type GuidelineModule = (typeof GuidelineModules)[number]

/** 所有 widget 类型都必须遵守的核心规则。 */
const CoreGuidelines = `# VelarOS visual widget guidelines

Use show_widget to render inline visual content in the conversation: SVG diagrams, charts, dashboards, forms, calculators, games, canvas demos, or interactive HTML explainers.

Core rules:
- Put explanatory prose in the normal assistant response, outside the widget.
- widget_code is a fragment only. Do not include DOCTYPE, html, head, or body tags.
- SVG should start with <svg>. HTML should start with the visible content.
- Keep the outer background transparent or white; the host chat surface provides the frame.
- Prefer flat surfaces, subtle borders, compact spacing, and native controls.
- Avoid decorative gradients, glow, blur, heavy shadows, emojis, and large marketing layouts.
- Use sentence case. Keep headings modest: 22px max for h1, 18px for h2, 16px for h3.
- Use CSS variables for UI colors: --color-text-primary, --color-text-secondary, --color-background-primary, --color-background-secondary, --color-border-tertiary, --border-radius-md, --border-radius-lg.
- Avoid nested scrolling. Let the widget auto-size vertically.
- External scripts and modules may load from HTTPS URLs. Do not use http:, file:, data:, or javascript: script URLs.
- sendPrompt(text) is available for actions that should ask VelarOS to continue thinking. openLink(url) is available for external links.
- Progressive widgets: wire buttons, list rows, or hotspots to sendPrompt with a short directive (include enough context) so the next assistant turn can call show_widget again with a narrower, more detailed view instead of cramming everything into one oversized card.
- Streaming order for HTML widgets: CSS first in a <style> block, HTML content second, JavaScript last in a <script> block. This lets the user see a styled layout before scripts finish loading or running.
- Make every widget easy for a future revision: use stable class names, semantic data-* attributes for important regions, and short section comments before major CSS/HTML/JS blocks.
- When modifying a prior widget, preserve the previous structure and class names unless the user asks for a redesign. Emit the full updated widget_code, not a patch.
`

const DiagramGuidelines = `## diagram

Use SVG for flowcharts, structural diagrams, and illustrative diagrams.

- Keep diagrams readable at chat width: usually 680-760px viewBox width.
- Set the outer <svg> to width="100%" with a viewBox, and avoid fixed pixel width attributes so the widget fills the chat width.
- Size boxes from their longest label before drawing arrows.
- Arrows must not cross unrelated boxes or labels; route around with L-shaped paths when needed.
- Use 3-5 major nodes per diagram. Split dense systems into multiple widgets.
- For SVG text, set explicit x/y and keep labels inside the viewBox with generous padding.
- Use color to encode meaning, not sequence. Two or three color groups is usually enough.
`

const MockupGuidelines = `## mockup

Use HTML for UI mockups, forms, cards, dashboards, and bounded records.

- Match VelarOS: quiet white surfaces, 0.5px or 1px borders, 8-12px radius, restrained type.
- Do not nest cards inside cards.
- Dense work tools should prioritize scanability over hero-style composition.
- Use icon-like controls and native inputs where possible.
- Tables with many columns should be regular markdown outside the widget unless the widget needs interaction.
- When deeper detail would clutter the layout, use sendPrompt on a card or row so the next show_widget can focus on that slice alone.
`

const InteractiveGuidelines = `## interactive

Use HTML with inline script for explainers and controls.

- Put controls at the top or near the thing they affect.
- Use sliders, toggles, buttons, segmented controls, and live readouts.
- Round every displayed number with Math.round(), toFixed(), or Intl.NumberFormat.
- Prefer CSS transform/opacity animations, or TimerScope.nextFrame when JavaScript needs to join a native animation frame.
- Respect reduced motion with @media (prefers-reduced-motion: no-preference) for decorative loops.
- Use sendPrompt() when the user should drive depth: e.g. "Show details for …", "Drill into step …", or "Render the next widget focused on …" so the host runs another model turn and you emit a fresh show_widget. Keep local JS for pure filtering, math, and UI toggles that do not need new HTML from the model.
`

const ChartGuidelines = `## chart

Use HTML and Chart.js when a chart is useful.

- Load Chart.js from https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.js.
- Wrap each canvas in a div with explicit height and position: relative.
- Use responsive: true and maintainAspectRatio: false.
- For horizontal bars, height should be at least number_of_bars * 40 + 80.
- Disable the default Chart.js legend when a compact custom legend is clearer.
- Add values or percentages to categorical legends so the chart remains scannable.
`

const ArtGuidelines = `## art

Use SVG or canvas for illustration and generative art.

- Fill the available canvas without making the host card feel heavy.
- Use simple primitives, paths, repetition, and clear silhouettes.
- Texture should come from repeated marks, hatching, or dots rather than filters.
- If animation helps, keep it purposeful and light.
- Physical scenes may use hardcoded colors; UI-like widgets should use CSS variables.
`

/** 模块名到具体说明文本的映射。 */
const ModuleGuidelines: Record<GuidelineModule, string> = {
  diagram: DiagramGuidelines,
  mockup: MockupGuidelines,
  interactive: InteractiveGuidelines,
  chart: ChartGuidelines,
  art: ArtGuidelines,
}

/** 拼装 widget 使用说明；未指定模块时默认给 interactive，适配最常见控件类组件。 */
export function getGuidelines(modules: GuidelineModule[]): string {
  const selectedModules: GuidelineModule[] = !modules.isEmpty ? modules : ['interactive']
  const seen = new Set<GuidelineModule>()
  // 去重保序，避免模型重复请求同一模块导致说明膨胀。
  const sections = selectedModules.flatMap((module) => {
    if (seen.has(module)) return []

    seen.add(module)
    return [ModuleGuidelines[module]]
  })

  return [CoreGuidelines, ...sections].join('\n')
}
