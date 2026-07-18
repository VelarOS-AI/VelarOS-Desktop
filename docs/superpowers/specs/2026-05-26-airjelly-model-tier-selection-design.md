# AirJelly Model Tier Selection Design

## Summary

VelarOS should reuse the existing provider/model menu to select AirJelly model tiers. The AirJelly provider shows `Auto`, `Lite`, `Pro`, and `Ultra` as model choices. `Ultra` is the shared Settings/chat default, while `Auto` remains available for server-selected routing and the concrete tiers map to the AirJelly Gateway tier API.

## Existing Behavior

- VelarOS currently exposes AirJelly as a provider with one model: `auto`.
- Runtime resolution calls `GET /api/ai/agent-model` and treats the returned provider/model as the effective runtime model.
- The composer already persists a per-session `selectedProvider` and `selectedModel`, and sends the selected model through `AgentModelResolver` and `AirJellyModelAdapter`.
- AirJelly Desktop now exposes:
  - `GET /api/ai/model-tiers`
  - `GET /api/ai/agent-model?tier=lite|pro|ultra`

## Goals

- Show AirJelly `Auto`, `Lite`, `Pro`, and `Ultra` in the existing model picker.
- Keep the current `auto` behavior intact.
- Resolve selected AirJelly tiers through the Gateway before each model run.
- Avoid a new AirJelly-only UI control.
- Preserve existing embedding behavior, where AirJelly Gateway chooses the embedding model.

## Non-Goals

- Do not redesign the composer or model picker.
- Do not store full resolved provider/model configs in renderer session state.
- Do not expose provider-specific AirJelly billing or plan management UI in VelarOS.

## Data Model

VelarOS will treat AirJelly tiers as AirJelly model ids:

- `auto`: optional server-selected routing, calls `/api/ai/agent-model`
- `lite`: calls `/api/ai/agent-model?tier=lite`
- `pro`: calls `/api/ai/agent-model?tier=pro`
- `ultra`: calls `/api/ai/agent-model?tier=ultra`

The provider manifest declares `ultra` as `defaultModel`, so choosing AirJelly in Settings and newly created chat sessions resolve to the same strongest tier unless the user explicitly selects another option.

The Gateway tier list response is represented as:

```ts
export type AirJellyModelTierId = 'lite' | 'pro' | 'ultra'
export type AirJellyModelSelectionId = 'auto' | AirJellyModelTierId

export interface AirJellyModelTierOption {
  tier: AirJellyModelTierId
  label: string
  minPlan: 'free' | 'pro' | 'max'
  available: boolean
}

export interface AirJellyModelTierList {
  tiers: AirJellyModelTierOption[]
  defaultTier: AirJellyModelTierId
  highestAvailableTier: AirJellyModelTierId
}
```

## Runtime Flow

1. The composer model menu lists AirJelly model options.
2. The selected AirJelly option is stored in `ChatSession.selectedModel`.
3. `AgentModelResolver` keeps AirJelly tier ids as valid model selections.
4. `AirJellyModelAdapter` receives the requested AirJelly model id through its language model factory.
5. `AirJellyGatewayClient.getAgentModelConfig(gatewayUrl, tier)` calls:
   - `/api/ai/agent-model` for `auto` or blank tier
   - `/api/ai/agent-model?tier=<tier>` for `lite`, `pro`, or `ultra`
6. The returned Gateway provider/model continues through the existing AirJelly proxy adapter logic.

## Model List Flow

`ModelService.listProviderModels('airjelly')` should attempt to load `/api/ai/model-tiers`.

When it succeeds:

- Add `auto` first.
- Add all returned tiers in the server-provided order.
- Preserve labels from the server.
- Mark unavailable tiers in metadata so the renderer can disable or describe them in a follow-up UI pass.

When it fails:

- Return fallback local options: `auto`, `lite`, `pro`, `ultra`.
- Keep `source: 'preset'`.
- Include no blocking error; chat should remain usable.

The first implementation can keep unavailable tiers selectable if the shared picker has no disabled-state support. The runtime fallback path will protect execution. A separate UI polish can visually lock unavailable tiers.

## Fallbacks

- If a selected tier fails at runtime, retry the Gateway default tier from `/api/ai/model-tiers` when available.
- If that also fails, clear the tier and use legacy `/api/ai/agent-model`.
- Log the failed selected tier and fallback tier for diagnosis.
- Do not mutate the renderer session during fallback; the user’s chosen option remains visible.

## Testing

- Shared catalog tests confirm AirJelly accepts `auto`, `lite`, `pro`, and `ultra`.
- Renderer model option tests confirm the composer model menu contains AirJelly tier options.
- Gateway client tests cover URL construction for `auto` and concrete tiers.
- Adapter or resolver tests confirm a selected AirJelly tier reaches `getAgentModelConfig`.
- Existing AirJelly reasoning tests continue to cover provider/model behavior after Gateway resolution.
