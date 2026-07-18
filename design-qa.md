# VelarOS 个人中心设计 QA

## Comparison target

- Source visual truth: `/Users/mac/WebstormProjects/VelarOS-Desktop/scratchpad/velaros-profile-design.png`
- Implementation screenshot: `/Users/mac/WebstormProjects/VelarOS-Desktop/scratchpad/velaros-profile-implementation.png`
- Viewport: `1440 × 1024`, device scale factor `1`
- State: light theme, signed-in account, `/account/profile`, account popover open
- Full-view comparison: `/Users/mac/WebstormProjects/VelarOS-Desktop/scratchpad/velaros-profile-design-qa-comparison.png`
- Focused comparison: `/Users/mac/WebstormProjects/VelarOS-Desktop/scratchpad/velaros-profile-design-qa-focus.png`

## Findings

- No actionable P0, P1, or P2 findings remain.
- The implementation intentionally shows live account and local usage values, so the trial label, dates, balance, initials, and empty activity bars differ from the illustrative design data. The structure and empty-data behavior match the design intent.

## Required fidelity surfaces

- Fonts and typography: the design and implementation both use the product system-font stack. Heading, identity, summary, section, and compact-menu hierarchy are aligned; no broken wrapping or truncation was observed.
- Spacing and layout rhythm: the 288px sidebar, four-column summary, two-column content grid, 36px account trigger, 36px profile entry, 272px popover width, and compact 34px menu rows match the intended density. The live popover is 297px high and remains anchored above the trigger.
- Colors and visual tokens: the final design uses the existing neutral VelarOS palette. The implementation maps surfaces, borders, muted states, destructive logout, and primary actions to product tokens rather than copying Codex colors.
- Image quality and asset fidelity: this screen has no raster product imagery. Account initials come from the live account snapshot, and all interface icons use the existing Phosphor icon family; no emoji, handcrafted SVG, or CSS illustration substitutes were added.
- Copy and content: labels describe VelarOS-owned capabilities—software entitlement, model balance, local Token usage, Workbench, plugin marketplace, experiments, redemption, subscription, archive, and support. Codex-only public-profile, sharing, streak, and social-stat concepts were not copied.

## States and interactions checked

- Clicking the top user row in the account popover navigates to `#/account/profile`.
- Account trigger height: 36px; profile entry height: 36px; popover: 272px × 297px.
- “使用兑换码” opens the existing redemption dialog.
- “查看详细用量” navigates to `#/account/token-usage`.
- Velar Credits balance, usage totals, estimated cost, and top-up history are consolidated under `#/account/token-usage`; the standalone software-access page and menu entry are removed.
- No document or main-content horizontal overflow at 1440×1024, 980×760, or 760×700.
- Electron render check reported no console errors or page errors.

## Comparison history

1. Pass 1 found two P2 issues: the first mock used a non-system green accent, and a one-day current-month range repeated the same calendar date three times on the chart axis.
2. Fixes: remapped the mock to VelarOS neutral tokens and changed the chart axis to use each usage bucket's short label, producing `0:00`, `11:00`, and `23:00` for an hourly range.
3. Pass 2 used the updated full-view and focused comparison evidence above. No actionable P0, P1, or P2 differences remained.

## Open questions

- None.

## Implementation checklist

- [x] Keep profile data on existing Cloud account and local Token-usage sources.
- [x] Preserve every existing account-menu capability.
- [x] Align the account trigger and popover density to the supplied Codex reference.
- [x] Verify the user-row navigation and core profile actions in Electron.
- [x] Verify responsive overflow and focused TypeScript/lint gates.

## Follow-up polish

- No blocking polish remains. A dark-theme screenshot can be added later if this page becomes part of a release visual-regression suite.

final result: passed

---

# VelarOS 软件授权页设计 QA — 2026-07-14

## Comparison target

- Source visual truth: `/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/codex-clipboard-d7f18c70-bb07-41e4-aa99-de89b90e6d38.png`
- Earlier source state: `/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/codex-clipboard-70597255-230f-4625-a027-1d77200eecac.png`
- Implementation evidence: `/Users/mac/WebstormProjects/VelarOS-Desktop/scratchpad/account-usage-topup-logical.png`
- State: live Electron renderer, signed-in account, software authorization page

## Findings

