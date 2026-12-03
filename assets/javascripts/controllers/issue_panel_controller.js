const PC_KEYS = ['status', 'assigned-to', 'priority', 'start-date', 'due-date'];

// The details sheet: marks the empty fields, places the column divider, drives "hide empty fields"
// The tags are edited through a small link of the plugin: the whole row opens the editor, list unfolded
function asapClickableTags(row, link) {
  if (row.dataset.pcClickable) return;
  row.dataset.pcClickable = '1';
  const editing = () => {
    const editor = row.querySelector('#edit-tags-form');
    return !!editor && editor.offsetParent !== null;
  };
  row.addEventListener('click', (e) => {
    // tags are links, and the open editor keeps its own clicks
    if (e.target.closest('a:not(#edit-tags-link), button, input, select, #edit-tags-form, .select2-container, .pc-tags-pending')) return;
    // elsewhere on the row: go through the link, whose own click comes back here
    if (!e.target.closest('#edit-tags-link')) {
      if (!editing()) link.click();
      return;
    }
    // once the click is over, or the list would take it as a click elsewhere and close
    setTimeout(() => {
      const select = row.querySelector('#edit-tags-form select');
      if (select && window.jQuery?.(select).data('select2')) window.jQuery(select).select2('open');
    }, 0);
  });
}

function asapPanelFields(view) {
  const grid = view.querySelector('.attributes-grid');
  if (!grid) return;
  const setLabel = view.querySelector('.attributes')?.dataset.pcSet || '';
  const keys = [], fields = [];
  let emptyCount = 0;

  grid.querySelectorAll(':scope > .attribute').forEach(attr => {
    const isKey = PC_KEYS.some(c => attr.classList.contains(c));
    const label = attr.querySelector('.label');
    if (label) {
      const texts = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      let node, last = null;
      while ((node = texts.nextNode())) if (node.textContent.trim()) last = node;
      if (last) last.textContent = last.textContent.replace(/\s*:\s*$/, '');
      label.title = label.textContent.trim();
    }

    let target, empty;
    const tags = attr.querySelector('#tags-data');
    if (tags) {
      target = tags.querySelector('#edit-tags-link');
      if (target) asapClickableTags(attr, target);
      empty = ![...tags.querySelectorAll('a')].some(a => a !== target);
    } else {
      const value = attr.querySelector(':scope > .value');
      if (!value) return;
      const display = value.querySelector('[data-field-edit-target="display"]');
      const shown = display || value;
      const text = shown.textContent.replace(/\u00a0/g, ' ').trim();
      empty = ['', '-', '—'].includes(text) && !shown.querySelector('img, svg, input, table');
      target = display;
    }
    if (target) {
      target.classList.toggle('pc-empty', empty);
      target.dataset.pcSet = setLabel;
    }
    if (isKey) { keys.push(attr); return; }
    attr.classList.toggle('pc-empty-field', empty);
    if (empty) emptyCount++;
    fields.push(attr);
  });

  // The key band shares the 20 columns of the grid: disabled fields leave more room to the others
  const share = Math.floor(20 / (keys.length || 1));
  keys.forEach((k, i) => { k.style.gridColumn = `span ${i === keys.length - 1 ? 20 - share * i : share}`; });

  const hiding = view.classList.contains('pc-hide-empty');
  // The tags take a whole row, after the other fields: they are not part of the two columns
  fields.filter(f => !(hiding && f.classList.contains('pc-empty-field')) && !f.classList.contains('tags'))
        .forEach((f, i) => f.classList.toggle('pc-right', i % 2 === 1));

  const toggle = view.querySelector('.pc-toggle-empty');
  if (!toggle) return;
  toggle.hidden = emptyCount === 0;
  toggle.textContent = `${hiding ? toggle.dataset.show : toggle.dataset.hide} (${emptyCount})`;
  toggle.onclick = () => {
    const now = view.classList.toggle('pc-hide-empty');
    asapPanelFields(view);
    window.IssuePanel?.invalidateCache?.();
    fetch('/user/pref', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
      body: JSON.stringify({ key: 'panel_hide_empty', value: now ? '1' : '0' })
    });
  };
}

// Compact layout of the issue panel: decorates the server markup
window.asapPanelCompact = function (root) {
  const view = root?.querySelector('.details.pc');
  if (!view) return;
  asapPanelFields(view);

  // Checklist progress in its header
  const list = view.querySelector('[data-controller="checklist"]');
  if (list) {
    const boxes = [...list.querySelectorAll('[data-checklist-target="list"] input[type="checkbox"]')];
    const head = list.firstElementChild;
    let bar = head.querySelector('.pc-progress');
    if (!bar) {
      bar = document.createElement('span');
      bar.className = 'pc-progress';
      bar.innerHTML = '<span class="pc-progress__track"><span></span></span><span class="pc-progress__count"></span>';
      head.appendChild(bar);
      const refresh = () => setTimeout(() => window.asapPanelCompact(root), 50);
      list.addEventListener('change', refresh);
      new MutationObserver(refresh).observe(list.querySelector('[data-checklist-target="list"]'), { childList: true });
    }
    const done = boxes.filter(b => b.checked).length;
    bar.hidden = boxes.length === 0;
    bar.querySelector('.pc-progress__track > span').style.width = boxes.length ? `${(done / boxes.length) * 100}%` : '0';
    bar.querySelector('.pc-progress__count').textContent = `${done}/${boxes.length}`;
  }

  // Activity feed and comment box
  window.asapPanelActivity?.(root);
};

