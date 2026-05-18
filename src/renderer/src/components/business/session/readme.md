# Session Business Components

Session components expose reusable conversation-session affordances that are not tied to one page shell.

## Public Imports

Use the business component entry:

```ts
import { SessionStickyDock } from '@/components/business'
import type { SessionStickyDockItem } from '@/components/business'
```

Domain-specific imports are also allowed when ownership is clearer:

```ts
import { SessionStickyDock } from '@/components/business/session'
```

## Rules

- Accept stable view models rather than live chat runtime objects.
- Keep navigation side effects explicit and limited to user-triggered actions.
- Do not import chat, debug, settings, shell, feature, or page components from this domain.
