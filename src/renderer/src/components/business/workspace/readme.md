# Workspace Business Components

Workspace components expose the session workspace picker and add-root flow as a reusable business component.

## Public Imports

Use the business component entry:

```ts
import { WorkspaceSessionControl } from '@/components/business'
import type { WorkspaceSessionControlProps } from '@/components/business'
```

Feature and page code should not import from legacy `components/chat/workspace` paths. Use the business entry instead.

## When To Use

- A surface needs to show the active workspace for a session.
- A surface needs the standard add workspace action.
- A surface needs the same project/browser/session workspace switching behavior as chat.

## When Not To Use

- Do not use it to derive workspace state in parent pages.
- Do not call preload APIs in parent components to duplicate the state this control already owns.
- Do not expose raw IPC fields through props; pass the stable session id and refresh key.

## Visual Domain

The current implementation uses the main window `--ui-*` density and `WorkspaceSessionControl.module.css`.
Workbench/editor-specific adaptations should be added through a documented variant instead of local CSS overrides.
