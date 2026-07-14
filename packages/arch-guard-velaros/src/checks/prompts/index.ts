import type { Check } from '@velaros/arch-guard'

import { workspaceToolNameReferences } from './workspaceToolNameReferences'

/** Prompt/tool-schema architecture checks for model-facing text. */
const velarosPromptChecks: readonly Check[] = [workspaceToolNameReferences]

export { velarosPromptChecks, workspaceToolNameReferences }
