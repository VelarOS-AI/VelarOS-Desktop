import { buildBrowserInlineInferenceToolkitSnippet } from './browserInlineInferenceToolkit'

interface BrowserTargetHelperScriptOptions {
  includeAriaLabelCssPath?: boolean
}

function buildBrowserTargetHelperScript({
  includeAriaLabelCssPath = false,
}: BrowserTargetHelperScriptOptions = {}): string {
  return buildBrowserInlineInferenceToolkitSnippet(includeAriaLabelCssPath)
}

export { buildBrowserTargetHelperScript }
