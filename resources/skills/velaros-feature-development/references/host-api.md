# Host API 1.x · 宿主合同

`feature.json` v2 lives at the package root. Give it `schemaVersion: 2`, an npm-compatible `id`, a semantic `version`, `hostApi` such as `^1.0.0`, and the user-facing `name` and `description`. Optional `instructions` points at the agent's instructions file.

| Contribution | Manifest fields | Host behavior |
| --- | --- | --- |
| Sidebar or settings page | `contributes.pages[]` with `id`, `label`, `slot` (`sidebar` or `settings`), and `view` pointing to a packaged `.html` file | Loads the page and its relative assets in a sandbox when opened |
| Chat or selection action | `contributes.actions[]` with `id`, `label`, `slot`, and `call` | `text-selection` exposes `selection.text`. `chat` exposes `chat.input`. Bind named inputs with `{"from":"selection.text"}` or `{"from":"chat.input"}`. Use `result: "inline"` for a displayable scalar |
| Executable module | `runtime.modules[]` with `module`, `entry` and `contract` | The `.mjs` implementation and `.d.ts` declaration must export the named operation. A UI or MCP operation must declare `@OperationEffect none` and run in the isolated worker |
| MCP tool | `contributes.api[]` with `id`, `label` and `call: {module, operation}` | For approved publisher packages, exposes the specified pure export through `velaros_invoke_feature` |
| Feature dependency | `featureDependencies[]` with `id`, `version` and optionally `optional` | Required dependencies must be enabled and match the specified range. Use `when: "dependency.<id>.enabled"` for an optional integration |

For official packages, set `defaultLocale` to the original language (for example `zh-CN`) and put the other name and description in `translations` (for example `en-US`). For a monolingual community package the original fields suffice. The host namespaces page and action IDs by Feature. For controlled publication choose a stable `@publisher/name` in your publisher namespace and retain it across updates.

**Local development.** In VelarOS, import the complete folder in the Feature center. After editing its source, import it again. The host checks module contracts, package-relative files and the host version. A packaged path is case-sensitive across targets. Use the same spelling as the file on disk, ordinary files, and archive-relative paths without `..`, backslashes or drive letters. For a portable archive put `feature.json` and its referenced files at the archive root. An unpacked folder works offline.

**Application grants.** Enable MCP Server in VelarOS, issue a client credential, and grant `capabilities:read`, `feature-operations:invoke` and the individual installed operation. Connect using Streamable HTTP and `Authorization: Bearer <token>` at the displayed `/mcp` endpoint. Call `velaros_capabilities` to find the authorized `options[].id`, then call `velaros_invoke_feature` with `{"id":"<resource ID>","input":null}`. Replace `null` with the declared input when needed. Reinstalling or upgrading changes the generation and requires a new grant.

**Agent discovery.** An agent running inside VelarOS can call `search({query})` from `velaros:feature-center` when the current task needs another Feature. It can call `request({id, reason})` to ask the user to install or enable a matching entry. A `declined` result ends that request. The actual operation retains its own project and permission checks.

中文速查：在 `feature.json` 里声明宿主挂载位置、输入、操作和展示结果。说明文件、模块和资源都放在同一目录树。本机 MCP 客户端持用户签发的凭据，调用 `velaros_capabilities` 获取操作 ID，再通过 `velaros_invoke_feature` 调用获准的操作。
