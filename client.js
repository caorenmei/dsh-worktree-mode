/**
 * Browser half of `@caorenmei/dsh-worktree-mode`.
 * Plain __ModuleLoader__ factory — no JSX transform, no Harness Client package imports.
 */
window.__ModuleLoader__.load({
  id: '@caorenmei/dsh-worktree-mode',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    let createPortal = null;
    try {
      const rd = require('react-dom');
      createPortal = (rd && rd.createPortal) || (rd && rd.default && rd.default.createPortal) || null;
    } catch (_err) {
      createPortal = null;
    }

    const RPC_CHANNEL = '/worktree-mode';
    const STATE_KEY_PREFIX = 'dsh-worktree-mode.state.';
    const DRAFT_BACKUP_PREFIX = 'dsh-worktree-mode.draftBackup.';

    // ── Locale dictionaries ───────────────────────────────────────────────

    const zh = {
      seatHint: '选择新任务使用的 Agent 预设',
      switchRefused: '切换模式失败：{reason}',
      envMenuHint: '选择工作位置',
      localLabel: '本地',
      worktreeLabel: '工作树',
      localDesc: '在当前工作区直接工作，不新建分支或目录',
      worktreeDesc: '发送首条消息时确认分支名并创建独立工作树',
      nonGitDesc: '当前工作区不是 Git 仓库，无法使用工作树',
      checkingGitDesc: '正在检查当前工作区是否为 Git 仓库…',
      baseMenuHint: '基准分支（新分支从这里拉出）',
      baseTriggerPrefix: '基准：',
      currentTag: '当前',
      remoteDefaultGroup: '远程默认分支',
      baseDefaultTag: '当前 HEAD',
      baseDefaultGroup: '默认',
      localGroup: '本地分支',
      remoteDefaultTag: '默认',
      branchSearchPlaceholder: '搜索分支…',
      branchEmpty: '没有匹配的分支',
      baseInLocalTip: '预选工作树基准分支（仅当选「工作树」时使用，不会改变当前目录分支）',
      baseTip: '选择新工作树的基准分支（默认当前 HEAD）',
      baseFooterNote: '新分支名将在发送首条消息时弹窗确认',
      noBaseBranches: '暂无分支数据',
      modalTitle: '确认工作树分支名',
      modalDesc: '将基于基准分支创建工作树，并把你的首条消息在新工作树中执行。',
      modalBaseLabel: '基准分支：',
      modalInputLabel: '分支名',
      modalInputPlaceholder: '输入新分支名（例如 fix-login-retry）',
      modalCandidatesTitle: '建议分支名',
      regenerate: '换一批',
      regenerating: '生成中…',
      namingLoading: '正在根据首条消息生成建议分支名…（也可以直接输入你自己的分支名）',
      candidatesHint: '点击候选填入下方输入框，或直接在输入框中修改。',
      confirmBtn: '确认创建',
      cancelBtn: '取消',
      cancelCreatingBtn: '取消创建',
      creatingTitle: '正在原子创建工作树…',
      creatingHint: '依次完成：创建分支 → 创建 worktree → 切换会话工作目录；成功前不会开始执行消息。',
      stagePrepare: '正在准备基准与目录…',
      stageFetch: '正在获取远程基准分支…',
      stageCheckout: '正在创建工作树并切换会话工作目录…',
      enterHint: '确认后才会创建并开始；取消会把首条消息退回输入框草稿（如需改在原目录执行，请先切回「本地」）。',
      closeAria: '取消并关闭',
      iconAria: '工作树会话',
      iconTipPrefix: '工作树分支',
      hoverWorktreePrefix: '工作树：',
      switchToLocalBtn: '切回本地',
      switchingText: '切换中…',
      stagedBarTip: '当前已暂存为工作树执行；若首消息被取消，可点右侧按钮切回本地目录执行。',
    };

    const en = {
      seatHint: 'Choose the agent preset for your new task',
      switchRefused: 'Could not switch mode: {reason}',
      envMenuHint: 'Choose working location',
      localLabel: 'Local',
      worktreeLabel: 'Worktree',
      localDesc: 'Work directly in the current checkout; no new branch or folder',
      worktreeDesc: 'Confirm branch name on first send and create an isolated worktree',
      nonGitDesc: 'This workspace is not a Git repository, so worktrees are unavailable',
      checkingGitDesc: 'Checking whether the workspace is a Git repository…',
      baseMenuHint: 'Base branch (new branch starts from here)',
      baseTriggerPrefix: 'Base: ',
      currentTag: 'current',
      remoteDefaultGroup: 'Remote default branches',
      baseDefaultTag: 'Current HEAD',
      baseDefaultGroup: 'HEAD',
      localGroup: 'Local branches',
      remoteDefaultTag: 'default',
      branchSearchPlaceholder: 'Search branches…',
      branchEmpty: 'No matching branches',
      baseInLocalTip: 'Pre-select the worktree base branch (used only in Worktree mode; never switches the local checkout)',
      baseTip: 'Choose the base branch for the new worktree (defaults to current HEAD)',
      baseFooterNote: 'New branch name is confirmed in a dialog on the first message',
      noBaseBranches: 'No branches found',
      modalTitle: 'Confirm worktree branch name',
      modalDesc: 'A worktree will be created from the base branch and your first message will run inside it.',
      modalBaseLabel: 'Base branch:',
      modalInputLabel: 'Branch name',
      modalInputPlaceholder: 'Enter a new branch name (e.g. fix-login-retry)',
      modalCandidatesTitle: 'Suggested branch names',
      regenerate: 'Regenerate',
      regenerating: 'Working…',
      namingLoading: 'Generating branch name suggestions from your first message… (you can also type your own name now)',
      candidatesHint: 'Click a suggestion to fill the input below, or edit it directly.',
      confirmBtn: 'Create worktree',
      cancelBtn: 'Cancel',
      cancelCreatingBtn: 'Cancel creation',
      creatingTitle: 'Creating worktree atomically…',
      creatingHint: 'Steps: create branch → create worktree → switch session working directory. The message starts only after all succeed.',
      stagePrepare: 'Preparing base revision and directory…',
      stageFetch: 'Fetching remote base branch…',
      stageCheckout: 'Checking out worktree and switching session working directory…',
      enterHint: 'Creation runs only after confirmation; Cancel returns your first message to the draft (switch Local / Worktree back to Local to run locally).',
      closeAria: 'Cancel and close',
      iconAria: 'Worktree session',
      iconTipPrefix: 'Worktree branch',
      hoverWorktreePrefix: 'Worktree: ',
      switchToLocalBtn: 'Switch to local',
      switchingText: 'Switching…',
      stagedBarTip: 'Staged for worktree execution. After cancelling the first message, use this button to switch back to local.',
    };

    // ── Client-side Git branch validation (mirrors lib/core.mjs rules) ────

    const PROBLEM_TEXT_ZH = {
      empty: '分支名不能为空',
      'too-long': '分支名不能超过 100 个字符',
      space: '分支名不能包含空格或空白字符',
      character: '分支名包含 Git 不允许的字符（~ ^ : ? * [ \\ 等）',
      'leading-dash': '分支名不能以 - 开头',
      'leading-slash': '分支名不能以 / 开头',
      'trailing-slash': '分支名不能以 / 结尾',
      'double-slash': '分支名不能包含连续的 //',
      'double-dot': '分支名不能包含连续的 ..',
      'trailing-dot': '分支名不能以 . 结尾',
      at: '分支名不能单独为 @',
      'at-brace': '分支名不能包含 @{',
      'dot-segment': '分支名每一段都不能以 . 开头',
      'lock-segment': '分支名每一段都不能以 .lock 结尾',
    };

    const FORBIDDEN_RE = /[\u0000-\u001f\u007f~^:?*[\\]/u;

    function branchProblem(name) {
      if (typeof name !== 'string' || name.length === 0) return 'empty';
      if (name.length > 100) return 'too-long';
      if (/\s/u.test(name)) return 'space';
      if (FORBIDDEN_RE.test(name)) return 'character';
      if (name.startsWith('-')) return 'leading-dash';
      if (name.startsWith('/')) return 'leading-slash';
      if (name.endsWith('/')) return 'trailing-slash';
      if (name.includes('//')) return 'double-slash';
      if (name.includes('..')) return 'double-dot';
      if (name.endsWith('.')) return 'trailing-dot';
      if (name === '@') return 'at';
      if (name.includes('@{')) return 'at-brace';
      const segs = name.split('/');
      if (segs.some(s => s.length === 0)) return 'double-slash';
      if (segs.some(s => s.startsWith('.'))) return 'dot-segment';
      if (segs.some(s => s.endsWith('.lock'))) return 'lock-segment';
      return null;
    }

    function validateClient(name) {
      const code = branchProblem(name);
      return code ? { ok: false, code, message: PROBLEM_TEXT_ZH[code] || '分支名不合法' } : { ok: true };
    }

    function normSlashes(p) {
      if (typeof p !== 'string') return '';
      const s = p.replace(/\\/g, '/');
      return s === '/' ? s : s.replace(/\/+$/, '');
    }

    function isWithin(parent, child) {
      const p = normSlashes(parent).toLowerCase();
      const c = normSlashes(child).toLowerCase();
      if (!p || !c) return false;
      return c === p || c.startsWith(p + '/');
    }

    /** Pure sidebar projection reader -> stable string key `branch\npath` or null. */
    function badgeKeyOf(pv) {
      const raw = Array.isArray(pv && pv.worktree) ? pv.worktree : [];
      const entries = raw
        .map(item => (item && item.worktree && typeof item.worktree === 'object' ? item.worktree : item))
        .filter(w => w && typeof w.path === 'string' && w.path.length > 0);
      if (!entries.length) return null;
      const cwd = pv && typeof pv.workingDirectory === 'string' && pv.workingDirectory ? pv.workingDirectory : null;
      let chosen = null;
      if (cwd !== null) {
        for (const w of entries) {
          if (!isWithin(w.path, cwd)) continue;
          if (!chosen || normSlashes(w.path).length >= normSlashes(chosen.path).length) chosen = w;
        }
        if (!chosen) return null;
      } else {
        chosen = entries[entries.length - 1];
      }
      const branch = typeof chosen.branch === 'string' && chosen.branch ? chosen.branch : '(detached)';
      return branch + '\n' + chosen.path;
    }

    // ── Icons (self-contained inline SVG) ─────────────────────────────────

    function svgIcon(paths, size) {
      return h('svg', {
        width: size || 14,
        height: size || 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      }, paths.map((d, i) => h('path', { key: i, d })));
    }

    const IconBranch = () => svgIcon([
      'M4.5 2.8v10.4',
      'M4.5 6.4c0-1.6 1.3-2.8 2.8-2.8h3.2',
      'M4.5 9.6c0 1.5 1.3 2.6 2.8 2.6h1.6',
    ], 14);
    // Add circles for branch icon nodes via custom SVG for crispness:
    function WorktreeSvg(size) {
      const s = size || 14;
      return h('svg', {
        width: s, height: s, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
      h('path', { d: 'M4.5 3.8v8.4M4.5 6.8c0-1.3 1-2.3 2.3-2.3h3.7', strokeWidth: 1.35, strokeLinecap: 'round' }),
      h('circle', { cx: 4.5, cy: 3, r: 1.5, strokeWidth: 1.3 }),
      h('circle', { cx: 4.5, cy: 13, r: 1.5, strokeWidth: 1.3 }),
      h('circle', { cx: 11.8, cy: 4.5, r: 1.5, strokeWidth: 1.3 }),
      h('circle', { cx: 10, cy: 11.5, r: 1.4, strokeWidth: 1.2, opacity: 0.75 }),
      h('path', { d: 'M4.5 10c0 1.2 1 2 2.2 2H8', strokeWidth: 1.2, strokeLinecap: 'round', opacity: 0.75 }));
    }
    void IconBranch;

    const IconLocal = () => svgIcon(['M2.2 4.2h4l1.3 1.6h6.3v6.4H2.2z'], 14);
    const IconChevron = (open) => svgIcon([open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'], 12);
    const IconCheck = () => svgIcon(['M3.2 8.3l3 3 6.6-6.6'], 14);
    const IconClose = () => svgIcon(['M4 4l8 8M12 4l-8 8'], 14);

    // ── Styles (theme tokens only, classes prefixed wtm-) ─────────────────

    const CSS_TEXT = `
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

.wtm-progress-track { width: 100%; height: 4px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-bg-layer-1); position: relative; }
.wtm-progress-bar { position: absolute; top: 0; left: 0; height: 100%; width: 35%; border-radius: 999px; background: var(--dsw-alias-brand-primary); animation: wtm-slide 1.2s ease-in-out infinite; }
@keyframes wtm-slide { 0% { left: -35%; } 100% { left: 100%; } }
.wtm-creating-box { display: flex; flex-direction: column; gap: 10px; padding: 10px 0 2px; }

/* Sidebar row icon & hover info */
.wtm-row-icon {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  color: var(--dsw-alias-brand-primary); line-height: 1; vertical-align: middle;
}
.wtm-hover-line { display: flex; flex-direction: column; gap: 2px; padding: 2px 0; font-size: 12px; color: var(--dsw-alias-label-primary); min-width: 0; }
.wtm-hover-main { display: flex; align-items: center; gap: 5px; color: var(--dsw-alias-brand-primary); }
.wtm-hover-path { font-size: 11px; color: var(--dsw-alias-label-caption); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; }
`;

    // ── Generic hooks & small components ──────────────────────────────────

    function useStoreValue(store) {
      const [snap, setSnap] = useState(store.getSnapshot());
      React.useEffect(() => {
        const update = () => setSnap(store.getSnapshot());
        update();
        return store.subscribe(update);
      }, [store]);
      return snap;
    }

    function Dropdown({ label, icon, title, open, onToggle, onClose, accent, disabled, children, menuWidth = 220, ariaLabel }) {
      const anchorRef = React.useRef(null);
      const triggerBtnRef = React.useRef(null);
      const menuRef = React.useRef(null);
      const [pos, setPos] = useState(null);

      React.useEffect(() => {
        if (!open) {
          setPos(null);
          return undefined;
        }
        const onPointerDown = (e) => {
          const target = e.target;
          if (anchorRef.current && anchorRef.current.contains(target)) return;
          if (menuRef.current && menuRef.current.contains(target)) return;
          onClose();
        };
        const onKeyDown = (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            queueMicrotask(() => { try { triggerBtnRef.current && triggerBtnRef.current.focus({ preventScroll: true }); } catch (_x) {} });
          }
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
        };
      }, [open, onClose]);

      React.useLayoutEffect(() => {
        if (!open) return;
        const place = () => {
          const anchor = anchorRef.current;
          if (!anchor) return;
          const rect = anchor.getBoundingClientRect();
          const menuEl = menuRef.current;
          const mw = menuEl ? menuEl.offsetWidth : menuWidth;
          const mh = menuEl ? menuEl.offsetHeight : 220;
          let left = rect.left;
          left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
          const spaceBelow = window.innerHeight - rect.bottom - 8;
          let top = rect.bottom + 4;
          let maxHeight = Math.max(140, Math.min(380, spaceBelow));
          if (mh + 8 > spaceBelow && rect.top - 8 > spaceBelow) {
            maxHeight = Math.max(140, Math.min(380, rect.top - 8));
            top = Math.max(8, rect.top - Math.min(mh, maxHeight) - 4);
          } else {
            maxHeight = Math.max(140, Math.min(maxHeight, 380));
          }
          setPos(prev => (prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight
            ? prev
            : { top, left, maxHeight }));
        };
        place();
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => {
          window.removeEventListener('resize', place);
          window.removeEventListener('scroll', place, true);
        };
      }, [open, menuWidth]);

      const menuStyle = pos
        ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, minWidth: menuWidth, visibility: 'visible' }
        : { top: 0, left: 0, minWidth: menuWidth, visibility: 'hidden' };

      const onMenuKeyDown = (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        if (e.target && e.target.tagName === 'INPUT' && e.key === 'ArrowUp') return;
        const items = Array.from(menuRef.current ? menuRef.current.querySelectorAll('button[role="menuitemradio"]:not(:disabled)') : []);
        if (!items.length) return;
        const idx = items.indexOf(document.activeElement);
        e.preventDefault();
        let nextIdx = 0;
        if (e.key === 'ArrowDown') nextIdx = idx === -1 || idx >= items.length - 1 ? 0 : idx + 1;
        else nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
        try { items[nextIdx].focus({ preventScroll: true }); } catch (_x) {}
      };

      const menuNode = open
        ? h('div', { ref: menuRef, className: 'wtm-menu', role: 'menu', style: menuStyle, onKeyDown: onMenuKeyDown }, children)
        : null;

      const focusMenuItem = (fromEnd) => {
        const menuEl = menuRef.current;
        if (!menuEl) return;
        const input = menuEl.querySelector('input:not(:disabled)');
        if (!fromEnd && input) { try { input.focus({ preventScroll: true }); } catch (_x) {} return; }
        const items = Array.from(menuEl.querySelectorAll('button[role="menuitemradio"]:not(:disabled)'));
        const target = fromEnd ? items[items.length - 1] : items[0];
        if (target) { try { target.focus({ preventScroll: true }); } catch (_x) {} }
      };

      return h('span', { ref: anchorRef, className: 'wtm-dd-anchor' },
        h('button', {
          ref: triggerBtnRef,
          type: 'button',
          className: 'wtm-trigger' + (accent ? ' is-accent' : ''),
          'data-open': open ? 'true' : 'false',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-label': ariaLabel || (typeof label === 'string' ? label : undefined),
          title,
          disabled: Boolean(disabled),
          onClick: onToggle,
          onKeyDown: (e) => {
            if (!open || e.ctrlKey || e.altKey || e.metaKey) return;
            if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
              e.preventDefault();
              focusMenuItem(false);
            } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
              e.preventDefault();
              focusMenuItem(true);
            }
          },
        },
        icon || null,
        h('span', { className: 'wtm-trigger-label' }, label),
        h('span', { className: 'wtm-chevron' }, IconChevron(open))),
        open && menuNode
          ? (createPortal ? createPortal(menuNode, document.body) : React.cloneElement(menuNode, { className: 'wtm-menu wtm-menu-inline' }))
          : null);
    }

    function OptionRow({ selected, disabled, onSelect, name, desc, tag, icon }) {
      const onClick = () => { if (!disabled) onSelect(); };
      return h('button', {
        type: 'button',
        className: 'wtm-option',
        role: 'menuitemradio',
        'aria-checked': Boolean(selected),
        'aria-disabled': disabled ? 'true' : undefined,
        disabled: Boolean(disabled),
        onClick,
      },
      icon || null,
      h('span', { className: 'wtm-option-main' },
        h('span', { className: 'wtm-option-name' }, name),
        desc ? h('span', { className: 'wtm-option-desc' }, desc) : null),
      tag ? h('span', { className: 'wtm-tag' }, tag) : null,
      selected ? h('span', { className: 'wtm-option-check' }, IconCheck()) : null);
    }

    // ── Modal layer with focus trap, autofocus, Escape and focus restore ───

    const modalStack = [];

    function ModalShell({ title, onClose, children, footer, closeAria, closeDisabled }) {
      const cardRef = React.useRef(null);
      const closeRef = React.useRef(onClose);
      closeRef.current = onClose;

      React.useEffect(() => {
        const doc = cardRef.current ? cardRef.current.ownerDocument : document;
        const layer = { element: cardRef.current, close: () => closeRef.current() };
        modalStack.push(layer);
        const previousActive = doc.activeElement;

        const focusTimer = setTimeout(() => {
          const el = cardRef.current;
          if (!el) return;
          const auto = el.querySelector('[data-modal-autofocus]');
          const focusable = el.querySelector('button:not(:disabled), input:not(:disabled), [tabindex="0"]');
          (auto || focusable || el).focus({ preventScroll: true });
        }, 0);

        const onKeyDown = (e) => {
          if (modalStack[modalStack.length - 1] !== layer) return;
          if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            if (!e.repeat) layer.close();
            return;
          }
          if (e.key !== 'Tab') return;
          const el = cardRef.current;
          if (!el) return;
          const items = Array.from(el.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]'))
            .filter(n => !n.closest('[inert], [hidden]'));
          if (!items.length) {
            e.preventDefault();
            el.focus({ preventScroll: true });
            return;
          }
          const first = items[0];
          const last = items[items.length - 1];
          const active = doc.activeElement;
          if (e.shiftKey && (active === first || active === el || !el.contains(active))) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (active === last || active === el || !el.contains(active))) {
            e.preventDefault();
            first.focus();
          }
        };
        doc.addEventListener('keydown', onKeyDown, true);
        return () => {
          clearTimeout(focusTimer);
          doc.removeEventListener('keydown', onKeyDown, true);
          const idx = modalStack.indexOf(layer);
          if (idx !== -1) modalStack.splice(idx, 1);
          const activeNow = doc.activeElement;
          const focusIsUnclaimed = !activeNow || activeNow === doc.body || activeNow === doc.documentElement;
          if (focusIsUnclaimed && previousActive && typeof previousActive.focus === 'function' && previousActive.isConnected) {
            try { previousActive.focus({ preventScroll: true }); } catch (_e) {}
          }
        };
      }, []);

      const card = h('div', { className: 'wtm-modal-root', role: 'presentation' },
        h('div', {
          className: 'wtm-modal-mask',
          'aria-hidden': true,
          onClick: () => { if (!closeDisabled) onClose(); },
        }),
        h('div', {
          ref: cardRef,
          className: 'wtm-modal-card',
          tabIndex: -1,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': title,
        },
        h('div', { className: 'wtm-modal-header' },
          h('h2', { className: 'wtm-modal-title' }, title),
          h('button', {
            type: 'button', className: 'wtm-icon-btn', 'aria-label': closeAria || 'Close',
            disabled: Boolean(closeDisabled), onClick: onClose,
          }, IconClose())),
        h('div', { className: 'wtm-modal-body' }, children),
        footer ? h('div', { className: 'wtm-modal-footer' }, footer) : null));

      return createPortal ? createPortal(card, document.body) : card;
    }

    // ── Branch-name confirmation modal (mandatory in worktree mode) ───────

    function BranchConfirmModal({ hold, t, onCancel, canceling }) {
      const [inputValue, setInputValue] = useState(hold.lastBranch || '');
      const [fieldError, setFieldError] = useState('');
      const [rpcBusy, setRpcBusy] = useState(false);
      const manualEditedRef = React.useRef(Boolean(hold.failedBranch));
      const seenErrorSeqRef = React.useRef(hold.errorSeq || 0);
      const seenCandSeqRef = React.useRef(hold.candSeq || 0);

      React.useEffect(() => {
        const errSeq = hold.errorSeq || 0;
        if (errSeq !== seenErrorSeqRef.current) {
          seenErrorSeqRef.current = errSeq;
          setInputValue(hold.lastBranch || hold.failedBranch || '');
          manualEditedRef.current = true;
          setFieldError('');
          return;
        }
        const candSeq = hold.candSeq || 0;
        if (candSeq !== seenCandSeqRef.current) {
          seenCandSeqRef.current = candSeq;
          if (hold.phase === 'choosing-name' && hold.candidates.length > 0 && !manualEditedRef.current) {
            setInputValue(hold.candidates[0]);
          }
        }
      }, [hold.errorSeq, hold.candSeq, hold.phase, hold.candidates, hold.lastBranch, hold.failedBranch]);

      const creating = hold.phase === 'creating';
      const validation = validateClient(inputValue);
      const invalidShown = fieldError || (inputValue.length > 0 && !validation.ok ? validation.message : '');

      const stageText = hold.createStage === 'fetch'
        ? t('stageFetch')
        : (hold.createStage === 'checkout' ? t('stageCheckout') : t('stagePrepare'));

      const handleConfirm = async () => {
        if (creating || rpcBusy || canceling) return;
        const check = validateClient(inputValue);
        if (!check.ok) {
          setFieldError(check.message);
          return;
        }
        setRpcBusy(true);
        setFieldError('');
        try {
          const res = await t.$rpc('choose', { sessionId: hold.sessionId, branch: inputValue });
          if (!res || !res.ok) {
            const code = res && res.error && res.error.code;
            if (code !== 'worktree-mode/busy') {
              setFieldError((res && res.error && res.error.message) || '提交失败，请重试');
            }
          }
          // Modal intentionally stays open: poll store keeps `hold` mounted until creation commits.
          await t.$refreshPoll();
        } catch (err) {
          setFieldError(String(err && err.message ? err.message : err));
        } finally {
          setRpcBusy(false);
        }
      };

      const handleRegenerate = async () => {
        if (creating || hold.phase !== 'choosing-name') return;
        manualEditedRef.current = false;
        await t.$rpc('regenerate', { sessionId: hold.sessionId });
        void t.$refreshPoll();
      };

      const onInputKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          void handleConfirm();
        }
      };

      const bodyChildren = [
        h('p', { key: 'desc', className: 'wtm-desc' }, t('modalDesc')),
        h('div', { key: 'base', className: 'wtm-base-line' },
          h('span', null, t('modalBaseLabel')),
          h('span', { className: 'wtm-base-pill' }, WorktreeSvg(12), hold.baseLabel || 'HEAD')),
        hold.preview
          ? h('div', { key: 'preview', className: 'wtm-preview' }, hold.preview)
          : null,
        hold.error
          ? h('div', { key: 'err', className: 'wtm-error-box', role: 'alert' }, hold.error)
          : null,
      ];

      if (creating) {
        bodyChildren.push(h('div', { key: 'creating', className: 'wtm-creating-box' },
          h('div', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-primary)' } },
            t('creatingTitle') + '  ' + (hold.currentBranch || inputValue || '')),
          h('div', { className: 'wtm-progress-track' }, h('div', { className: 'wtm-progress-bar' })),
          h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-caption)' } }, stageText),
          h('div', { className: 'wtm-hint' }, t('creatingHint'))));
      } else {
        bodyChildren.push(h('div', { key: 'cand-block', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          h('div', { className: 'wtm-cand-head' },
            h('span', { className: 'wtm-cand-title' }, t('modalCandidatesTitle')),
            h('button', {
              type: 'button', className: 'wtm-mini-btn',
              disabled: hold.phase !== 'choosing-name' || hold.busyRegen || rpcBusy || canceling,
              onClick: handleRegenerate,
            }, hold.busyRegen ? t('regenerating') : t('regenerate'))),
          hold.phase === 'naming'
            ? h('div', { className: 'wtm-hint', style: { padding: '6px 0' } }, t('namingLoading'))
            : (hold.candidates.length > 0
              ? h('div', { className: 'wtm-cand-list', role: 'radiogroup', 'aria-label': t('modalCandidatesTitle') },
                hold.candidates.map(c => h('button', {
                  key: c,
                  type: 'button',
                  className: 'wtm-cand-item',
                  role: 'radio',
                  'aria-checked': inputValue === c,
                  'data-selected': inputValue === c ? 'true' : 'false',
                  onClick: () => {
                    manualEditedRef.current = true;
                    setInputValue(c);
                    setFieldError('');
                  },
                },
                WorktreeSvg(13),
                h('span', { className: 'wtm-cand-name' }, c),
                inputValue === c ? h('span', { style: { color: 'var(--dsw-alias-brand-primary)' } }, IconCheck()) : null)))
              : null),
          h('div', { className: 'wtm-hint' }, t('candidatesHint'))));

        bodyChildren.push(h('div', { key: 'input', className: 'wtm-input-wrap' },
          h('label', { className: 'wtm-input-label', htmlFor: 'wtm-branch-input' }, t('modalInputLabel')),
          h('input', {
            id: 'wtm-branch-input',
            className: 'wtm-input',
            type: 'text',
            value: inputValue,
            placeholder: t('modalInputPlaceholder'),
            'data-modal-autofocus': true,
            'aria-invalid': invalidShown ? 'true' : 'false',
            disabled: Boolean(rpcBusy || canceling),
            onChange: (e) => {
              manualEditedRef.current = true;
              setInputValue(e.target.value);
              setFieldError('');
            },
            onKeyDown: onInputKeyDown,
          }),
          invalidShown ? h('div', { className: 'wtm-field-err' }, invalidShown) : null,
          h('div', { className: 'wtm-hint' }, t('enterHint'))));
      }

      const footer = [
        h('button', {
          key: 'cancel', type: 'button', className: 'wtm-btn wtm-btn-outline',
          disabled: canceling, onClick: onCancel,
        }, canceling ? '…' : (creating ? t('cancelCreatingBtn') : t('cancelBtn'))),
        h('button', {
          key: 'confirm', type: 'button', className: 'wtm-btn wtm-btn-primary',
          disabled: creating || rpcBusy || canceling || !validation.ok,
          onClick: handleConfirm,
        }, t('confirmBtn')),
      ];

      return h(ModalShell, {
        title: t('modalTitle'),
        onClose: () => { if (!canceling) onCancel(); },
        footer,
        closeAria: t('closeAria'),
        closeDisabled: canceling,
      }, bodyChildren);
    }

    // ── Slot components (created inside apply closure) ────────────────────

    function apply(ctx) {
      const tFallback = ctx.locale && typeof ctx.locale.bind === 'function'
        ? ctx.locale.bind('worktreeMode')
        : (key) => key;
      const tPreset = ctx.locale && typeof ctx.locale.bind === 'function'
        ? ctx.locale.bind('settings.agentPreset')
        : (key) => key;

      const rpc = async (endpoint, payload) => {
        const res = await ctx.connection.rpc.call(RPC_CHANNEL, endpoint, payload || {});
        return res;
      };

      // Shared single-timer poll store (drives modal & draft restores without per-row polling).
      const store = {
        snapshot: { holds: [], restoreDrafts: {} },
        listeners: new Set(),
        timer: null,
        inflight: null,
      };
      function getSnapshot() { return store.snapshot; }
      async function refreshPoll() {
        if (store.inflight) {
          store.repoll = true;
          return store.inflight;
        }
        const run = (async () => {
          try {
            const res = await rpc('poll', {});
            if (res && res.ok && res.value) {
              store.snapshot = res.value;
              for (const fn of store.listeners) fn();
            }
          } catch (_e) {
            // keep last snapshot on transient transport failure
          }
        })();
        store.inflight = run.finally(() => {
          store.inflight = null;
          if (store.repoll) {
            store.repoll = false;
            void refreshPoll();
          }
        });
        return store.inflight;
      }
      function subscribe(fn) {
        store.listeners.add(fn);
        if (!store.timer) {
          void refreshPoll();
          store.timer = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            void refreshPoll();
          }, 500);
        }
        return () => {
          store.listeners.delete(fn);
          if (store.listeners.size === 0 && store.timer) {
            clearInterval(store.timer);
            store.timer = null;
          }
        };
      }
      store.getSnapshot = getSnapshot;
      store.subscribe = subscribe;
      ctx.effect(() => {
        let disposed = false;
        let lastKickAt = 0;
        const kickRefresh = () => {
          if (disposed) return;
          const now = Date.now();
          if (now - lastKickAt < 120) return;
          lastKickAt = now;
          // Microtask-driven: works even when background tabs throttle setTimeout/setInterval.
          queueMicrotask(() => {
            if (!disposed) void refreshPoll();
          });
        };
        const unsubList = ctx.sessions && ctx.sessions.list && typeof ctx.sessions.list.subscribe === 'function'
          ? ctx.sessions.list.subscribe(kickRefresh)
          : null;
        const onVis = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            lastKickAt = Date.now();
            void refreshPoll();
          }
        };
        if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVis);
        return () => {
          disposed = true;
          if (store.timer) {
            clearInterval(store.timer);
            store.timer = null;
          }
          if (typeof unsubList === 'function') { try { unsubList(); } catch (_e) {} }
          if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVis);
          store.listeners.clear();
        };
      }, 'worktree-mode: poll timer and push triggers');

      // Translation helper augmented with RPC for the modal component.
      const makeT = () => {
        const base = tFallback;
        const fn = (key, params) => base(key, params);
        fn.$rpc = rpc;
        fn.$refreshPoll = refreshPoll;
        return fn;
      };
      const modalT = makeT();

      // Draft helpers: localStorage durability backup first, then verified composer write (with retain).
      function draftInputForBinding(binding) {
        const conv = ctx.get('conversation');
        if (!binding || !conv || !conv.input || typeof conv.input.for !== 'function') return null;
        try { return conv.input.for(binding.ctx); } catch (_e) { return null; }
      }

      function tryWriteDraftOnInput(input, text) {
        if (!input || typeof input.setDraft !== 'function') return false;
        try {
          const snap = input.state && input.state.getSnapshot ? input.state.getSnapshot() : null;
          if (snap && snap.phase && snap.phase !== 'plain') return false;
          const current = (snap && typeof snap.draft === 'string') ? snap.draft : '';
          // Idempotent: if text already present in draft, treat as already restored.
          if (current.includes(text)) return true;
          const next = current.trim() ? `${current}\n${text}` : text;
          input.setDraft(next);
          const after = input.state && input.state.getSnapshot ? input.state.getSnapshot() : null;
          const afterDraft = after && typeof after.draft === 'string' ? after.draft : '';
          if (afterDraft.includes(text)) {
            try { input.focus && input.focus(); } catch (_e) {}
            return true;
          }
          return false;
        } catch (_e) {
          return false;
        }
      }

      async function restoreDraftToComposer(sessionId, text) {
        if (!sessionId || typeof text !== 'string' || !text) return true;
        const backupKey = DRAFT_BACKUP_PREFIX + sessionId;
        try { localStorage.setItem(backupKey, text); } catch (_e) {}

        const sessions = ctx.get('sessions');
        // 1. Fast path if session is already retained in current UI.
        try {
          const existing = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined;
          if (existing && tryWriteDraftOnInput(draftInputForBinding(existing), text)) {
            try { localStorage.removeItem(backupKey); } catch (_e) {}
            return true;
          }
        } catch (_e) {}

        // 2. Temporary retain so restore works even when user switched away from this session.
        if (sessions && typeof sessions.retain === 'function') {
          let ref = null;
          try {
            ref = sessions.retain(sessionId, { source: 'gateway' });
            for (let attempt = 0; attempt < 20; attempt++) {
              if (tryWriteDraftOnInput(draftInputForBinding(ref.binding), text)) {
                try { localStorage.removeItem(backupKey); } catch (_e) {}
                return true;
              }
              await new Promise(r => setTimeout(r, 150));
            }
          } catch (err) {
            console.warn('worktree-mode: draft restore retain retry ended', err);
          } finally {
            if (ref && typeof ref.release === 'function') {
              try { ref.release(); } catch (_e) {}
            }
          }
        }
        // Keep localStorage backup; next hero mount for this session will re-attempt and apply it.
        return false;
      }

      // Read localStorage staged env/from for one sessionId.
      function readLocalState(sessionId) {
        if (!sessionId) return { env: 'local', from: null, label: '', hasSaved: false };
        try {
          const raw = localStorage.getItem(STATE_KEY_PREFIX + sessionId);
          if (raw) {
            const p = JSON.parse(raw);
            if (p && (p.env === 'local' || p.env === 'worktree')) {
              return { env: p.env, from: typeof p.from === 'string' ? p.from : null, label: typeof p.label === 'string' ? p.label : '', hasSaved: true };
            }
          }
        } catch (_e) {}
        return { env: 'local', from: null, label: '', hasSaved: false };
      }

      function writeLocalState(sessionId, value) {
        if (!sessionId) return;
        try {
          localStorage.setItem(STATE_KEY_PREFIX + sessionId, JSON.stringify(value));
        } catch (_e) {}
      }

      const savedStagedOnLoad = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(STATE_KEY_PREFIX)) {
            const sid = k.slice(STATE_KEY_PREFIX.length);
            const st = readLocalState(sid);
            if (st.hasSaved && st.env === 'worktree') {
              savedStagedOnLoad.push({ sessionId: sid, env: st.env, from: st.from, label: st.label });
            }
          }
        }
      } catch (_e) {}

      // Re-sync persisted staging to Host on load and after connection resets.
      const syncAllStage = () => {
        const items = [];
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !k.startsWith(STATE_KEY_PREFIX)) continue;
            const sid = k.slice(STATE_KEY_PREFIX.length);
            const st = readLocalState(sid);
            // Only re-stage worktree; local absence already means local.
            if (st.hasSaved && st.env === 'worktree') items.push({ sessionId: sid, env: st.env, from: st.from, label: st.label });
          }
        } catch (_e) {}
        if (items.length) rpc('stage-all', { items }).catch(() => {});
      };
      syncAllStage();
      ctx.on('connection/reset', syncAllStage);

      // ── Preset text mapping (identical rules to presetDisplayText) ───────
      const BUILT_IN_KEYS = {
        standard: ['presetStandardName', 'presetStandardDescription'],
        chat: ['presetChatName', 'presetChatDescription'],
        ptc: ['presetPtcName', 'presetPtcDescription'],
        minimal: ['presetMinimalName', 'presetMinimalDescription'],
        cordis: ['presetCordisName', 'presetCordisDescription'],
      };
      function presetText(option) {
        if (option && option.name === undefined && BUILT_IN_KEYS[option.id]) {
          const [nk, dk] = BUILT_IN_KEYS[option.id];
          return { name: tPreset(nk), description: tPreset(dk) };
        }
        return {
          name: (option && (option.name || option.id)) || '',
          description: option && option.description ? option.description : tPreset('noDescription'),
        };
      }

      const stagedPreset = { id: undefined };

      // ── Hero seat: stock-equivalent mode chip + adjacent two dropdowns ───
      function StandardWorktreeSeat(props) {
        const t = props.t || tFallback;
        const sessionId = props.sessionId;
        const hasProj = typeof props.useProjection === 'function';
        const liveCwdProj = hasProj ? props.useProjection('workingDirectory', v => (typeof v === 'string' ? v : null)) : null;
        const projPreset = hasProj ? props.useProjection('agentPreset', v => (typeof v === 'string' ? v : null)) : null;

        const summaryPreset = props.useSessions(s => {
          if (!sessionId) return null;
          const v = s.byId[sessionId] && s.byId[sessionId].projectionValues;
          return v && typeof v.agentPreset === 'string' ? v.agentPreset : null;
        });
        const summaryBlank = props.useSessions(s => {
          if (!sessionId) return null;
          const row = s.byId[sessionId];
          if (!row) return null;
          // Prefer turn/start-derived sessionListMetadata.blank over optimistic list-row blank (which stays false after a cancelled first send).
          const metaBlank = row.projectionValues && row.projectionValues.sessionListMetadata && row.projectionValues.sessionListMetadata.blank;
          if (typeof metaBlank === 'boolean') return metaBlank;
          return Boolean(row.blank);
        });
        const fallbackCwd = props.useSessions(s => (sessionId && s.byId[sessionId] && typeof s.byId[sessionId].cwd === 'string') ? s.byId[sessionId].cwd : null);
        const cwd = liveCwdProj || fallbackCwd || null;

        const [roster, setRoster] = useState({ options: [], fallback: 'standard' });
        const [optimisticPreset, setOptimisticPreset] = useState(null);
        const [seatError, setSeatError] = useState(null);
        const [modeMenuOpen, setModeMenuOpen] = useState(false);
        const [envMenuOpen, setEnvMenuOpen] = useState(false);
        const [branchMenuOpen, setBranchMenuOpen] = useState(false);
        const [developerTools, setDeveloperTools] = useState(true);
        const [gitInfo, setGitInfo] = useState(null);

        const initialLocal = readLocalState(sessionId);
        const [env, setEnv] = useState(initialLocal.env);
        const [baseFrom, setBaseFrom] = useState(initialLocal.hasSaved ? initialLocal.from : null);
        const [baseLabel, setBaseLabel] = useState(initialLocal.label || '');
        const [branchQuery, setBranchQuery] = useState('');
        const [branchMenuLoading, setBranchMenuLoading] = useState(false);

        // Reset per-session staged selection when switching to a different session id.
        const lastSidRef = React.useRef(sessionId);
        React.useEffect(() => {
          if (lastSidRef.current === sessionId) return;
          lastSidRef.current = sessionId;
          const st = readLocalState(sessionId);
          setEnv(st.env);
          setBaseFrom(st.hasSaved ? st.from : null);
          setBaseLabel(st.label || '');
          setOptimisticPreset(null);
          setSeatError(null);
          setEnvMenuOpen(false);
          setBranchMenuOpen(false);
          setBranchQuery('');
        }, [sessionId]);

        // Load preset roster (unchanged native presets — never adds any new mode).
        const loadRoster = React.useCallback(async () => {
          try {
            const res = await ctx.remote.agentPresets.list();
            if (res && res.ok && res.value && Array.isArray(res.value.presets)) {
              const all = res.value.presets;
              const healthy = all.filter(p => p && p.broken === undefined);
              const fb = (all.find(p => p.isDefault) || healthy.find(p => p.id === 'standard') || healthy[0] || {}).id || 'standard';
              setRoster({
                options: healthy.map(p => ({ id: p.id, name: p.name, description: p.description })),
                fallback: fb,
              });
            }
          } catch (_e) {}
        }, []);

        React.useEffect(() => { void loadRoster(); }, [loadRoster]);

        // Developer tools gate (hide ptc/minimal when developer tools are off, matching stock).
        React.useEffect(() => {
          const dt = ctx.get('configForms') && ctx.get('configForms').developerTools;
          if (!dt || !dt.enabled) return undefined;
          const read = () => {
            const snap = typeof dt.enabled.getSnapshot === 'function' ? dt.enabled.getSnapshot() : true;
            setDeveloperTools(Boolean(snap));
          };
          read();
          if (typeof dt.enabled.subscribe === 'function') return dt.enabled.subscribe(read);
          return undefined;
        }, []);

        // Inspect current directory for git repository & branches.
        React.useEffect(() => {
          let cancelled = false;
          if (!cwd) {
            setGitInfo(null);
            return undefined;
          }
          setBranchMenuLoading(true);
          rpc('inspect', { cwd }).then((res) => {
            if (cancelled) return;
            setBranchMenuLoading(false);
            if (res && res.ok && res.value) setGitInfo(res.value);
            else setGitInfo({ isGit: false });
          }).catch(() => {
            if (!cancelled) {
              setBranchMenuLoading(false);
              setGitInfo({ isGit: false });
            }
          });
          return () => { cancelled = true; };
        }, [cwd]);

        // Re-apply any pending localStorage draft backup for this session (e.g. after switching away and back).
        React.useEffect(() => {
          if (!sessionId) return;
          try {
            const backup = localStorage.getItem(DRAFT_BACKUP_PREFIX + sessionId);
            if (backup) void restoreDraftToComposer(sessionId, backup).catch(() => {});
          } catch (_e) {}
        }, [sessionId]);

        // Auto switch env back to local if workspace is not a git repository.
        const isGitRepo = Boolean(gitInfo && gitInfo.isGit);
        React.useEffect(() => {
          if (gitInfo && !gitInfo.isGit && env === 'worktree') setEnv('local');
        }, [gitInfo, env]);

        // Leave worktree staging as soon as mode is not Standard or session is no longer blank.
        const isStandardModeEarly = (optimisticPreset || summaryPreset || projPreset || stagedPreset.id || roster.fallback || 'standard') === 'standard';
        React.useEffect(() => {
          if ((!isStandardModeEarly || summaryBlank === false) && env === 'worktree') setEnv('local');
        }, [isStandardModeEarly, summaryBlank, env]);

        // Persist & stage env/base branch to Host per session.
        const baseFromEffective = baseFrom;
        React.useEffect(() => {
          if (!sessionId) return undefined;
          const label = baseFromEffective
            ? (baseLabel || baseFromEffective.replace(/^refs\/(heads|remotes)\//, ''))
            : (gitInfo && gitInfo.headLabel ? gitInfo.headLabel : 'HEAD');
          writeLocalState(sessionId, { env, from: env === 'worktree' ? baseFromEffective : baseFromEffective, label });
          const timer = setTimeout(() => {
            rpc('stage', {
              sessionId,
              env,
              from: env === 'worktree' ? baseFromEffective : null,
              label: env === 'worktree' ? label : '',
            }).catch(() => {});
          }, 30);
          return () => clearTimeout(timer);
        }, [sessionId, env, baseFromEffective, baseLabel, gitInfo]);

        // Commit preset selection to a blank session (stock `agentPresets.select` Remote).
        const commitToSession = React.useCallback(async (targetSessionId, presetId) => {
          const res = await ctx.remote.agentPresets.select(targetSessionId, presetId);
          if (!res || !res.ok) {
            const msg = res && res.error ? (res.error.message || String(res.error.code)) : 'unknown';
            setOptimisticPreset(null);
            setSeatError(t('switchRefused', { reason: msg }));
            return false;
          }
          return true;
        }, [t]);

        // Apply staged preset when a blank session becomes available (cold start without sessionId).
        React.useEffect(() => {
          if (sessionId && summaryBlank !== false && stagedPreset.id) {
            const wanted = stagedPreset.id;
            stagedPreset.id = undefined;
            void commitToSession(sessionId, wanted);
          }
        }, [sessionId, summaryBlank, commitToSession, optimisticPreset]);

        const selectPreset = async (id) => {
          setModeMenuOpen(false);
          setOptimisticPreset(id);
          setSeatError(null);
          let targetId = sessionId;
          if (!targetId) {
            try {
              const byId = ctx.sessions.list.getSnapshot().byId || {};
              const found = Object.values(byId).find(s => s.blank && (s.retainedBy && s.retainedBy.mainView || 0) > 0);
              targetId = found ? found.id : undefined;
            } catch (_e) {}
          }
          if (targetId && summaryBlank !== false) {
            await commitToSession(targetId, id);
          } else {
            stagedPreset.id = id;
          }
        };

        // Clear refusal bubble after 6s.
        React.useEffect(() => {
          if (!seatError) return undefined;
          const timer = setTimeout(() => setSeatError(null), 6000);
          return () => clearTimeout(timer);
        }, [seatError]);

        const shownPreset = optimisticPreset || summaryPreset || projPreset || stagedPreset.id || roster.fallback || 'standard';
        const isStandardMode = shownPreset === 'standard';
        const isBlankSession = summaryBlank === null ? Boolean(sessionId) : Boolean(summaryBlank);

        const chosenOption = roster.options.find(o => o.id === shownPreset) || { id: shownPreset };
        const chosenLabel = presetText(chosenOption).name || shownPreset;
        const optionsShown = roster.options.filter(o => developerTools || (o.id !== 'ptc' && o.id !== 'minimal'));

        // Mode dropdown node (rendered always so chip position never jumps; null only if roster failed to load).
        const modeDropdown = roster.options.length === 0
          ? null
          : h(Dropdown, {
            label: chosenLabel,
            title: seatError || t('seatHint'),
            open: modeMenuOpen,
            onToggle: () => setModeMenuOpen(v => !v),
            onClose: () => setModeMenuOpen(false),
            menuWidth: 280,
            icon: h('span', { className: 'wtm-seat-icon', 'aria-hidden': true }, WorktreeModeGlyph()),
            children: optionsShown.map((o) => {
              const tx = presetText(o);
              return h(OptionRow, {
                key: o.id,
                selected: o.id === shownPreset,
                name: tx.name,
                desc: tx.description,
                onSelect: () => { void selectPreset(o.id); },
              });
            }),
          });

        let extraDropdowns = null;
        if (isStandardMode && isBlankSession) {
          const envLabel = env === 'worktree' ? t('worktreeLabel') : t('localLabel');
          const envMenu = h(Dropdown, {
            label: envLabel,
            title: t('envMenuHint'),
            open: envMenuOpen,
            onToggle: () => setEnvMenuOpen(v => !v),
            onClose: () => setEnvMenuOpen(false),
            accent: env === 'worktree',
            menuWidth: 236,
            icon: env === 'worktree' ? WorktreeSvg(14) : IconLocal(),
            children: [
              h('div', { key: 'h', className: 'wtm-menu-head' }, t('envMenuHint')),
              h(OptionRow, {
                key: 'local', selected: env === 'local', name: t('localLabel'), desc: t('localDesc'), icon: IconLocal(),
                onSelect: () => {
                  setEnv('local');
                  setEnvMenuOpen(false);
                  if (sessionId) rpc('stage', { sessionId, env: 'local', from: null, label: '' }).catch(() => {});
                },
              }),
              h(OptionRow, {
                key: 'wt', selected: env === 'worktree', disabled: !gitInfo || !isGitRepo,
                name: t('worktreeLabel'),
                desc: gitInfo ? (isGitRepo ? t('worktreeDesc') : t('nonGitDesc')) : t('checkingGitDesc'),
                icon: WorktreeSvg(14),
                onSelect: () => {
                  setEnv('worktree');
                  setEnvMenuOpen(false);
                  // immediate stage for snappy first-message send
                  if (sessionId) {
                    const label = baseLabel || (gitInfo && gitInfo.headLabel) || 'HEAD';
                    void rpc('stage', { sessionId, env: 'worktree', from: baseFrom, label });
                  }
                },
              }),
            ],
          });

          let branchDropdown = null;
          if (isGitRepo) {
            const displayBaseLabel = baseFrom ? (baseLabel || baseFrom.replace(/^refs\/(heads|remotes)\//, '')) : (gitInfo.headLabel || 'HEAD');
            const queryLower = branchQuery.trim().toLowerCase();
            const matches = (name) => !queryLower || String(name).toLowerCase().includes(queryLower);

            const optionItems = [];
            const headLabelText = `${gitInfo.headLabel || 'HEAD'} (HEAD)`;
            const headMatches = matches(headLabelText) || matches('HEAD');
            if (headMatches) {
              optionItems.push(h(OptionRow, {
                key: '__head__', selected: baseFrom === null, name: headLabelText, tag: t('currentTag'),
                onSelect: () => {
                  setBaseFrom(null);
                  setBaseLabel(gitInfo.headLabel || 'HEAD');
                  setBranchMenuOpen(false);
                  if (sessionId && env === 'worktree') {
                    void rpc('stage', { sessionId, env: 'worktree', from: null, label: gitInfo.headLabel || 'HEAD' });
                  }
                },
              }));
            }

            const defaults = Array.isArray(gitInfo.defaults) ? gitInfo.defaults.filter(d => matches(d.name)) : [];
            const defaultRows = defaults.map(d => h(OptionRow, {
              key: 'def:' + d.ref,
              selected: baseFrom === d.ref,
              name: d.name,
              onSelect: () => {
                setBaseFrom(d.ref);
                setBaseLabel(d.name);
                setBranchMenuOpen(false);
                if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: d.ref, label: d.name });
              },
            }));

            const localBranches = (Array.isArray(gitInfo.local) ? gitInfo.local : [])
              .filter(b => matches(b.name));
            const localRows = localBranches.map(b => h(OptionRow, {
              key: b.ref, selected: baseFrom === b.ref, name: b.name,
              onSelect: () => {
                setBaseFrom(b.ref);
                setBaseLabel(b.name);
                setBranchMenuOpen(false);
                if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: b.ref, label: b.name });
              },
            }));

            const remoteGroups = [];
            for (const group of (Array.isArray(gitInfo.remotes) ? gitInfo.remotes : [])) {
              const rows = group.branches.filter(b => matches(b.name));
              if (!rows.length) continue;
              remoteGroups.push(h('div', { key: 'rg-label:' + group.name, className: 'wtm-group-label' }, group.name));
              for (const b of rows) {
                remoteGroups.push(h(OptionRow, {
                  key: b.ref, selected: baseFrom === b.ref, name: b.name,
                  onSelect: () => {
                    setBaseFrom(b.ref);
                    setBaseLabel(b.name);
                    setBranchMenuOpen(false);
                    if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: b.ref, label: b.name });
                  },
                }));
              }
            }

            const listContent = (optionItems.length + defaultRows.length + localRows.length + remoteGroups.length === 0)
              ? h('div', { className: 'wtm-menu-status' }, branchMenuLoading ? t('checkingGitDesc') : t('branchEmpty'))
              : [
                optionItems,
                defaultRows.length ? h('div', { key: 'lg1', className: 'wtm-group-label' }, t('remoteDefaultGroup')) : null,
                defaultRows,
                localRows.length ? h('div', { key: 'lg2', className: 'wtm-group-label' }, t('localGroup')) : null,
                localRows,
                remoteGroups,
              ];

            branchDropdown = h(Dropdown, {
              label: t('baseTriggerPrefix') + displayBaseLabel,
              title: env === 'local' ? t('baseInLocalTip') : t('baseTip'),
              open: branchMenuOpen,
              onToggle: () => {
                setBranchQuery('');
                setBranchMenuOpen(v => !v);
              },
              onClose: () => setBranchMenuOpen(false),
              accent: env === 'worktree',
              menuWidth: 270,
              icon: WorktreeSvg(14),
              children: [
                h('div', { key: 'h', className: 'wtm-menu-head' }, t('baseMenuHint')),
                h('div', { key: 'search', className: 'wtm-search-wrap' },
                  h('input', {
                    className: 'wtm-search',
                    type: 'text',
                    autoFocus: true,
                    value: branchQuery,
                    placeholder: t('branchSearchPlaceholder'),
                    onChange: (e) => setBranchQuery(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setBranchMenuOpen(false);
                      }
                    },
                  })),
                h('div', { key: 'scroll', className: 'wtm-menu-scroll', style: { maxHeight: '260px' } }, listContent),
                h('div', { key: 'foot', className: 'wtm-menu-foot' }, t('baseFooterNote')),
              ],
            });
          }

          extraDropdowns = [envMenu, branchDropdown];
        }

        const groupChildren = [];
        if (modeDropdown) groupChildren.push(modeDropdown);
        if (extraDropdowns) groupChildren.push(...extraDropdowns.filter(Boolean));

        return h('span', { className: 'wtm-seat-group' },
          h('style', null, CSS_TEXT),
          ...groupChildren,
          seatError ? h('div', { className: 'wtm-inline-error', role: 'alert' }, seatError) : null);
      }

      function WorktreeModeGlyph() {
        // Mirrors the stock agent-preset glyph geometry (simple spark/person chip glyph).
        return svgIcon(['M8 2.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zM3.2 13.2c.6-2.3 2.4-3.5 4.8-3.5s4.2 1.2 4.8 3.5'], 14);
      }

      // ── Slim staged-worktree status bar above composer (post-cancel escape hatch) ──

      function WorktreeStagedBar(props) {
        const t = props.t || tFallback;
        const snap = useStoreValue(store);
        const [switching, setSwitching] = useState(false);
        const sessionId = props.sessionId;
        if (!sessionId || !snap) return null;
        const st = snap.stages && snap.stages[sessionId];
        if (!st || st.env !== 'worktree') return null;
        if (Array.isArray(snap.holds) && snap.holds.some(h => h.sessionId === sessionId)) return null;

        const handleSwitchLocal = () => {
          if (switching) return;
          setSwitching(true);
          void rpc('stage', { sessionId, env: 'local', from: null, label: '' })
            .then(() => refreshPoll())
            .catch(() => {})
            .finally(() => setSwitching(false));
        };

        return h('div', { style: { display: 'flex', width: '100%', justifyContent: 'flex-start', marginBottom: '4px' } },
          h('div', {
            className: 'wtm-staged-bar',
            title: t('stagedBarTip'),
            style: {
              display: 'inline-flex', alignItems: 'center', gap: '8px', maxWidth: '100%',
              padding: '3px 6px 3px 10px', borderRadius: 'var(--dsw-radius-md)',
              background: 'var(--dsw-alias-bg-layer-1)', border: '0.5px solid var(--dsw-alias-border-l2)',
              fontSize: '12px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)',
            },
          },
          h('span', { style: { color: 'var(--dsw-alias-brand-primary)', fontWeight: 500, flex: 'none' } }, t('worktreeLabel')),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } },
            t('modalBaseLabel') + (st.label || 'HEAD')),
          h('button', {
            type: 'button',
            'data-wtm-switch-local': 'true',
            disabled: switching,
            onClick: handleSwitchLocal,
            style: {
              flex: 'none', padding: '1px 8px', borderRadius: 'var(--dsw-radius-sm)',
              border: '0.5px solid var(--dsw-alias-border-l2)', background: 'transparent',
              color: 'var(--dsw-alias-label-primary)', fontSize: '12px', lineHeight: '18px', cursor: 'pointer',
            },
          }, switching ? t('switchingText') : t('switchToLocalBtn'))));
      }

      // ── Sidebar session-row worktree icon & hover line ──────────────────

      function WorktreeRowIcon(props) {
        const t = props.t || tFallback;
        const key = props.useSessions(s => badgeKeyOf(s.byId[props.sessionId] && s.byId[props.sessionId].projectionValues));
        if (!key) return null;
        const nl = key.indexOf('\n');
        const branch = nl === -1 ? key : key.slice(0, nl);
        const path = nl === -1 ? '' : key.slice(nl + 1);
        const tip = `${t('iconTipPrefix')}：${branch}${path ? `\n${path}` : ''}`;
        return h('span', { className: 'wtm-row-icon', title: tip, 'aria-label': t('iconAria') }, WorktreeSvg(13));
      }

      function WorktreeRowHoverInfo(props) {
        const t = props.t || tFallback;
        const key = props.useSessions(s => badgeKeyOf(s.byId[props.sessionId] && s.byId[props.sessionId].projectionValues));
        if (!key) return null;
        const nl = key.indexOf('\n');
        const branch = nl === -1 ? key : key.slice(0, nl);
        const path = nl === -1 ? '' : key.slice(nl + 1);
        return h('div', { className: 'wtm-hover-line', title: path || branch },
          h('div', { className: 'wtm-hover-main' }, WorktreeSvg(12), h('span', null, `${t('hoverWorktreePrefix')}${branch}`)),
          path ? h('div', { className: 'wtm-hover-path' }, path) : null);
      }

      // ── Modal host in shell.overlay + one-shot draft restoration ────────

      const appliedDraftNonces = new Map();

      function BranchNameModalHost(props) {
        const snap = useStoreValue(store);
        const holds = Array.isArray(snap.holds) ? snap.holds : [];
        const [cancelingId, setCancelingId] = useState(null);

        // Consume one-shot draft restores (abnormal Stop / unexpected abort paths).
        React.useEffect(() => {
          const drafts = snap.restoreDrafts || {};
          for (const [sid, d] of Object.entries(drafts)) {
            if (!d || typeof d.nonce !== 'number') continue;
            if (appliedDraftNonces.get(sid) === d.nonce) continue;
            appliedDraftNonces.set(sid, d.nonce);
            void restoreDraftToComposer(sid, d.text).catch(() => {});
            rpc('ack-draft', { sessionId: sid, nonce: d.nonce }).catch(() => {});
          }
        }, [snap.restoreDrafts]);

        const mainSessionId = (() => {
          try {
            const byId = ctx.sessions.list.getSnapshot().byId || {};
            const main = Object.values(byId).find(s => (s.retainedBy && s.retainedBy.mainView || 0) > 0);
            return main ? main.id : null;
          } catch (_e) { return null; }
        })();

        const visible = holds;
        const chosen = (mainSessionId && visible.find(x => x.sessionId === mainSessionId)) || visible[0] || null;

        if (!chosen) return h('style', null, CSS_TEXT);

        const t = props.t || tFallback;
        const tBound = Object.assign((key, params) => t(key, params), { $rpc: rpc, $refreshPoll: refreshPoll });

        const handleCancel = async () => {
          if (cancelingId === chosen.sessionId) return;
          setCancelingId(chosen.sessionId);
          try {
            const res = await rpc('cancel-send', { sessionId: chosen.sessionId, fallbackText: chosen.text });
            if (res && res.ok && !(res.value && res.value.alreadyCreated)) {
              // Refresh poll first so modal unmounts, then restore draft & focus composer.
              await refreshPoll();
              await new Promise(r => setTimeout(r, 0));
              const text = res.value && typeof res.value.text === 'string' && res.value.text ? res.value.text : chosen.text;
              await restoreDraftToComposer(chosen.sessionId, text);
            } else {
              await refreshPoll();
            }
          } catch (_err) {
            // Keep modal open on transport failure; never hide a still-active Host hold behind user's back.
            try { await refreshPoll(); } catch (_e) {}
          } finally {
            setCancelingId(null);
          }
        };

        return h(React.Fragment, null,
          h('style', null, CSS_TEXT),
          h(BranchConfirmModal, {
            key: chosen.sessionId,
            hold: chosen,
            t: tBound,
            onCancel: handleCancel,
            canceling: cancelingId === chosen.sessionId,
          }));
      }
      void modalT;

      // ── Register slots with effect cleanup ──────────────────────────────

      ctx.effect(() => ctx.locale.register('worktreeMode', { zh, en }), 'worktree-mode: locale dictionaries');

      ctx.slots.inject('conversation.hero.agentPreset', () => ctx.slots.register({
        name: 'conversation.hero.agentPreset',
        priority: -1,
        locale: 'worktreeMode',
      }, StandardWorktreeSeat));

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'worktree-mode.name-modal',
        order: 50,
        locale: 'worktreeMode',
      }, BranchNameModalHost));

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'worktree-mode.staged-bar',
        order: 5,
        locale: 'worktreeMode',
      }, WorktreeStagedBar));

      ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
        name: 'sidebar.session.row.trailing',
        id: 'worktree-mode.row-icon',
        order: -5,
        locale: 'worktreeMode',
      }, WorktreeRowIcon));

      ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
        name: 'sidebar.session.row.hover',
        id: 'worktree-mode.hover-info',
        order: -10,
        locale: 'worktreeMode',
      }, WorktreeRowHoverInfo));
    }

    return {
      inject: ['slots', 'sessions', 'locale', 'connection', 'remote', 'remote.agentPresets'],
      apply,
    };
  },
});