(async function () {
  while (typeof Stimulus === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const { Controller } = await import('@hotwired/stimulus');

  Stimulus.register("issue-panel", class extends Controller {
    static targets = ["body", "external", "navPrev", "navNext", "navPosition", "actions"]

    connect() {
      this._abort = null;
      this._cache = new Map();           // url -> { html, ts }
      this._cacheTtl = 120_000;          // 2min (invalidé sur save)
      this._assetsInjected = false;
      this._currentUrl = null;
      this._variant = 'compact';
      this._prevUrl = null;
      this._nextUrl = null;
      this._turboMode = this.bodyTarget.tagName === 'TURBO-FRAME';

      this._onKeydown = (e) => { if (e.key === 'Escape') this.close(); };
      this._onFieldEditSaved = (e) => this._handleFieldEditSaved(e);
      this._onDocClick = (e) => this._handleDocClick(e);
      this._onDocSubmit = (e) => this._handleDocSubmit(e);

      document.addEventListener('keydown', this._onKeydown);
      window.addEventListener('field-edit:saved', this._onFieldEditSaved);
      document.addEventListener('click', this._onDocClick);
      document.addEventListener('submit', this._onDocSubmit);

      if (this._turboMode) {
        this._onTurboFrameLoad = () => this._handleTurboFrameLoad().catch(() => {});
        this._onTurboBeforeFetch = (e) => {
          const url = e.detail.url;
          if (!url) return;
          if (url && !url.searchParams.has('panel')) {
            url.searchParams.set('panel', '1');
          }
          if (this._variant) url.searchParams.set('pview', this._variant);
          // Ne mettre à jour le lien externe que si c'est une navigation vers une issue
          if (/\/issues\/\d+/.test(url.pathname)) {
            const cleanUrl = new URL(url.toString());
            cleanUrl.searchParams.delete('panel');
            cleanUrl.searchParams.delete('pview');
            this._currentUrl = cleanUrl.toString();
            this.externalTarget.href = this._currentUrl;
          }
        };
        this.bodyTarget.addEventListener('turbo:frame-load', this._onTurboFrameLoad);
        this.bodyTarget.addEventListener('turbo:before-fetch-request', this._onTurboBeforeFetch);
        // Forms injected after frame-load (e.g. #relations replaced by create.js.erb,
        // handled by rails-ujs) never got data-turbo="false": Turbo would then submit
        // them into the frame and render the JS response -> blank panel.
        this._onBodySubmitCapture = (e) => {
          const f = e.target;
          if (f.tagName === 'FORM' && !f.hasAttribute('data-turbo')) f.setAttribute('data-turbo', 'false');
        };
        this.bodyTarget.addEventListener('submit', this._onBodySubmitCapture, true);
      }

      // Public API consommée par gantt_controller / todo_controller / inbox_controller
      window.IssuePanel = {
        open:       (url, options) => this.open(url, options),
        close:      ()    => this.close(),
        invalidateCache: () => this._cache.clear(),
        fixLinks:   ()    => this._fixPanelLinks(),
        refresh:    ()    => this._softRefresh(this._currentUrl || this.externalTarget.href),
        reload:     ()    => {
          this._cache.clear();
          const url = this._currentUrl || this.externalTarget.href;
          if (!this._turboMode) return this._load(url);
          // Setting the same address again would not reload a turbo frame
          if (this.bodyTarget.getAttribute('src') === this._panelUrl(url)) this.bodyTarget.reload();
          else this.bodyTarget.setAttribute('src', this._panelUrl(url));
        },
        invalidate: (issueId) => {
          for (const key of this._cache.keys()) {
            if (key.includes(`/issues/${issueId}`)) this._cache.delete(key);
          }
          if (this._currentUrl?.includes(`/issues/${issueId}`)) {
            this.bodyTarget.innerHTML = '<div class="issue-panel__loading">Chargement…</div>';
            this._load(this._currentUrl);
          }
        }
      };
    }

    disconnect() {
      document.removeEventListener('keydown', this._onKeydown);
      window.removeEventListener('field-edit:saved', this._onFieldEditSaved);
      document.removeEventListener('click', this._onDocClick);
      document.removeEventListener('submit', this._onDocSubmit);
      this._abort?.abort();
      if (this._turboMode) {
        this.bodyTarget.removeEventListener('turbo:frame-load', this._onTurboFrameLoad);
        this.bodyTarget.removeEventListener('turbo:before-fetch-request', this._onTurboBeforeFetch);
        this.bodyTarget.removeEventListener('submit', this._onBodySubmitCapture, true);
      }
      if (window.IssuePanel && window.IssuePanel.open === this.open) window.IssuePanel = null;
    }

    // ── API publique ─────────────────────────────────────────────
    open(url, options = {}) {
      // The variant applies until the next open(): prev / next navigation keeps it
      this._variant = options.variant ?? 'compact';
      this.element.classList.toggle('issue-panel--compact', this._variant === 'compact');
      this._currentUrl = url;
      this.externalTarget.href = url;
      this._prevUrl = null;
      this._nextUrl = null;
      if (this.hasNavPrevTarget) this.navPrevTarget.disabled = true;
      if (this.hasNavNextTarget) this.navNextTarget.disabled = true;
      if (this.hasNavPositionTarget) this.navPositionTarget.textContent = '';
      if (this.hasActionsTarget) this.actionsTarget.innerHTML = '';
      this.bodyTarget.innerHTML = '<div class="issue-panel__loading">Chargement…</div>';
      this.element.classList.add('is-open');
      document.body.classList.add('issue-panel-open');
      if (this._turboMode) {
        this.bodyTarget.setAttribute('src', this._panelUrl(url));
      } else {
        this._load(url);
      }
    }

    _panelUrl(url) {
      const u = new URL(url, window.location.origin);
      u.searchParams.set('panel', '1');
      if (this._variant) u.searchParams.set('pview', this._variant);
      else u.searchParams.delete('pview');
      return u.toString();
    }

    goNavPrev() { if (this._prevUrl) this._navigate(this._prevUrl); }
    goNavNext() { if (this._nextUrl) this._navigate(this._nextUrl); }

    _navigate(url) {
      this._currentUrl = url;
      this.externalTarget.href = url;
      this._prevUrl = null;
      this._nextUrl = null;
      if (this.hasNavPrevTarget) this.navPrevTarget.disabled = true;
      if (this.hasNavNextTarget) this.navNextTarget.disabled = true;
      if (this.hasNavPositionTarget) this.navPositionTarget.textContent = '';
      if (this.hasActionsTarget) this.actionsTarget.innerHTML = '';
      if (this._turboMode) {
        this.bodyTarget.setAttribute('src', this._panelUrl(url));
      } else {
        this.bodyTarget.innerHTML = '<div class="issue-panel__loading">Chargement…</div>';
        this._load(url);
      }
    }

    _updateNavToolbar() {
      const data = this.bodyTarget.querySelector('#issue-panel-nav-data');
      this._prevUrl = data?.dataset.prev || null;
      this._nextUrl = data?.dataset.next || null;
      const label = data?.dataset.label || '';
      if (this.hasNavPrevTarget) this.navPrevTarget.disabled = !this._prevUrl;
      if (this.hasNavNextTarget) this.navNextTarget.disabled = !this._nextUrl;
      if (this.hasNavPositionTarget) this.navPositionTarget.textContent = label;
    }

    _updateActionsToolbar() {
      if (!this.hasActionsTarget) return;
      this.actionsTarget.innerHTML = '';
      const menu = this.bodyTarget.querySelector('#issue-panel-action-menu');
      if (!menu) return;
      // Skip the .contextual wrapper — move its children directly into the toolbar
      const source = menu.querySelector('.contextual') || menu;
      while (source.firstChild) this.actionsTarget.appendChild(source.firstChild);
      menu.remove();

      // The edit button has onclick="showAndScrollTo(…); return false;" which targets the
      // inline form on the full page — that doesn't exist in panel mode. Remove the onclick
      // and load the edit form inside the panel instead.
      const editBtn = this.actionsTarget.querySelector('a.icon-edit');
      if (editBtn) {
        editBtn.removeAttribute('onclick');
        editBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this._navigate(editBtn.href);
        });
      }
    }

    close() {
      this.element.classList.remove('is-open');
      document.body.classList.remove('issue-panel-open');
    }

    // ── Post-load turbo frame ────────────────────────────────────
    async _handleTurboFrameLoad() {
      // Turbo's activateScriptElements() starts loading external scripts (jstoolbar, etc.)
      // but does NOT await them before running inline init scripts → race condition on first load.
      // We detect if jstoolbar was missing, inject assets sequentially, then re-run inline scripts.
      const toolbarMissing = typeof jsToolBar === 'undefined';
      await this._injectFrameHeadAssets();
      if (toolbarMissing && typeof jsToolBar !== 'undefined') {
        this._runInlineScripts(this.bodyTarget);
      }
      this.bodyTarget.querySelectorAll('form').forEach(f => {
        if (!f.hasAttribute('data-turbo')) f.setAttribute('data-turbo', 'false');
      });
      this._fixPanelLinks();
      this._updateNavToolbar();
      this._updateActionsToolbar();
      this._activateDefaultTab();
      window.asapPanelCompact(this.bodyTarget);
      if (typeof setupFileDrop === 'function') setupFileDrop();
      this._initAutoComplete();
    }

    // ── Injection séquentielle des assets du frame (jstoolbar, ckeditor, attachments) ──
    async _injectFrameHeadAssets() {
      const items = [];
      this.bodyTarget.querySelectorAll('script[src]').forEach(s => {
        const src = s.getAttribute('src') || '';
        if (!src.includes('jstoolbar') && !src.toLowerCase().includes('ckeditor') && !src.includes('attachments')) return;
        const filename = src.split('/').pop().split('?')[0];
        if (!filename || document.head.querySelector(`script[src*="${filename}"]`)) return;
        items.push(s.src);
      });
      for (const src of items) {
        await new Promise(resolve => {
          const ns = document.createElement('script');
          ns.src = src;
          ns.onload = resolve;
          ns.onerror = resolve;
          document.head.appendChild(ns);
        });
      }
    }

    // ── Chargement avec cache + abort ────────────────────────────
    async _load(url) {
      const panelUrl = this._panelUrl(url);
      const cached = this._cache.get(panelUrl);
      if (cached && Date.now() - cached.ts < this._cacheTtl) {
        this.bodyTarget.innerHTML = cached.html;
        this._runInlineScripts(this.bodyTarget);
        this._fixPanelLinks();
        this._updateNavToolbar();
        this._updateActionsToolbar();
        this._activateDefaultTab();
        window.asapPanelCompact(this.bodyTarget);
        if (typeof setupFileDrop === 'function') setupFileDrop();
        this._initAutoComplete();
        return;
      }

      this._abort?.abort();
      this._abort = new AbortController();
      const signal = this._abort.signal;

      try {
        const res = await fetch(panelUrl, { credentials: 'same-origin', signal });
        const html = await res.text();
        if (signal.aborted) return;
        const doc = new DOMParser().parseFromString(html, 'text/html');

        if (!this._assetsInjected) {
          await this._injectHeadAssets(doc);
          this._assetsInjected = true;
        }
        if (signal.aborted) return;

        // Avec le layout panel : pas de #content, on prend body directement.
        // Fallback si le serveur retourne la page complète (patch pas encore actif) : on extrait #content.
        const contentEl = doc.querySelector('#content') ?? doc.body;
        const content = contentEl?.innerHTML ?? '';
        if (!content || !this.element.classList.contains('is-open')) return;

        this._cache.set(panelUrl, { html: content, ts: Date.now() });

        // Afficher temporairement les forms cachés pour que select2 calcule sa largeur
        this.bodyTarget.innerHTML = content;
        const hiddenForms = this.bodyTarget.querySelectorAll('.hidden');
        hiddenForms.forEach(el => el.style.display = 'block');
        this._runInlineScripts(this.bodyTarget);
        setTimeout(() => hiddenForms.forEach(el => el.style.display = ''), 200);
        this._fixPanelLinks();
        this._updateNavToolbar();
        this._updateActionsToolbar();
        this._activateDefaultTab();
        window.asapPanelCompact(this.bodyTarget);
        await this._ensureAttachmentsJs(doc);
        if (typeof setupFileDrop === 'function') setupFileDrop();
        this._initAutoComplete();
      } catch (e) {
        if (e.name === 'AbortError') return;
        this.bodyTarget.innerHTML = '<p style="padding:2rem;color:#ef4444;">Erreur de chargement</p>';
      }
    }

    // ── Injection unique des assets du formateur wiki ────────────
    async _injectHeadAssets(doc) {
      // CSS
      doc.querySelectorAll('head link[rel="stylesheet"]').forEach(l => {
        const href = l.getAttribute('href') || '';
        if (!href.includes('jstoolbar') && !href.toLowerCase().includes('ckeditor')) return;
        const filename = href.split('/').pop().split('?')[0];
        if (!filename || document.querySelector('link[href*="' + filename + '"]')) return;
        const nl = document.createElement('link');
        nl.rel = 'stylesheet';
        nl.href = l.href;
        document.head.appendChild(nl);
      });

      // Scripts : externes + inline CKEditor, dans l'ordre du DOM
      const items = [];
      doc.querySelectorAll('head script').forEach(s => {
        const src = s.getAttribute('src') || '';
        const text = s.textContent || '';
        if (src) {
          if (!src.includes('jstoolbar') && !src.toLowerCase().includes('ckeditor') && !src.includes('attachments')) return;
          const filename = src.split('/').pop().split('?')[0];
          if (!filename || document.querySelector('script[src*="' + filename + '"]')) return;
          items.push({ type: 'src', value: s.src });
        } else if (
          text.includes('CKEDITOR_BASEPATH') ||
          text.includes('CKEDITOR.plugins') ||
          text.includes('CKEditor.mentionsConfig') ||
          text.includes('instanceReady') ||
          text.includes('wikiImageMimeTypes')
        ) {
          items.push({ type: 'inline', value: text });
        }
      });

      // Chargement séquentiel pour respecter les dépendances
      for (const item of items) {
        await new Promise(resolve => {
          const ns = document.createElement('script');
          if (item.type === 'src') {
            ns.src = item.value;
            ns.onload = resolve;
            ns.onerror = resolve;
            document.head.appendChild(ns);
          } else {
            ns.textContent = item.value;
            document.head.appendChild(ns);
            document.head.removeChild(ns);
            resolve();
          }
        });
      }
    }

    // ── Chargement de attachments.js si absent (non chargé sur la page parente) ──
    async _ensureAttachmentsJs(doc) {
      if (typeof setupFileDrop === 'function') return;
      const script = [...doc.querySelectorAll('head script[src]')]
        .find(s => (s.getAttribute('src') || '').includes('attachments'));
      if (!script) return;
      const filename = script.src.split('/').pop().split('?')[0];
      if (filename && document.querySelector(`script[src*="${filename}"]`)) return;
      await new Promise(resolve => {
        const s = document.createElement('script');
        s.src = script.src;
        s.onload = resolve;
        s.onerror = resolve;
        document.head.appendChild(s);
      });
    }

    _runInlineScripts(container) {
      container.querySelectorAll('script:not([src])').forEach(old => {
        const s = document.createElement('script');
        s.textContent = old.textContent;
        document.head.appendChild(s);
        document.head.removeChild(s);
      });
    }

    _activateDefaultTab() {
      const activeTab = this.bodyTarget.querySelector('.tabs ul li.selected a, .tabs ul li:first-child a');
      if (!activeTab) return;
      const js = activeTab.getAttribute('href');
      if (js && js.startsWith('javascript:')) {
        try { (0, eval)(js.slice(11)); } catch (_) {}
      }
    }

    _initAutoComplete() {
      if (typeof inlineAutoComplete !== 'function') return;
      this.bodyTarget.querySelectorAll('[data-auto-complete="true"]').forEach(el => {
        inlineAutoComplete(el);
      });
    }

    // ── Refresh de la liste parente (hors panel) ─────────────────
    async _refreshParentList() {
      const tables = document.querySelectorAll('table.issues');
      const table = Array.from(tables).find(t => !t.closest('.issue-panel'));
      const board = document.querySelector('.board-view:not(.issue-panel .board-view)');
      const roadmap = document.querySelector('#roadmap');
      if (!table && !board && !roadmap) return;
      try {
        const res = await fetch(window.location.href, { credentials: 'same-origin' });
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (table) {
          const newTable = doc.querySelector('table.issues');
          if (newTable) table.outerHTML = newTable.outerHTML;
        }
        if (roadmap) {
          const newRoadmap = doc.querySelector('#roadmap');
          if (newRoadmap) { roadmap.replaceWith(newRoadmap); window.asapRoadmapInit?.(); }
        }
        if (board) {
          const newBoard = doc.querySelector('.board-view');
          if (newBoard) board.outerHTML = newBoard.outerHTML;
        }
      } catch (_) {}
    }

    // ── Fix des liens dans le panel ──────────────────────────────
    // - href="#" (boutons Stimulus : quote, réactions…) : Turbo intercepte href="#" dans une
    //   turbo-frame et recharge la frame → panneau blanc. data-turbo="false" désactive l'interception.
    //   preventDefault empêche le scroll-to-top du navigateur ; Stimulus reçoit toujours le click.
    // - data-remote="true" (edit/delete journal) : sans rails-ujs, Turbo navigue la frame vers
    //   l'URL → réponse .js rendue comme HTML → blanc. On remplace par un fetch AJAX + eval.
    // - Autres liens non-issue (wiki, diff, externe…) : ouvrir dans un nouvel onglet.
    _fixPanelLinks() {
      this.bodyTarget.querySelectorAll('a[href]').forEach(a => {
        const href = a.getAttribute('href') || '';
        if (!href) return;

        // href="#" exact (Stimulus, onclick copy links…) : remplacer par javascript:void(0)
        // pour que la barre de statut n'affiche pas l'URL courante avec # en suffixe.
        // Turbo ignore les hrefs javascript: nativement ; pas besoin de data-turbo="false".
        if (href === '#') {
          a.setAttribute('href', 'javascript:void(0)');
          return;
        }

        // Ancres internes "#note-X" : laisser le navigateur gérer nativement
        // (scroll + mise à jour de l'URL). data-turbo="false" empêche Turbo de recharger la frame.
        if (href.startsWith('#')) {
          a.setAttribute('data-turbo', 'false');
          return;
        }

        if (href.startsWith('javascript:') || href.startsWith('data:')) return;

        try {
          const url = new URL(href, window.location.origin);

          // Liens issue : Turbo navigue la frame normalement
          if (/\/issues\/\d+/.test(url.pathname)) return;

          // data-remote="true" : rails-ujs absent → fetch AJAX + eval JS
          if (a.dataset.remote === 'true') {
            a.setAttribute('data-turbo', 'false');
            a.addEventListener('click', (e) => {
              e.preventDefault();
              const method = (a.dataset.method || 'get').toUpperCase();
              const csrf = document.querySelector('meta[name="csrf-token"]');
              const headers = { 'Accept': 'text/javascript, application/javascript', 'X-Requested-With': 'XMLHttpRequest' };
              if (csrf) headers['X-CSRF-Token'] = csrf.getAttribute('content');
              fetch(a.href, { method, credentials: 'same-origin', headers })
                .then(r => r.text())
                .then(js => { try { (0, eval)(js); } catch (_) {} })
                .catch(() => {});
            });
            return;
          }

          // Autres liens non-issue : ouvrir dans un nouvel onglet
          a.setAttribute('target', '_blank');
          if (!a.getAttribute('rel')) a.setAttribute('rel', 'noopener noreferrer');
        } catch (_) {}
      });
    }

    // ── Handlers d'événements globaux ────────────────────────────

    // Field-edit sauvegarde : invalide le cache, rafraîchit la liste.
    // Rechargement du panel uniquement pour la description : textilizable côté serveur
    // requiert @project (absent de l'action update_issue_field), donc rendered_html
    // peut être incomplet. Les autres champs se mettent à jour localement sans problème.
    _handleFieldEditSaved(e) {
      if (!this.element.classList.contains('is-open')) return;
      const issueUrl = this._currentUrl || this.externalTarget.href;
      this._cache.delete(this._panelUrl(issueUrl));
      if (this._variant === 'compact') {
        // The new history line (and the rendered description) without reloading the panel;
        // not while something is being written inside the tabs
        const busy = this.bodyTarget.querySelector('#history .journal form, #history .pc-drop input.token');
        if (e.target?.closest?.('.issue-panel__body') && !busy) this._softRefresh(issueUrl).catch(() => {});
        setTimeout(() => window.asapPanelCompact(this.bodyTarget), 50);
        this._refreshParentList();
        return;
      }
      // The saved value is already displayed: refresh the empty markers
      setTimeout(() => window.asapPanelCompact(this.bodyTarget), 50);
      if (e.target?.closest?.('.issue-panel__body') && e.detail?.field === 'description') {
        if (this._turboMode) {
          this.bodyTarget.setAttribute('src', this._panelUrl(issueUrl));
        } else {
          this._load(issueUrl);
        }
      }
      this._refreshParentList();
    }

    _handleDocClick(e) {
      const isOpen = this.element.classList.contains('is-open');

      // Clic sur sujet d'issue ou bouton nouvelle demande → ouvrir le panel (beta)
      if (document.body.dataset.issuePanelBeta === 'true' &&
          !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        const issueLink = e.target.closest('table.issues td.subject a, #roadmap td.subject a');
        if (issueLink && !issueLink.closest('.issue-panel')) {
          e.preventDefault();
          this.open(issueLink.href);
          return;
        }
        const newLink = e.target.closest('a.new-issue');
        if (newLink && !newLink.closest('.issue-panel')) {
          e.preventDefault();
          this.open(newLink.href);
          return;
        }
      }

      if (!isOpen) return;
      const inBody = e.target.closest('.issue-panel__body');

      // Prévisualisation jstoolbar dans le panel
      const tab = inBody ? e.target.closest('div.jstTabs a.tab-preview') : null;
      if (tab) {
        const previewUrl = tab.getAttribute('data-url');
        if (!previewUrl) return;
        const jstBlock = tab.closest('.jstBlock');
        if (!jstBlock) return;
        const wikiEdit = jstBlock.querySelector('.wiki-edit');
        const text = wikiEdit ? encodeURIComponent(wikiEdit.value) : '';
        const csrf = document.querySelector('meta[name="csrf-token"]');
        fetch(previewUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-CSRF-Token': csrf ? csrf.getAttribute('content') : ''
          },
          body: 'text=' + text
        }).then(r => r.text()).then(html => {
          const preview = jstBlock.querySelector('.wiki-preview');
          if (preview) preview.innerHTML = html;
        });
        return;
      }

      // Prev/next navigation dans le panel — en mode turbo, Turbo gère le clic automatiquement
      if (!this._turboMode && inBody && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        const link = e.target.closest('.next-prev-links a');
        if (link && link.href) {
          e.preventDefault();
          this.externalTarget.href = link.href;
          this.bodyTarget.innerHTML = '<div class="issue-panel__loading">Chargement…</div>';
          this._load(link.href);
        }
      }
    }

    // Shows the chosen tags at once: rendering the panel takes a moment on the server
    _previewTags(form) {
      const editor = form.closest('#edit-tags-form');
      const data = editor?.parentElement.querySelector('#tags-data');
      if (!data) return () => {};
      const pending = document.createElement('div');
      pending.className = 'pc-tags-pending';
      [...form.querySelectorAll('select option:checked')].forEach(option => {
        const chip = document.createElement('span');
        chip.textContent = option.textContent;
        pending.appendChild(chip);
      });
      editor.style.display = 'none';
      data.style.display = 'none';
      editor.after(pending);
      return () => { pending.remove(); editor.style.display = 'block'; };
    }

    _replaceTags(doc) {
      const selector = '.details.pc .attributes-grid > .tags.attribute';
      const current = this.bodyTarget.querySelector(selector);
      const fresh = doc.querySelector(selector);
      if (!current || !fresh) return;
      if (window.jQuery) {
        // drop the old widget with its floating list
        window.jQuery(current).find('select').each(function () {
          if (window.jQuery(this).data('select2')) window.jQuery(this).select2('destroy');
        });
      }
      const node = document.importNode(fresh, true);
      current.replaceWith(node);
      this._runInlineScripts(node);
      node.querySelectorAll('form').forEach(f => f.setAttribute('data-turbo', 'false'));
    }

    async _submitInPlace(form, formData, headers, issueUrl) {
      const isTags = !!form.closest('#edit-tags-form');
      // Without it Redmine redirects to the full page: one useless render before ours
      if (!formData.get('back_url')) formData.set('back_url', this._panelUrl(issueUrl));
      const restore = isTags ? this._previewTags(form) : () => {};
      const buttons = [...form.querySelectorAll('input[type="submit"], button[type="submit"]')];
      const release = () => {
        form.style.opacity = '';
        // rails-ujs disables the button until the next page load, which does not happen here
        setTimeout(() => buttons.forEach(b => {
          b.disabled = false;
          if (b.dataset.ujsEnableWith) b.value = b.dataset.ujsEnableWith;
        }), 0);
      };
      form.querySelector('.pc-form-error')?.remove();
      const fail = (message) => {
        restore();
        const box = document.createElement('div');
        box.className = 'pc-form-error';
        box.textContent = message;
        form.prepend(box);
        release();
      };
      try {
        const res = await fetch(form.action, { method: 'POST', body: formData, credentials: 'same-origin', headers });
        let doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        // A refused update renders the edit form (status 200): keep what was typed
        const problem = doc.querySelector('#errorExplanation, .conflict');
        if (!res.ok || problem) {
          const detail = problem?.querySelector('li')?.textContent || problem?.firstChild?.textContent;
          return fail((detail || `Erreur ${res.status}`).trim());
        }
        this._cache.clear();
        const note = form.closest('.add-note-section');
        if (note) this._resetComposer(note);
        if (isTags) {
          // the panel may not come back with the redirect: fetch it then
          if (!doc.querySelector('#history')) {
            const again = await fetch(this._panelUrl(issueUrl), { credentials: 'same-origin' });
            doc = new DOMParser().parseFromString(await again.text(), 'text/html');
          }
          this._replaceTags(doc);
        }
        const added = await this._softRefresh(issueUrl, doc);
        release();
        if (note && added) {
          added.classList.remove('pc-grouped', 'pc-off');
          added.classList.add('pc-new');
          added.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        this._refreshParentList();
      } catch (_) {
        fail('Erreur réseau : rien n\'a été envoyé.');
      }
    }

    _resetComposer(note) {
      const area = note.querySelector('textarea[name="issue[notes]"]');
      const editor = area && window.CKEDITOR?.instances?.[area.id];
      if (editor) editor.setData('', { callback: () => editor.resetDirty() });
      if (area) area.value = '';
      note.querySelectorAll('.attachments_fields').forEach(f => { f.innerHTML = ''; });
      note.querySelectorAll('input[type="checkbox"]').forEach(c => { c.checked = false; });
      note.pcClose?.();
    }

    // Replaces the tabs block (activity, files, relations, counters) and the rendered description,
    // keeping the current tab and scroll position. Returns the journal that appeared, if any.
    async _softRefresh(issueUrl, doc = null) {
      if (!doc?.querySelector('#history')) {
        const res = await fetch(this._panelUrl(issueUrl), { credentials: 'same-origin' });
        if (!res.ok) return null;
        doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      }
      const body = this.bodyTarget;
      const current = body.querySelector('#history');
      const fresh = doc.querySelector('#history');
      if (!current || !fresh) return null;

      const known = new Set([...current.querySelectorAll('#tab-content-history > .journal')].map(j => j.id));
      const selected = current.querySelector('.tabs a.selected')?.id;
      const scroll = body.scrollTop;

      const node = document.importNode(fresh, true);
      current.replaceWith(node);
      this._runInlineScripts(node);
      if (selected) node.querySelector(`#${selected}`)?.click();

      // The forms must carry the new version, or the next submit reports a conflict
      ['issue[lock_version]', 'last_journal_id'].forEach(name => {
        const value = doc.querySelector(`input[name="${name}"]`)?.value;
        if (value !== undefined) body.querySelectorAll(`input[name="${name}"]`).forEach(i => { i.value = value; });
      });
      // The save request answers with bare text: take the full rendering (avatar, icon, colours)
      body.querySelectorAll('.details.pc [data-field-edit-field-value]').forEach(field => {
        const name = field.dataset.fieldEditFieldValue;
        if (name === 'description' || field.classList.contains('field-edit--active') || field.closest('#history')) return;
        const shown = field.querySelector('[data-field-edit-target="display"]');
        const rendered = doc.querySelector(`.details.pc [data-field-edit-field-value="${name}"] [data-field-edit-target="display"]`);
        if (!shown || !rendered) return;
        shown.innerHTML = rendered.innerHTML;
        const style = rendered.getAttribute('style');
        if (style) shown.setAttribute('style', style); else shown.removeAttribute('style');
      });

      const text = '.details.pc > .description [data-field-edit-target="display"]';
      const description = body.querySelector(text);
      if (description && doc.querySelector(text)) description.innerHTML = doc.querySelector(text).innerHTML;

      this._fixPanelLinks();
      window.asapPanelCompact(body);
      if (typeof setupFileDrop === 'function') setupFileDrop();
      this._initAutoComplete();
      body.scrollTop = scroll;
      return [...node.querySelectorAll('#tab-content-history > .journal')].find(j => !known.has(j.id)) || null;
    }

    _showFormError(form, problem) {
      form.querySelector('.pc-form-error')?.remove();
      const box = document.createElement('div');
      box.className = 'pc-form-error';
      const lines = [...problem.querySelectorAll('li')].map(li => li.textContent.trim());
      box.textContent = lines.join(' - ') || problem.textContent.trim();
      form.prepend(box);
      box.scrollIntoView({ block: 'nearest' });
      // rails-ujs disables the button until the next page load, which does not happen here
      setTimeout(() => form.querySelectorAll('input[type="submit"], button[type="submit"]').forEach(b => {
        b.disabled = false;
        if (b.dataset.ujsEnableWith) b.value = b.dataset.ujsEnableWith;
      }), 0);
    }

    _handleDocSubmit(e) {
      if (!this.element.classList.contains('is-open')) return;
      if (!e.target.closest('.issue-panel__body')) return;
      e.preventDefault();

      const form = e.target;
      const issueUrl = this._currentUrl || this.externalTarget.href;

      // Synchroniser les instances CKEditor du panel vers leurs textarea
      if (window.CKEDITOR) {
        for (const id in CKEDITOR.instances) {
          const inst = CKEDITOR.instances[id];
          if (form.contains(document.getElementById(id))) inst.updateElement();
        }
      }

      const csrf = document.querySelector('meta[name="csrf-token"]');
      const headers = csrf ? { 'X-CSRF-Token': csrf.getAttribute('content') } : {};
      const formData = new FormData(form, e.submitter);

      form.style.opacity = '0.5';

      // Comment and file upload: only what changed is refreshed
      if (this._variant === 'compact' && (form.matches('.issue-add-note-form, .pc-drop') || form.closest('#edit-tags-form'))) {
        this._submitInPlace(form, formData, headers, issueUrl);
        return;
      }

      fetch(form.action, {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
        headers
      }).then(async res => {
        form.style.opacity = '';
        // A refused creation or update answers 200 with the form again: reloading would lose what was typed
        if (res.ok && form.id === 'issue-form') {
          const answer = new DOMParser().parseFromString(await res.clone().text(), 'text/html');
          const problem = answer.querySelector('#errorExplanation, .conflict');
          if (problem) return this._showFormError(form, problem);
        }
        if (res.ok) {
          if (form.id === 'issue-form') window.dispatchEvent(new CustomEvent('asap:issue-panel-saved'));
          this._cache.delete(issueUrl);
          this._cache.delete(res.url);
          const destPath = new URL(res.url).pathname;
          const destUrl = /\/issues\/(new|\d+)/.test(destPath) ? res.url : issueUrl;
          this._currentUrl = destUrl;
          this.externalTarget.href = destUrl;
          this.bodyTarget.innerHTML = '<div class="issue-panel__loading">Chargement…</div>';
          const addPanel = (u) => u.includes('panel=') ? u : u + (u.includes('?') ? '&' : '?') + 'panel=1';
          if (this._turboMode) {
            this.bodyTarget.setAttribute('src', addPanel(destUrl));
          } else {
            this._load(destUrl);
          }
          this._refreshParentList();
        } else {
          this.bodyTarget.innerHTML = '<p style="padding:2rem;color:#ef4444;">Erreur (' + res.status + ')</p>';
        }
      }).catch(() => {
        this.bodyTarget.style.opacity = '';
        this.bodyTarget.innerHTML = '<p style="padding:2rem;color:#ef4444;">Erreur réseau</p>';
      });
    }
  });
})();
