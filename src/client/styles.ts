export const CSS_TEXT = `
.wtm-seat-group { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; position: relative; }
.wtm-dd-anchor { position: relative; display: inline-flex; align-items: center; min-width: 0; max-width: 100%; }
.wtm-trigger {
  display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 230px;
  min-height: 28px; padding: 0 8px; border: none; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-primary);
  font-size: 13px; line-height: 20px; font-weight: 500; white-space: nowrap; cursor: pointer;
}
.wtm-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.wtm-trigger[data-open="true"] { background: var(--dsw-alias-interactive-bg-hover); }
.wtm-trigger:disabled { cursor: default; color: var(--dsw-alias-label-quaternary, var(--dsw-alias-label-caption)); }
.wtm-trigger.is-accent { color: var(--dsw-alias-brand-primary); }
.wtm-trigger-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wtm-chevron { flex: none; color: var(--dsw-alias-label-caption); display: inline-flex; }
.wtm-seat-icon { flex: none; color: var(--dsw-alias-label-primary); display: inline-flex; }

.wtm-menu {
  box-sizing: border-box; position: fixed; z-index: 1200;
  padding: 4px; display: flex; flex-direction: column; gap: 1px;
  background: var(--dsw-alias-bg-layer-2); border-radius: var(--dsw-radius-md);
  box-shadow: var(--dsw-elevation-prominent); border: 0.5px solid var(--dsw-alias-border-l1);
  min-width: 160px; max-width: min(360px, calc(100vw - 24px));
}
.wtm-menu-inline { position: absolute; top: calc(100% + 4px); left: 0; z-index: 200; }
.wtm-menu-head { padding: 6px 8px 4px; font-size: 12px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption)); }
.wtm-group-label { padding: 6px 8px 3px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption)); }
.wtm-option {
  display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box;
  min-height: 32px; padding: 5px 8px; border: none; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-primary); text-align: left;
  font-size: 13px; line-height: 20px; cursor: pointer;
}
.wtm-option:hover:not(:disabled), .wtm-option:focus-visible { background: var(--dsw-alias-interactive-bg-hover); outline: none; }
.wtm-option:disabled, .wtm-option[aria-disabled="true"] { opacity: 0.6; cursor: not-allowed; }
.wtm-option:disabled .wtm-option-desc { color: var(--dsw-alias-label-secondary); }
.wtm-option-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wtm-option-name { font-size: 13px; line-height: 19px; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.wtm-option-desc { font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-caption); white-space: normal; }
.wtm-option-check { flex: none; color: var(--dsw-alias-label-primary); display: inline-flex; }
.wtm-tag {
  flex: none; font-size: 11px; line-height: 16px; padding: 0 5px; border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-caption); background: var(--dsw-alias-bg-layer-1);
}
.wtm-menu-scroll { display: flex; flex-direction: column; gap: 1px; overflow-y: auto; max-height: 300px; min-height: 0; }
.wtm-search-wrap { padding: 4px 4px 6px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); margin-bottom: 3px; }
.wtm-search {
  width: 100%; box-sizing: border-box; height: 28px; padding: 0 8px; font-size: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); outline: none;
}
.wtm-search:focus { border-color: var(--dsw-alias-brand-primary); }
.wtm-menu-foot {
  margin-top: 4px; padding: 6px 8px 3px; border-top: 0.5px solid var(--dsw-alias-border-l2);
  font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-caption);
}
.wtm-menu-status { padding: 8px; font-size: 12px; color: var(--dsw-alias-label-caption); }

.wtm-inline-error {
  position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 1150;
  max-width: 320px; padding: 6px 10px; border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; white-space: normal;
}

/* Modal (tokens & structure mirrored from host Modal.module.css) */
.wtm-modal-root { pointer-events: auto; position: fixed; inset: 0; z-index: 1300; display: flex; align-items: center; justify-content: center; padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px; box-sizing: border-box; }
.wtm-modal-mask { position: absolute; inset: var(--dsh-frame-chrome-top, 0px) 0 0; backdrop-filter: var(--dsw-mask-blur, none); }
.wtm-modal-mask::after { content: ''; position: absolute; inset: 0; background: var(--dsw-alias-bg-mask-1); }
.wtm-modal-card {
  position: relative; z-index: 1; box-sizing: border-box; display: flex; flex-direction: column;
  width: min(480px, 100%); max-height: 100%; overflow: hidden;
  padding: 0 0 20px; border-radius: var(--dsw-radius-panel);
  background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent);
}
.wtm-modal-card:focus { outline: none; }
.wtm-modal-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 20px 22px 10px; }
.wtm-modal-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.wtm-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  border: none; border-radius: var(--dsw-radius-sm); background: transparent;
  color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.wtm-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.wtm-modal-body { padding: 4px 22px 0; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; min-height: 0; }
.wtm-desc { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.wtm-base-line { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-caption); flex-wrap: wrap; }
.wtm-base-pill {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px;
}
.wtm-preview {
  margin: 0; padding: 8px 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px;
  max-height: 64px; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere;
}
.wtm-error-box {
  padding: 8px 10px; border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-error-primary);
  font-size: 12px; line-height: 18px; border-left: 3px solid var(--dsw-alias-state-error-primary);
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.wtm-cand-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.wtm-cand-title { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.wtm-mini-btn {
  height: 26px; padding: 0 9px; border: none; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-brand-primary); font-size: 12px; cursor: pointer;
}
.wtm-mini-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.wtm-mini-btn:disabled { opacity: 0.5; cursor: default; }
.wtm-cand-list {
  display: flex; flex-direction: column; gap: 3px; max-height: 186px; overflow-y: auto;
  padding: 3px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1);
}
.wtm-cand-item {
  display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box; text-align: left;
  padding: 6px 8px; border: none; border-radius: var(--dsw-radius-sm); background: transparent;
  color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 18px; cursor: pointer;
}
.wtm-cand-item:hover, .wtm-cand-item:focus-visible { background: var(--dsw-alias-interactive-bg-hover); outline: none; }
.wtm-cand-item[data-selected="true"] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-brand-primary); }
.wtm-cand-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
.wtm-input-wrap { display: flex; flex-direction: column; gap: 5px; }
.wtm-input-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.wtm-input {
  width: 100%; box-sizing: border-box; height: 34px; padding: 0 10px; font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); outline: none;
}
.wtm-input:focus { border-color: var(--dsw-alias-brand-primary); }
.wtm-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.wtm-field-err { font-size: 12px; line-height: 17px; color: var(--dsw-alias-state-error-primary); }
.wtm-hint { font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-caption); }
.wtm-modal-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 14px 22px 0; flex-wrap: wrap; }
.wtm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 32px; padding: 0 14px; border: none; border-radius: var(--dsw-radius-sm);
  font-size: 13px; line-height: 20px; cursor: pointer; box-sizing: border-box;
}
.wtm-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.wtm-btn-outline { background: transparent; color: var(--dsw-alias-label-primary); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)); }
.wtm-btn-outline:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.wtm-btn-primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.wtm-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.wtm-btn-danger { background: var(--dsw-alias-state-error-primary); color: #fff; }
.wtm-btn-danger:hover:not(:disabled) { opacity: 0.88; }

.wtm-info-list { display: flex; flex-direction: column; gap: 6px; }
.wtm-info-row { display: flex; align-items: baseline; gap: 10px; font-size: 12.5px; line-height: 19px; }
.wtm-info-label { flex: none; width: 60px; color: var(--dsw-alias-label-caption); font-size: 12px; }
.wtm-info-value { flex: 1; min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.wtm-merge-card {
  display: flex; flex-direction: column; gap: 3px; padding: 9px 12px; border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1); border-left: 3px solid var(--dsw-alias-label-caption);
}
.wtm-merge-status-line { font-size: 13px; line-height: 20px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.wtm-merge-sub { font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.wtm-merge-card[data-merge-state="unmerged"] { border-left-color: var(--dsw-alias-state-error-primary); }
.wtm-merge-card[data-merge-state="unmerged"] .wtm-merge-status-line { color: var(--dsw-alias-state-error-primary); }
.wtm-merge-card[data-merge-state="merged"] { border-left-color: var(--dsw-alias-brand-primary); }

.wtm-progress-track { width: 100%; height: 4px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-bg-layer-1); position: relative; }
.wtm-progress-bar { position: absolute; top: 0; left: 0; height: 100%; width: 35%; border-radius: 999px; background: var(--dsw-alias-brand-primary); animation: wtm-slide 1.2s ease-in-out infinite; }
@keyframes wtm-slide { 0% { left: -35%; } 100% { left: 100%; } }
.wtm-creating-box { display: flex; flex-direction: column; gap: 10px; padding: 10px 0 2px; }

/* Sidebar row icon & hover info */
.wtm-row-icon {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  color: var(--dsw-alias-brand-primary); line-height: 1; vertical-align: middle;
}
.wtm-row-icon-local { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption)); }
.wtm-hover-line { display: flex; flex-direction: column; gap: 2px; padding: 2px 0; font-size: 12px; color: var(--dsw-alias-label-primary); min-width: 0; }
.wtm-hover-main { display: flex; align-items: center; gap: 5px; color: var(--dsw-alias-brand-primary); }
.wtm-hover-path { font-size: 11px; color: var(--dsw-alias-label-caption); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; }
`