- No actionable P0, P1, or P2 findings remain.
- The redundant right-side remaining-percentage ring and purchase button were removed.
- The page now presents live entitlement dates, a period bar, Velar Credits totals, a real 14-day usage trend, and top-up history from Cloud data.
- Authorization status, remaining time, progress, chart line, chart fill, and legend use `--primary`, so they follow the active VelarOS theme instead of a fixed violet.

## States and interactions checked

- The top-up table defaults to two rows and expands downward only when more records exist.
- The expand control uses `aria-expanded`, `aria-controls`, and a downward caret; the expanded state uses the matching upward caret.
- Empty top-up and empty usage-chart states remain explicit and do not fabricate activity.
- Currency, dates, credits, and task totals use the active locale.
- Focused Prettier, ESLint, Web TypeScript, and diff checks pass.

final result: passed

---

# VelarOS 浏览器画中画设计 QA — 2026-07-14

## Comparison target

- Source visual truth: `/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/codex-clipboard-950c55ce-190c-4854-aa88-4a6f390663ca.png`
- Hover source visual truth: `/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/codex-clipboard-9179fe84-233a-46ee-99df-ea43b6cc5d6b.png`
- Implementation screenshot: `/tmp/velaros-pip-hooks/velaros-pip-320x180-borderless.png`
- Earlier full-view comparison evidence: `/tmp/velaros-pip-hooks/velaros-pip-reference-comparison.png`
- Viewport: native Electron picture-in-picture window, `320 × 180` logical pixels on a Retina display
- State: light page surface, non-hover, browser provider run failed before creating the external CDP page

## Findings

- No actionable P0, P1, or P2 frame-treatment findings remain.
- The picture-in-picture root no longer draws a CSS border; the visible outer elevation is the native macOS window shadow.
- The unavailable-preview copy is runtime state rather than part of the visual target. Live-page content fidelity remains dependent on a browser run that successfully creates an external CDP page.

## Required fidelity surfaces

- Fonts and typography: the waiting copy uses the existing compact system-font treatment and remains readable at the smaller size; hover title typography was already checked in the earlier full-view comparison.
- Spacing and layout rhythm: the native window is now `320 × 180`, keeps a 16:9 page area, has no permanent header, and preserves the reference's rounded floating-window silhouette.
- Colors and visual tokens: the idle surface is white; hover uses the previously verified uniform black dim layer with white title and close icon, without a toolbar strip or individual control backgrounds.
- Image quality and asset fidelity: the page stream remains canvas-backed and latest-frame-only; no image placeholder or hand-drawn icon was introduced. The close and agent-cursor glyphs use the existing Phosphor icon library.
- Copy and content: only the website title and close control appear on hover. The centered unavailable-preview copy accurately reflects the missing CDP page in this captured state.

## States and interactions checked

- Hook-created native window bounds after an Electron main-process restart: `{ x: 1168, y: 692, width: 320, height: 180 }`.
- The window is frameless, movable, resizable, always on top, and has no CSS outline around the root.
- Whole-window manual drag and click-to-front behavior were verified previously with two independent preview windows.
- Focused border inspection used the current `320 × 180` capture with surrounding desktop pixels included, so the native shadow and the absence of a one-pixel outline are both visible.

## Comparison history

1. Earlier iterations had a permanent dark header, motion effects, a `480 × 270` default frame, and a one-pixel root border.
2. The permanent header and transitions were removed; controls now float only on hover over a uniform dim mask.
3. The latest pass removed the root border and reduced the default native bounds from `480 × 270` to `320 × 180`.
4. After restarting Electron, hook output and macOS window inspection both reported `320 × 180`; the focused screenshot shows no visible CSS border.

## Open questions

- None for the frame, controls, or window interaction. A successful browser provider run is still required to visually QA live streamed page content in this exact smaller frame.

## Implementation checklist

- [x] Remove the renderer root border without removing the native floating-window shadow.
- [x] Reduce the default picture-in-picture size to `320 × 180`.
- [x] Keep the minimum size at `240 × 135` and preserve page aspect ratio.
- [x] Verify the true post-restart native window bounds.
- [x] Run focused placement, cursor, and screencast tests plus root TypeScript checks.

## Follow-up polish

- No frame-treatment polish remains. Live-page visual verification can resume once the browser run creates a CDP page.

final result: passed
