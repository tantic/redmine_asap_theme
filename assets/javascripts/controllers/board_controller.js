(async function () {
  while (typeof Stimulus === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const { Controller } = await import('@hotwired/stimulus');

  Stimulus.register("board", class extends Controller {

    connect() {
      this._restoreCollapsed();
      this._initFilters();
      this._initFit();
      this._initLazyLoad();
      this._restoreColumns();
      this._initQuickTracker();
      // Redmine's defaultFocus() focuses the first text input of #content: here
      // that would be a column quick-add field (and scroll the page down to it)
      const unfocus = () => {
        const a = document.activeElement;
        if (a && a.matches?.('.board-column__quick input')) {
          a.blur();
          window.scrollTo(0, 0);
        }
      };
      setTimeout(unfocus, 0);
      setTimeout(unfocus, 400);
    }

    // Tracker used by the quick add, remembered per project and shared by all columns
    _initQuickTracker() {
      const key = `board_quick_tracker:${this.element.dataset.projectId}`;
      const selects = this.element.querySelectorAll('.board-quick-tracker');
      const saved = localStorage.getItem(key) || '';
      selects.forEach((s) => {
        s.value = saved;
        if (s.value !== saved) s.value = ''; // not available in this column
        s.addEventListener('change', () => {
          localStorage.setItem(key, s.value);
          selects.forEach((o) => { o.value = s.value; });
        });
      });
    }

    // ── Collapse a column (remembered per board) ─────────────────
    toggleColumn(e) {
      e.stopPropagation();
      const col = e.currentTarget.closest('.board-column');
      col.classList.toggle('is-collapsed');
      const key = `board_cols_collapsed:${window.location.pathname}:${this.element.dataset.columnType || 'status'}`;
      const ids = JSON.parse(localStorage.getItem(key) || '[]').filter((i) => i !== col.dataset.columnId);
      if (col.classList.contains('is-collapsed')) ids.push(col.dataset.columnId);
      localStorage.setItem(key, JSON.stringify(ids));
    }

    _restoreColumns() {
      const key = `board_cols_collapsed:${window.location.pathname}:${this.element.dataset.columnType || 'status'}`;
      try {
        const ids = JSON.parse(localStorage.getItem(key) || '[]');
        this.element.querySelectorAll('.board-column:not(.board-column--cell)').forEach((c) => {
          if (ids.includes(c.dataset.columnId)) c.classList.add('is-collapsed');
        });
      } catch (_) {}
    }

    // ── WIP limit (shared: stored on the server) ─────────────────
    async setWip(e) {
      e.stopPropagation();
      const col = e.currentTarget.closest('.board-column');
      const answer = prompt('Limite de travail en cours pour cette colonne (vide = aucune) :', col.dataset.wip || '');
      if (answer === null) return;
      const res = await fetch('/board_positions/wip', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
        },
        body: JSON.stringify({
          project_id: this.element.dataset.projectId,
          column_type: this.element.dataset.columnType || 'status',
          column_id: col.dataset.columnId,
          limit: answer.trim()
        })
      });
      if (!res.ok) { alert('Action non autorisée'); return; }
      const data = await res.json();
      if (data.limit) col.dataset.wip = data.limit; else delete col.dataset.wip;
      this._updateCount(col);
    }

    // ── Lazy loading of cards (per column, on scroll) ────────────
    _initLazyLoad() {
      this._moreObserver = new IntersectionObserver((entries) => {
        entries.forEach((en) => { if (en.isIntersecting) this._loadMore(en.target); });
      }, { rootMargin: '200px' });
      this._observeSentinels(this.element);
      // Cards of a column are appended: watch the new sentinels too
      this._mutObserver = new MutationObserver((muts) => {
        muts.forEach((m) => m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) this._observeSentinels(n);
        }));
      });
      this._mutObserver.observe(this.element, { childList: true, subtree: true });
    }

    _observeSentinels(root) {
      if (root.matches?.('[data-board-more]')) this._moreObserver.observe(root);
      root.querySelectorAll?.('[data-board-more]').forEach((s) => this._moreObserver.observe(s));
    }

    async _loadMore(sentinel) {
      if (sentinel.dataset.loading) return;
      sentinel.dataset.loading = '1';
      this._moreObserver.unobserve(sentinel);
      const url = new URL(window.location.href);
      url.searchParams.set('board_cards', '1');
      url.searchParams.set('board_column', sentinel.dataset.columnId);
      url.searchParams.set('board_offset', sentinel.dataset.offset);
      this._filterParams().forEach((v, k) => url.searchParams.set(k, v));
      const stamp = this._ftoken;
      if (sentinel.dataset.groupKey) url.searchParams.set('board_group', sentinel.dataset.groupKey);
      try {
        const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!res.ok) throw new Error(res.status);
        const html = await res.text();
        if (stamp !== this._ftoken) return; // filters changed meanwhile
        // Skip cards already on screen (moved/created meanwhile)
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        tmp.querySelectorAll('.board-card-wrapper').forEach((c) => {
          if (this.element.querySelector(`#${c.id}`)) c.remove();
        });
        sentinel.replaceWith(...tmp.childNodes);
        this._reapplyFilters();
      } catch (_) {
        delete sentinel.dataset.loading;
        sentinel.textContent = 'Erreur, cliquer pour réessayer';
        sentinel.onclick = () => { sentinel.textContent = 'Chargement...'; this._loadMore(sentinel); };
      }
    }

    _reapplyFilters() {}

    // Header badge shows the real total of the column (not only the loaded cards)
    _bump(column, delta) {
      if (!column || column.dataset.total === undefined) return;
      column.dataset.total = Math.max(0, parseInt(column.dataset.total) + delta);
    }

    // Give the board the remaining viewport height so each column gets its own
    // scrollbar (same layout as fullscreen) instead of growing the whole page
    _initFit() {
      this._fit = () => {
        const el = this.element;
        if (el.closest('.board-wrap.is-fullscreen')) {
          el.style.height = '';
          return;
        }
        const top = el.getBoundingClientRect().top + window.scrollY;
        el.style.height = Math.max(320, window.innerHeight - top - 16) + 'px';
        if (el.classList.contains('board-view--grouped')) el.style.overflowY = 'auto';
      };
      this._fit();
      window.addEventListener('resize', this._fit);
      this._fitObserver = new ResizeObserver(this._fit);
      this._fitObserver.observe(document.body);
    }

    disconnect() {
      window.removeEventListener('resize', this._fit);
      this._moreObserver?.disconnect();
      this._mutObserver?.disconnect();
      this._fitObserver?.disconnect();
      if (document.body.classList.contains('board-fullscreen')) this._toggleFullscreen(false);
      if (this._toolbar) {
        this._toolbar.removeEventListener('input', this._onFilter);
        this._toolbar.removeEventListener('click', this._onFilter);
        document.removeEventListener('click', this._onHeaderClick);
      }
    }

    // ── Filters (client side) ────────────────────────────────────
    _initFilters() {
      this._toolbar = document.querySelector('.board-toolbar');
      if (!this._toolbar) return;
      this._filters = { q: '', mine: false, overdue: false, blocked: false };
      this._onFilter = (e) => {
        const chip = e.target.closest('[data-filter]');
        if (e.type === 'click' && chip) {
          const k = chip.dataset.filter;
          this._filters[k] = !this._filters[k];
          chip.classList.toggle('is-active', this._filters[k]);
        } else if (e.type === 'input' && e.target.matches('.board-filter__q')) {
          this._filters.q = e.target.value.trim().toLowerCase();
        } else {
          return;
        }
        this._applyFilters();
      };
      this._toolbar.addEventListener('input', this._onFilter);
      this._toolbar.addEventListener('click', this._onFilter);

      // Buttons living in the page header (first line)
      this._onHeaderClick = (e) => {
        if (e.target.closest('[data-fullscreen]')) this._toggleFullscreen();
        if (e.target.closest('[data-board-all-columns]')) {
          // State read from the URL; an explicit all_columns=0 keeps the stored preference from re-enabling it
          const u = new URL(window.location.href);
          const on = u.searchParams.get('all_columns') !== '1';
          localStorage.setItem('board_all_columns', on ? '1' : '0');
          u.searchParams.set('all_columns', on ? '1' : '0');
          window.location.assign(u.toString());
          return;
        }
        const t = e.target.closest('[data-board-toggle-toolbar]');
        if (t) {
          const hide = !this._toolbar.classList.contains('hidden');
          this._toolbar.classList.toggle('hidden', hide);
          t.classList.toggle('is-active', !hide);
          localStorage.setItem('board_toolbar_hidden', hide ? '1' : '0');
        }
      };
      document.addEventListener('click', this._onHeaderClick);

      // Restore filters saved for this board
      this._filtersKey = `board_filters:${window.location.pathname}`;
      try {
        Object.assign(this._filters, JSON.parse(localStorage.getItem(this._filtersKey) || '{}'));
      } catch (_) {}
      const q = this._toolbar.querySelector('.board-filter__q');
      if (q) q.value = this._filters.q || '';
      this._toolbar.querySelectorAll('[data-filter]').forEach((c) => c.classList.toggle('is-active', !!this._filters[c.dataset.filter]));
      if (this._isFiltering()) this._reloadFiltered();
      // Hidden by default: it takes a whole line
      const hidden = localStorage.getItem('board_toolbar_hidden') !== '0';
      this._toolbar.classList.toggle('hidden', hidden);
      document.querySelector('[data-board-toggle-toolbar]')?.classList.toggle('is-active', !hidden);
    }

    // Overlay on the board (the issue panel stays above it) + native fullscreen when available
    _toggleFullscreen(force) {
      const wrap = this.element.closest('.board-wrap');
      const on = force ?? !wrap.classList.contains('is-fullscreen');
      wrap.classList.toggle('is-fullscreen', on);
      document.body.classList.toggle('board-fullscreen', on);
      setTimeout(() => this._fit?.(), 0);
      if (on) {
        document.documentElement.requestFullscreen?.().catch(() => {});
        this._onFsKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.issue-panel.is-open')) this._toggleFullscreen(false); };
        this._onFsChange = () => { if (!document.fullscreenElement) this._toggleFullscreen(false); };
        document.addEventListener('keydown', this._onFsKey);
        document.addEventListener('fullscreenchange', this._onFsChange);
      } else {
        document.removeEventListener('keydown', this._onFsKey);
        document.removeEventListener('fullscreenchange', this._onFsChange);
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      }
    }

    _isFiltering() {
      const f = this._filters;
      return !!(f && (f.q || f.mine || f.overdue || f.blocked));
    }

    _filterParams() {
      const f = this._filters || {};
      const p = new URLSearchParams();
      if (f.q) p.set('bf_q', f.q);
      if (f.mine) p.set('bf_mine', '1');
      if (f.overdue) p.set('bf_overdue', '1');
      if (f.blocked) p.set('bf_blocked', '1');
      return p;
    }

    // Filters run on the server (so they cover every demand, not only the loaded cards)
    _applyFilters() {
      localStorage.setItem(this._filtersKey, JSON.stringify(this._filters));
      clearTimeout(this._fTimer);
      this._fTimer = setTimeout(() => this._reloadFiltered(), this._filters.q ? 300 : 0);
    }

    async _reloadFiltered() {
      const token = (this._ftoken = (this._ftoken || 0) + 1);
      const url = new URL(window.location.href);
      url.searchParams.set('board_counts', '1');
      this._filterParams().forEach((v, k) => url.searchParams.set(k, v));
      let counts;
      try {
        const r = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!r.ok) throw new Error(r.status);
        // The body is the JSON (dev mode adds HTML comments around it)
        const text = await r.text();
        counts = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      } catch (_) { return; }
      if (token !== this._ftoken) return;

      const reset = (cards, n, columnId, groupKey) => {
        cards.innerHTML = '';
        if (n > 0) {
          const g = groupKey != null ? ` data-group-key="${groupKey}"` : '';
          cards.insertAdjacentHTML('beforeend',
            `<div class="board-more" data-board-more data-offset="0" data-column-id="${columnId}"${g}>Chargement...</div>`);
        }
      };
      let total = 0;
      if (this.element.classList.contains('board-view--grouped')) {
        this.element.querySelectorAll('.board-grouped__row').forEach((row) => {
          let rowTotal = 0;
          row.querySelectorAll('.board-column').forEach((cell) => {
            const n = (counts.cells || {})[`${row.dataset.groupKey}|${cell.dataset.columnId}`] || 0;
            rowTotal += n;
            reset(cell.querySelector('.board-column__cards'), n, cell.dataset.columnId, row.dataset.groupKey);
          });
          row.dataset.total = rowTotal;
          row.classList.toggle('is-empty', rowTotal === 0);
          this._updateGroupCount(row);
          total += rowTotal;
        });
      } else {
        this.element.querySelectorAll('.board-column').forEach((col) => {
          const n = (counts.cols || {})[col.dataset.columnId] || 0;
          col.dataset.total = n;
          reset(col.querySelector('.board-column__cards'), n, col.dataset.columnId);
          this._updateCount(col);
          total += n;
        });
      }
      const counter = this._toolbar?.querySelector('.board-filter__count');
      if (counter) counter.textContent = this._isFiltering() ? `${total} demande${total > 1 ? 's' : ''}` : '';
    }

    // ── Quick add at the bottom of a column ──────────────────────
    async quickAdd(e) {
      if (e.key === 'Escape') { e.currentTarget.blur(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const input = e.currentTarget;
      const subject = input.value.trim();
      if (!subject || input.disabled) return;
      const column = input.closest('.board-column');
      input.disabled = true;
      try {
        const res = await fetch('/board_positions/create_card', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
          },
          body: JSON.stringify({
            project_id: this.element.dataset.projectId,
            subject,
            column_type: this.element.dataset.columnType || 'status',
            column_id: column.dataset.columnId,
            tracker_id: column.querySelector('.board-quick-tracker')?.value || ''
          })
        });
        const data = await res.json();
        if (!res.ok) { alert((data.errors || ['Erreur']).join('\n')); return; }
        // The workflow may have forced another status: put the card where it really belongs
        const key = (this.element.dataset.columnType === 'version') ? (data.fixed_version_id || 0) : data.status_id;
        const target = this.element.querySelector(`.board-column[data-column-id="${key}"]`) || column;
        const cards = target.querySelector('.board-column__cards');
        cards.insertAdjacentHTML('beforeend', data.html);
        cards.scrollTop = cards.scrollHeight;
        this._bump(target, 1);
        this._updateCount(target);
        this._savePositions(cards, target.dataset.columnId, this.element.dataset.projectId);
        input.value = '';
      } catch (_) {
        alert('Erreur réseau');
      } finally {
        input.disabled = false;
        input.focus();
      }
    }

    // ── Swimlane toggle ──────────────────────────────────────────
    toggleGroup(e) {
      const row = e.currentTarget.closest('.board-grouped__row');
      if (!row) return;
      row.classList.toggle('is-collapsed');
      this._saveCollapsed();
    }

    _storageKey() {
      return `board_collapsed:${window.location.pathname}`;
    }

    _saveCollapsed() {
      const ids = Array.from(this.element.querySelectorAll('.board-grouped__row.is-collapsed'))
                       .map(r => r.dataset.groupId);
      localStorage.setItem(this._storageKey(), JSON.stringify(ids));
    }

    _restoreCollapsed() {
      try {
        const ids = JSON.parse(localStorage.getItem(this._storageKey()) || '[]');
        if (!ids.length) return;
        this.element.querySelectorAll('.board-grouped__row').forEach(row => {
          if (ids.includes(row.dataset.groupId)) row.classList.add('is-collapsed');
        });
      } catch (_) {}
    }

    // ── Card click → open panel ──────────────────────────────────
    open(e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (e.button !== 0) return;
      e.preventDefault();
      const url = e.currentTarget.dataset.issueHref;
      if (window.IssuePanel) {
        window.IssuePanel.open(url, { variant: 'compact' });
      } else {
        window.location.href = url;
      }
    }

    // ── New issue in panel ───────────────────────────────────────
    newIssue(e) {
      e.preventDefault();
      e.stopPropagation();
      const url      = e.currentTarget.href;
      const panelUrl = url + (url.includes('?') ? '&' : '?') + 'panel=1';
      if (window.IssuePanel) {
        window.IssuePanel.open(panelUrl);
      } else {
        window.location.href = url;
      }
    }

    // ── Drag & Drop ──────────────────────────────────────────────
    dragstart(e) {
      this._dragging   = e.currentTarget;
      this._fromColumn = e.currentTarget.closest('.board-column');
      this._fromCards  = e.currentTarget.closest('.board-column__cards');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', e.currentTarget.dataset.issueId);
      requestAnimationFrame(() => e.currentTarget.classList.add('board-card-wrapper--dragging'));
      this._showStatusBar(e.currentTarget.dataset.issueId);
    }

    dragend(e) {
      e.currentTarget.classList.remove('board-card-wrapper--dragging');
      this._clearDropIndicators();
      this._hideStatusBar();
    }

    // ── Statuses without a column: drop targets shown while dragging ──
    async _showStatusBar(issueId) {
      if ((this.element.dataset.columnType || 'status') !== 'status') return;
      const token = (this._barToken = Date.now());
      let statuses = [];
      try {
        const r = await fetch(`/board_positions/allowed_statuses?issue_id=${issueId}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (r.ok) statuses = await r.json();
      } catch (_) {}
      if (token !== this._barToken || !this._dragging) return;
      const shown = new Set(Array.from(this.element.querySelectorAll('.board-column')).map((c) => c.dataset.columnId));
      statuses = statuses.filter((s) => !shown.has(String(s.id)));
      if (!statuses.length) return;
      const bar = document.createElement('div');
      bar.className = 'board-status-bar';
      bar.innerHTML = '<span>Changer le statut :</span>';
      statuses.forEach((s) => {
        const chip = document.createElement('div');
        chip.className = 'board-status-chip';
        chip.textContent = s.name;
        chip.addEventListener('dragover', (ev) => { ev.preventDefault(); chip.classList.add('is-over'); });
        chip.addEventListener('dragleave', () => chip.classList.remove('is-over'));
        chip.addEventListener('drop', (ev) => { ev.preventDefault(); this._dropOnStatus(s.id, s.name, s.position); });
        bar.appendChild(chip);
      });
      document.body.appendChild(bar);
      this._statusBar = bar;
    }

    _hideStatusBar() {
      this._barToken = null;
      this._statusBar?.remove();
      this._statusBar = null;
    }

    async _dropOnStatus(statusId, name, position) {
      const card = this._dragging;
      this._hideStatusBar();
      if (!card) return;
      const issueId = card.dataset.issueId;
      let ok = false;
      try {
        const res = await fetch('/board_positions/update_card', {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
          body: JSON.stringify({ issue_id: issueId, column_id: statusId, column_type: 'status', status_id: statusId })
        });
        ok = res.ok && (await res.json()).applied;
      } catch (_) {}
      if (!ok) {
        card.classList.add('board-card-wrapper--error');
        setTimeout(() => card.classList.remove('board-card-wrapper--error'), 1500);
        this._toast(`Changement vers « ${name} » refusé`);
        return;
      }
      // That status had no column: create it on the fly and move the card in
      const col = card.closest('.board-column');
      const row = card.closest('.board-grouped__row');
      const target = this._ensureStatusColumn(statusId, name, position, row);
      if (target) {
        target.querySelector('.board-column__cards').appendChild(card);
        this._bump(col, -1);
        this._bump(target, 1);
        this._updateCount(col);
        this._updateCount(target);
      } else {
        card.remove();
        this._bump(col, -1);
        if (col) this._updateCount(col);
      }
      if (row) this._updateGroupCount(row);
      window.IssuePanel?.invalidate?.(issueId);
      this._refreshCard(issueId);
      this._toast(`#${issueId} : statut « ${name} »`);
    }

    // Returns the column (or, in a grouped board, the cell of `row`) of a status, creating it if missing
    _ensureStatusColumn(statusId, name, position, row) {
      const grouped = this.element.classList.contains('board-view--grouped');
      const find = (scope) => scope.querySelector(`.board-column[data-column-id="${statusId}"]`);
      const before = (items) => items.find((el) => parseInt(el.dataset.position || '0') > position);
      const make = (tpl) => {
        const c = tpl.cloneNode(true);
        c.dataset.columnId = statusId;
        c.dataset.position = position;
        if (c.dataset.total !== undefined) c.dataset.total = 0;
        delete c.dataset.wip;
        c.classList.remove('is-collapsed');
        c.querySelector('.board-column__cards').innerHTML = '';
        c.querySelectorAll('.board-quick-tracker option:not([value=""])').forEach((o) => o.remove());
        const t = c.querySelector('.board-column__title');
        if (t) t.textContent = name;
        const badge = c.querySelector('.board-column__count');
        if (badge) { badge.textContent = '0'; badge.classList.remove('is-over'); }
        const plus = c.querySelector('a.board-column__add');
        if (plus) plus.href = plus.href.replace(/(status_id(?:%5D|\])=)\d+/, `$1${statusId}`);
        return c;
      };
      const place = (container, el, selector) => {
        const items = Array.from(container.querySelectorAll(selector));
        const next = before(items);
        if (next) container.insertBefore(el, next);
        else container.appendChild(el);
      };

      if (!grouped) {
        const existing = find(this.element);
        if (existing) return existing;
        const cols = Array.from(this.element.querySelectorAll('.board-column'));
        if (!cols.length) return null;
        const col = make(cols[0]);
        place(cols[0].parentElement, col, ':scope > .board-column');
        return col;
      }

      // Grouped: one header + one cell per row
      const headers = this.element.querySelector('.board-grouped__col-headers');
      if (headers && !Array.from(headers.children).some((h) => h.dataset.position == position && h.textContent.trim() === name)) {
        const h = headers.children[0].cloneNode(true);
        h.dataset.position = position;
        h.textContent = name;
        place(headers, h, ':scope > .board-grouped__col-header');
      }
      this.element.querySelectorAll('.board-grouped__columns-row').forEach((r) => {
        if (find(r)) return;
        const first = r.querySelector('.board-column');
        if (!first) return;
        place(r, make(first), ':scope > .board-column');
      });
      return row ? find(row) : null;
    }

    _toast(text) {
      const t = document.createElement('div');
      t.className = 'board-toast';
      t.textContent = text;
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 3500);
    }

    // Replace a card by its fresh server rendering (assignee, priority... may have changed)
    async _refreshCard(issueId) {
      try {
        const r = await fetch(`/board_positions/card?issue_id=${issueId}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!r.ok) return;
        const { html } = await r.json();
        const old = this.element.querySelector(`#issue-${issueId}`);
        if (!old) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        const fresh = tmp.querySelector('.board-card-wrapper');
        if (fresh) {
          old.replaceWith(fresh);
          this._reapplyFilters();
        }
      } catch (_) {}
    }

    dragover(e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';

      const cards      = e.currentTarget;
      const targetCard = e.target.closest('.board-card-wrapper');

      this._clearDropIndicators();
      cards.classList.add('drag-over');

      if (targetCard && targetCard !== this._dragging) {
        const rect = targetCard.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          targetCard.classList.add('drop-before');
          this._dropTarget = { card: targetCard, before: true };
        } else {
          targetCard.classList.add('drop-after');
          this._dropTarget = { card: targetCard, before: false };
        }
      } else {
        this._dropTarget = null;
      }
    }

    dragleave(e) {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        e.currentTarget.classList.remove('drag-over');
        this._clearDropIndicators();
        this._dropTarget = null;
      }
    }

    drop(e) {
      e.preventDefault();
      const targetCards  = e.currentTarget;
      const targetColumn = targetCards.closest('.board-column');
      const toColumnId   = targetColumn.dataset.columnId;
      const projectId    = this.element.dataset.projectId;
      const card         = this._dragging;

      targetCards.classList.remove('drag-over');
      this._clearDropIndicators();

      if (!card) return;

      if (this._dropTarget) {
        const { card: ref, before } = this._dropTarget;
        targetCards.insertBefore(card, before ? ref : ref.nextSibling);
      } else if (targetColumn !== this._fromColumn) {
        targetCards.appendChild(card);
      }
      this._dropTarget = null;

      const fromRow  = this._fromColumn.closest('.board-grouped__row');
      const toRow    = targetColumn.closest('.board-grouped__row');
      const groupBy  = this.element.dataset.groupBy;
      const crossRow = fromRow && toRow && fromRow !== toRow && groupBy;

      if (targetColumn === this._fromColumn && !crossRow) {
        this._savePositions(targetCards, toColumnId, projectId);
      } else {
        this._bump(targetColumn, 1);
        this._bump(this._fromColumn, -1);
        this._updateCount(targetColumn);
        this._updateCount(this._fromColumn);
        if (crossRow) {
          this._bump(fromRow, -1);
          this._bump(toRow, 1);
          this._updateGroupCount(fromRow);
          this._updateGroupCount(toRow);
        }
        const extraFields = {};
        if (crossRow) {
          const gid = toRow.dataset.groupId;
          extraFields[groupBy] = gid ? parseInt(gid) : null;
        }
        this._patchColumn(card.dataset.issueId, toColumnId, targetColumn, extraFields);
        this._savePositions(targetCards, toColumnId, projectId);
      }
    }

    _clearDropIndicators() {
      this.element.querySelectorAll('.drop-before, .drop-after, .drag-over').forEach(el => {
        el.classList.remove('drop-before', 'drop-after', 'drag-over');
      });
    }

    async _patchColumn(issueId, columnId, targetColumn, extraFields = {}) {
      const card       = this._dragging;
      const token      = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
      const columnType = this.element.dataset.columnType || 'status';

      const body = { issue_id: issueId, column_id: columnId, column_type: columnType, ...extraFields };
      if (columnType === 'version') {
        body.fixed_version_id = columnId === '0' ? null : parseInt(columnId);
      } else {
        body.status_id = parseInt(columnId);
      }

      try {
        const res = await fetch('/board_positions/update_card', {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
          body: JSON.stringify(body)
        });

        if (!res.ok) {
          this._revert(card, targetColumn);
          return;
        }

        const data = await res.json();
        if (!data.applied) {
          this._revert(card, targetColumn);
          return;
        }

        window.IssuePanel?.invalidate?.(issueId);
        this._refreshCard(issueId);
      } catch (_) {
        this._revert(card, targetColumn);
      }
    }

    async _savePositions(cards, columnId, projectId) {
      if (!projectId) return;
      const columnType = this.element.dataset.columnType || 'status';
      const issueIds = Array.from(cards.querySelectorAll('.board-card-wrapper'))
                            .map(c => c.dataset.issueId);
      const token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
      try {
        await fetch('/board_positions/reorder', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': token
          },
          body: JSON.stringify({ column_id: columnId, column_type: columnType, project_id: projectId, issue_ids: issueIds })
        });
      } catch (_) {}
    }

    _revert(card, fromColumn) {
      this._bump(fromColumn, -1);
      this._bump(this._fromColumn, 1);
      this._fromCards.appendChild(card);
      this._updateCount(fromColumn);
      this._updateCount(this._fromColumn);
      card.classList.add('board-card-wrapper--error');
      setTimeout(() => card.classList.remove('board-card-wrapper--error'), 1500);
    }

    _updateCount(column) {
      if (!column) return;
      const badge = column.querySelector('.board-column__count');
      if (!badge) return;
      if (column.dataset.total === undefined) {
        badge.textContent = column.querySelectorAll('.board-column__cards > .board-card-wrapper').length;
        return;
      }
      const total = parseInt(column.dataset.total);
      const wip = this._isFiltering() ? 0 : parseInt(column.dataset.wip || '0');
      badge.textContent = wip ? `${total}/${wip}` : total;
      badge.classList.toggle('is-over', !!wip && total > wip);
    }

    _updateGroupCount(row) {
      if (!row) return;
      const badge = row.querySelector('.board-grouped__group-count');
      if (badge) badge.textContent = row.dataset.total !== undefined ? row.dataset.total : row.querySelectorAll('.board-card-wrapper').length;
    }
  });
})();
