import widgetSandboxDesignCss from '@/styles/components/debug/toolRenders/widget/widgetSandboxDesign.css?raw'
import widgetSvgFitSandboxCss from '@/styles/components/debug/toolRenders/widget/widgetSvgFitSandbox.css?raw'

/** Injected into widget iframe `<style>` (VelarOS widget design tokens + base controls). */
export const WIDGET_DESIGN_CSS = widgetSandboxDesignCss

/** Extra rules when widget body is SVG (scale to host width). */
export const WIDGET_SVG_FIT_CSS = widgetSvgFitSandboxCss
