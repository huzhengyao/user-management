/** Collaboration styles use the same theme tokens as the existing user-management UI. */
const css = `
.um-collab-button {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: transparent;
  color: inherit;
  padding: 5px 9px;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}
.um-collab-button:disabled { opacity: .45; cursor: default; }
.um-collab-announcement {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: min(420px, 48vw);
  min-width: 0;
  padding: 7px 12px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warning-primary, #b7791f) 35%, transparent);
  border-left: 3px solid var(--dsw-alias-state-warning-primary, #b7791f);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warning-primary, #b7791f) 11%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font: inherit;
  cursor: pointer;
}
.um-collab-announcement:hover {
  background: color-mix(in srgb, var(--dsw-alias-state-warning-primary, #b7791f) 18%, var(--dsw-alias-bg-layer-1));
}
.um-collab-announcement:focus-visible {
  outline: 2px solid var(--dsw-alias-state-warning-primary, #b7791f);
  outline-offset: 2px;
}
.um-collab-announcement-label {
  flex: none;
  font-size: 12px;
  font-weight: 650;
  color: var(--dsw-alias-state-warning-primary, #b7791f);
}
.um-collab-announcement-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.um-collab-announcement-arrow { flex: none; font-size: 20px; line-height: 1; }
.um-collab-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: rgba(0, 0, 0, .32);
  display: flex;
  justify-content: flex-end;
}
.um-collab-panel {
  width: min(470px, 100vw);
  height: 100%;
  box-sizing: border-box;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  padding: 24px;
  overflow: auto;
  box-shadow: -10px 0 40px rgba(0, 0, 0, .12);
  font-size: 14px;
}
.um-collab-panel h2 { font-size: 19px; margin: 0; }
.um-collab-panel h3 { font-size: 14px; margin: 22px 0 8px; }
.um-collab-panel p { line-height: 1.65; }
.um-collab-panel textarea,
.um-collab-panel select {
  width: 100%;
  box-sizing: border-box;
  background: transparent;
  color: inherit;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  padding: 9px;
  font: inherit;
}
.um-collab-panel textarea { min-height: 90px; resize: vertical; }
.um-collab-panel label { display: block; margin: 8px 0; }
.um-collab-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.um-collab-muted { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.um-collab-error { color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; }
.um-collab-comment { padding: 14px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.um-collab-comment p { white-space: pre-wrap; overflow-wrap: anywhere; }
.um-collab-comment footer { font-size: 12px; color: var(--dsw-alias-label-tertiary); margin-top: 8px; }
[data-um-message-hidden="true"] > * { display: none !important; }
[data-um-message-hidden="true"]::after {
  content: "消息已由管理员删除（仅界面隐藏）";
  display: block;
  padding: 10px 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
[data-um-message-hidden="tail"] { display: none !important; }
`

module.exports = function ensureCollaborationStyles() {
  if (document.getElementById('um-collaboration-css')) return
  const style = document.createElement('style')
  style.id = 'um-collaboration-css'
  style.textContent = css
  document.head.appendChild(style)
}
