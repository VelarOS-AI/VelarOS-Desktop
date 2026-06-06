# Git Business Components

Git business components expose the shared workspace Git affordances used by chat, shell and workbench surfaces.

## Public Imports

Use the business component entry:

```ts
import { WorkspaceGitCommitControl } from '@/components/business'
```

Feature and page code should not import from legacy `components/shell/WorkspaceGitCommitControl` paths. Use the business entry instead.

## When To Use

- A surface needs the shared branch and dirty-state affordance.
- A surface needs to trigger the standard commit, branch switch, update or upload behavior.
- A workbench surface needs to reuse the same Git summary and commit rules as chat.

## When Not To Use

- Do not duplicate Git summary fetching in the parent just to drive this control.
- Do not create a feature-local commit button with different branch switching behavior.
- Do not pass raw Git status DTOs into this component; it owns its summary hook.

## Visual Domain

The current implementation owns its styles in
`styles/components/business/git/WorkspaceGitControl.module.css`.
Future editor-specific density should be added as a documented variant before workbench overrides the internals.
