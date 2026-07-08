export function MemoryGraphStyles() {
  return (
    <style>{`
:root{--mg-hub:#ededea;--mg-hub-text:#333331}
[data-theme="dark"]{--mg-hub:#d7d7d2;--mg-hub-text:#242423}
.mg-svg{cursor:grab;touch-action:none}
.mg-svg:active{cursor:grabbing}
.mg-svg.mg-dense .mg-hl{display:none}
.mg-svg.mg-dense .mg-hull,
.mg-svg.mg-dense .mg-link,
.mg-svg.mg-dense .mg-node-body,
.mg-svg.mg-dense .mg-node-selection-glow,
.mg-svg.mg-dense .mg-node-selection-halo,
.mg-svg.mg-dense .mg-node-selection-ring,
.mg-svg.mg-dense .mg-node-label{transition:none!important}
.mg-svg.mg-dense .mg-node-body,
.mg-svg.mg-dense .mg-node-selection-glow,
.mg-svg.mg-dense .mg-node-selection-ring{animation:none!important}
.mg-svg.mg-dense:not(.mg-focus) .mg-node.hub:not(.self) .mg-node-label{opacity:0!important}

.mg-panel{
  background:var(--mg-panel,rgba(255,255,255,.62));
  border:1px solid var(--border-primary,rgba(0,0,0,.08));
  border-radius:14px;
  box-shadow:0 8px 30px rgba(0,0,0,.08);
  -webkit-backdrop-filter:blur(16px) saturate(1.3);
  backdrop-filter:blur(16px) saturate(1.3);
}
[data-theme="dark"] .mg-panel{
  --mg-panel:rgba(32,32,31,.6);
  box-shadow:0 8px 34px rgba(0,0,0,.5);
}
.mg-chat-stack{
  display:flex;
  flex-direction:column;
  gap:.625rem;
  transition:margin .22s ease;
}
.mg-chat-stack-idle{
  margin-left:1.5rem;
}
.mg-chat-stack-expanded{
  margin-left:0;
}
.mg-chat-messages{
  overscroll-behavior:contain;
  border-radius:18px;
  background:var(--mg-chat-expanded,rgba(255,255,255,.78));
  box-shadow:0 12px 42px rgba(0,0,0,.12);
}
[data-theme="dark"] .mg-chat-messages{
  --mg-chat-expanded:rgba(32,32,31,.78);
  box-shadow:0 12px 46px rgba(0,0,0,.52);
}
.mg-chat-composer-row{
  display:flex;
  align-items:center;
  gap:.625rem;
}
.mg-chat-input-surface{
  min-width:0;
  flex:1;
  border-radius:20px;
  padding:.875rem 1.25rem;
  background:color-mix(in srgb,var(--semantic-surface-l1) 72%,transparent);
  border:1px solid color-mix(in srgb,var(--semantic-border-primary) 55%,transparent);
  box-shadow:0 10px 28px rgba(0,0,0,.1);
  -webkit-backdrop-filter:blur(28px) saturate(1.6);
  backdrop-filter:blur(28px) saturate(1.6);
}
[data-theme="dark"] .mg-chat-input-surface{
  box-shadow:0 10px 32px rgba(0,0,0,.46);
	}
	.mg-chat-send-button{
	  --memory-graph-send-accent:var(--memory-page-ui-accent,var(--primary,#111111));
	  background:radial-gradient(circle at 50% 118%,color-mix(in srgb,var(--memory-graph-send-accent) 18%,transparent),transparent 58%),color-mix(in srgb,var(--semantic-surface-l1) 88%,transparent);
	  border:1px solid color-mix(in srgb,var(--memory-graph-send-accent) 34%,transparent);
	  color:var(--memory-graph-send-accent);
	  box-shadow:0 8px 22px color-mix(in srgb,var(--memory-graph-send-accent) 16%,transparent);
	  -webkit-backdrop-filter:blur(20px) saturate(1.4);
	  backdrop-filter:blur(20px) saturate(1.4);
	}
.mg-control-panel{
  background:var(--mg-control-panel,rgba(255,255,255,.42));
  border:1px solid var(--border-primary,rgba(0,0,0,.055));
  border-radius:10px;
  box-shadow:0 5px 18px rgba(0,0,0,.045);
  -webkit-backdrop-filter:blur(10px) saturate(1.15);
  backdrop-filter:blur(10px) saturate(1.15);
}
[data-theme="dark"] .mg-control-panel{
  --mg-control-panel:rgba(32,32,31,.44);
  border-color:rgba(255,255,255,.07);
  box-shadow:0 6px 22px rgba(0,0,0,.34);
}
.mg-search-control{
  background:var(--mg-search-control,rgba(255,255,255,.66));
  border-color:rgba(0,0,0,.09);
  box-shadow:0 10px 28px rgba(0,0,0,.08);
}
[data-theme="dark"] .mg-search-control{
  --mg-search-control:rgba(32,32,31,.66);
  border-color:rgba(255,255,255,.1);
  box-shadow:0 10px 30px rgba(0,0,0,.46);
}
.mg-search-field{
  background:var(--mg-search-field,rgba(255,255,255,.58));
  border-color:rgba(0,0,0,.1);
  transition:border-color .2s,box-shadow .2s,background .2s;
}
.mg-search-field:focus-within{
  background:var(--mg-search-field-active,rgba(255,255,255,.82));
  border-color:var(--memory-page-accent-border,color-mix(in srgb,var(--memory-page-rose,#be3455) 45%,transparent));
  box-shadow:0 0 0 3px var(--memory-page-accent-ring,color-mix(in srgb,var(--memory-page-rose,#be3455) 22%,transparent));
}
[data-theme="dark"] .mg-search-field{
  --mg-search-field:rgba(255,255,255,.055);
  --mg-search-field-active:rgba(255,255,255,.085);
  border-color:rgba(255,255,255,.11);
}
.mg-cue-dot{width:7px;height:7px;border-radius:50%;background:var(--content-tertiary,#b3b3af);transition:.3s}
.mg-cue-dot.live{background:var(--memory-page-accent,var(--primary,#111111));box-shadow:0 0 0 4px var(--memory-page-accent-ring,color-mix(in srgb,var(--primary,#111111) 22%,transparent))}
.mg-chip{background:rgba(255,255,255,.3);border:1px solid rgba(0,0,0,.055);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);cursor:pointer}
[data-theme="dark"] .mg-chip{background:rgba(32,32,31,.38);border-color:rgba(255,255,255,.065)}
.mg-range{-webkit-appearance:none;appearance:none;height:3px;border-radius:3px;background:var(--border-primary,rgba(0,0,0,.12));outline:none}
.mg-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:var(--memory-page-ui-accent,var(--primary,#111111));cursor:pointer}

.mg-detail{transition:opacity .3s,transform .3s}

.mg-hull{fill-opacity:.06;stroke-opacity:.26;stroke-width:1.1;stroke-linejoin:round;pointer-events:none;transition:fill-opacity .35s,stroke-opacity .35s}
.mg-svg.mg-focus .mg-hulls{opacity:.22;transition:opacity .3s}
.mg-hl{font-weight:700;letter-spacing:.5px;text-anchor:middle;pointer-events:none;paint-order:stroke;stroke:var(--semantic-surface-l1,#f2f2f2);stroke-linejoin:round;opacity:.72}
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-hl{transition:opacity .3s}
.mg-svg.mg-dragging .mg-hl,
.mg-svg.mg-simulating .mg-hl,
.mg-svg.mg-zooming .mg-hl{transition:none}
.mg-svg.mg-focus .mg-hl{opacity:.2}

.mg-link{fill:none;stroke-opacity:.28}
.mg-link.is-selected-link{stroke-opacity:.58}
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-link{transition:stroke .25s,stroke-opacity .25s,stroke-width .25s}
.mg-svg.mg-focus .mg-link{stroke-opacity:.05}
.mg-svg.mg-focus .mg-link.is-far{stroke-opacity:.22}
.mg-svg.mg-focus .mg-link.is-active{stroke-opacity:.55}
.mg-svg.mg-focus .mg-link.is-selected-link{stroke-opacity:.72}

.mg-node{cursor:pointer}
.mg-node-bg{fill:var(--semantic-surface-l1,#f2f2f2);stroke:none;pointer-events:none}
.mg-node-body{stroke-width:1.4}
.mg-node-selection-glow{opacity:0;pointer-events:none;transform-box:fill-box;transform-origin:center}
.mg-node-selection-halo{opacity:0;pointer-events:none;stroke-opacity:.42}
.mg-node-selection-ring{opacity:0;stroke-width:1.25;pointer-events:none;transform-box:fill-box;transform-origin:center;stroke-opacity:.55}
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node-body{transition:opacity .35s,stroke .25s,fill .25s}
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node-selection-glow,
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node-selection-halo,
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node-selection-ring{transition:opacity .3s,transform .3s,stroke-width .3s,stroke .25s}
.mg-svg.mg-dragging .mg-node-body,
.mg-svg.mg-simulating .mg-node-body,
.mg-svg.mg-zooming .mg-node-body{transition:none}
.mg-svg.mg-dragging .mg-node-selection-glow,
.mg-svg.mg-simulating .mg-node-selection-glow,
.mg-svg.mg-zooming .mg-node-selection-glow,
.mg-svg.mg-dragging .mg-node-selection-halo,
.mg-svg.mg-simulating .mg-node-selection-halo,
.mg-svg.mg-zooming .mg-node-selection-halo,
.mg-svg.mg-dragging .mg-node-selection-ring,
.mg-svg.mg-simulating .mg-node-selection-ring,
.mg-svg.mg-zooming .mg-node-selection-ring{transition:none}
.mg-svg.mg-dragging .mg-node-selection-glow,
.mg-svg.mg-simulating .mg-node-selection-glow,
.mg-svg.mg-zooming .mg-node-selection-glow,
.mg-svg.mg-dragging .mg-node-selection-halo,
.mg-svg.mg-simulating .mg-node-selection-halo,
.mg-svg.mg-zooming .mg-node-selection-halo,
.mg-svg.mg-dragging .mg-node-selection-ring,
.mg-svg.mg-simulating .mg-node-selection-ring,
.mg-svg.mg-zooming .mg-node-selection-ring{transition:none;animation:none!important}
.mg-node.self .mg-node-body{stroke-width:2}
.mg-node.self .mg-node-selection-halo{opacity:.65}
.mg-node.self .mg-node-selection-glow{opacity:.1;animation:mg-selected-glow 3.5s ease-in-out infinite}
.mg-node.self .mg-node-selection-ring{opacity:.75;animation:mg-selected-ring 3.5s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){
  .mg-node.self .mg-node-selection-glow,
  .mg-node.self .mg-node-selection-ring{animation:none}
  .mg-node.self .mg-node-selection-glow{opacity:.08}
}
@media (prefers-reduced-motion:no-preference){
  .mg-svg:not(.mg-focus):not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node:not(.self) .mg-node-body{animation:mg-breathe 5s ease-in-out infinite}
}
@keyframes mg-breathe{0%,100%{opacity:.9}50%{opacity:1}}
@keyframes mg-selected-glow{
  0%,100%{transform:scale(.97);opacity:.07}
  50%{transform:scale(1.03);opacity:.13}
}
@keyframes mg-selected-ring{
  0%,100%{transform:scale(1);stroke-opacity:.38}
  50%{transform:scale(1.04);stroke-opacity:.58}
}
.mg-node-label{fill:var(--semantic-content-secondary,#555);pointer-events:none;opacity:0;paint-order:stroke;stroke:var(--semantic-surface-l1,#f2f2f2);stroke-width:3px;stroke-linejoin:round}
.mg-svg:not(.mg-dragging):not(.mg-simulating):not(.mg-zooming) .mg-node-label{transition:opacity .25s,fill .25s}
.mg-svg.mg-dragging .mg-node-label,
.mg-svg.mg-simulating .mg-node-label,
.mg-svg.mg-zooming .mg-node-label{transition:none!important}
.mg-node.mg-node-labeled .mg-node-label{opacity:0.9}
.mg-node.self .mg-node-label{opacity:1!important;font-weight:500;fill:var(--foreground,#242423);stroke:none}
.mg-node:hover .mg-node-label{opacity:1}
.mg-svg.mg-focus .mg-node{opacity:.08}
.mg-svg.mg-focus .mg-node-label{opacity:0!important}
.mg-svg.mg-focus .mg-node.is-far{opacity:.38}
.mg-svg.mg-focus .mg-node.is-active{opacity:.88}
.mg-svg.mg-focus .mg-node.self{opacity:1}
.mg-svg.mg-focus .mg-node.self .mg-node-label{opacity:1!important;font-weight:500;fill:var(--foreground,#242423);stroke:none}
.mg-svg.mg-focus .mg-node.is-active:not(.self) .mg-node-label{opacity:.88!important;font-weight:500;fill:var(--semantic-content-secondary,#555);stroke:var(--semantic-surface-l1,#f2f2f2);stroke-width:3px}
`}</style>
  )
}
