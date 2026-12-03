(async function () {
  while (typeof Stimulus === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const { Controller } = await import('@hotwired/stimulus');

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // Switch between the graphical view and the classic lists; the choice is a user preference
  Stimulus.register('relation-view', class extends Controller {
    static values = { issueId: Number }

    show(e) {
      const button = e.currentTarget;
      if (button.classList.contains('is-active')) return;
      const list = button.dataset.mode === 'list';
      this.element.querySelectorAll('.rview-switch button').forEach(b => {
        b.classList.toggle('is-active', b === button);
        b.setAttribute('aria-pressed', b === button);
      });
      this.element.querySelector('.rview-map').hidden = list;
      this.element.querySelector('.rview-list').hidden = !list;
      this._savePreference(list);
      // Links may have changed in the other view: reload the one being displayed
      if (list) this._refreshList(); else this._refreshMap();
    }

    _savePreference(list) {
      window.IssuePanel?.invalidateCache?.();
      fetch('/user/pref', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
        body: JSON.stringify({ key: 'relation_list_view', value: list ? '1' : '0' })
      });
    }

    async _refreshMap() {
      const res = await fetch(`/issues/${this.issueIdValue}/relation_map`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      const map = this.element.querySelector('.rview-map > .rmap');
      if (res.ok && map) map.outerHTML = await res.text();
    }

    async _refreshList() {
      const res = await fetch(`/issues/${this.issueIdValue}?panel=1&pview=compact`, { credentials: 'same-origin' });
      if (!res.ok) return;
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      ['#relations', '#issue_tree'].forEach(selector => {
        const fresh = doc.querySelector(`.rview-list ${selector}`);
        const current = this.element.querySelector(`.rview-list ${selector}`);
        if (fresh && current) current.innerHTML = fresh.innerHTML;
      });
      window.IssuePanel?.fixLinks?.();
    }
  });

  Stimulus.register('relation-map', class extends Controller {
    static values = { url: String, issueId: Number, searchUrl: String, parentSearchUrl: String }

    connect() {
      this._onOutsideClick = (e) => this._closeAdders(e.target.closest?.('.rmap-adder'));
      document.addEventListener('click', this._onOutsideClick);
      this._markTab();
      // A link change touches the issue: keep the note form in step to avoid a false edit conflict
      const { lockVersion, lastJournalId } = this.element.dataset;
      this._syncLock({ lock_version: lockVersion || null, last_journal_id: lastJournalId || null });
    }
    disconnect() {
      clearTimeout(this._timer);
      document.removeEventListener('click', this._onOutsideClick);
    }

    // Red dot on the "Relations" tab when the issue is blocked
    _markTab() {
      document.getElementById('tab-panel_relations')?.classList.toggle('rmap-tab-blocked', this.element.dataset.blocked === '1');
    }

    open(e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || !window.IssuePanel || !this.element.closest('.issue-panel')) return;
      e.preventDefault();
      e.stopPropagation();
      window.IssuePanel.open(e.currentTarget.href);
    }

    openAdder(e) {
      const adder = e.currentTarget.closest('.rmap-adder');
      this._closeAdders();
      adder.querySelector('.rmap-adder__form').hidden = false;
      adder.querySelector('.rmap-adder__search').focus();
    }

    _closeAdders(except) {
      this.element.querySelectorAll('.rmap-adder').forEach(a => {
        if (a !== except) a.querySelector('.rmap-adder__form').hidden = true;
      });
    }

    pickType(e) {
      const adder = e.currentTarget.closest('.rmap-adder');
      adder.querySelectorAll('.rmap-adder__types button').forEach(b => b.classList.toggle('is-active', b === e.currentTarget));
      adder.querySelector('.rmap-adder__type').value = e.currentTarget.dataset.type;
      adder.querySelector('.rmap-adder__search').focus();
    }

    search(e) {
      const input = e.currentTarget;
      const adder = input.closest('.rmap-adder');
      const list = adder.querySelector('.rmap-adder__results');
      clearTimeout(this._timer);
      const term = input.value.trim();
      if (!term) { list.innerHTML = ''; return; }
      this._timer = setTimeout(async () => {
        const base = adder.dataset.mode === 'parent' ? this.parentSearchUrlValue : this.searchUrlValue;
        const url = new URL(base, window.location.origin);
        url.searchParams.set('term', term);
        const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!res.ok || input.value.trim() !== term) return;
        const items = await res.json();
        list.innerHTML = items.slice(0, 8)
          .map(i => `<li><button type="button" data-id="${Number(i.id)}" data-action="click->relation-map#pick">${esc(i.label)}</button></li>`)
          .join('') || '<li class="rmap-adder__none">-</li>';
      }, 200);
    }

    searchKey(e) {
      const adder = e.currentTarget.closest('.rmap-adder');
      if (e.key === 'Enter') {
        e.preventDefault();
        adder.querySelector('.rmap-adder__results button')?.click();
      } else if (e.key === 'Escape') {
        // Closes the search only, not the whole panel
        e.stopPropagation();
        this._closeAdders();
      }
    }

    pick(e) {
      const adder = e.currentTarget.closest('.rmap-adder');
      const id = e.currentTarget.dataset.id;
      if (adder.dataset.mode === 'parent') return this._setParent(id);
      const body = { relation_type: adder.querySelector('.rmap-adder__type').value, issue_to_id: id };
      return this._request(this.urlValue, 'POST', body);
    }

    remove(e) {
      return this._request(`${this.urlValue}/${e.currentTarget.dataset.relationId}`, 'DELETE');
    }

    removeParent() { return this._setParent(''); }

    async _setParent(id) {
      const res = await fetch(`/issues/${this.issueIdValue}/field`, this._options('PATCH', { field: 'parent_issue_id', value: id }));
      if (!res.ok) return this._error(res);
      const data = await res.json().catch(() => ({}));
      this._syncLock(data);
      await this._request(this.urlValue, 'GET');
    }

    async _request(url, method, body) {
      const res = await fetch(url, this._options(method, body));
      if (!res.ok) return this._error(res);
      const html = await res.text();
      if (method !== 'GET') window.IssuePanel?.invalidateCache?.();
      this.element.outerHTML = html;
    }

    _options(method, body) {
      return {
        method,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Accept': method === 'PATCH' ? 'application/json' : 'text/html',
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
        },
        body: body ? JSON.stringify(body) : undefined
      };
    }

    _syncLock(data) {
      if (data.lock_version != null) {
        document.querySelectorAll('input[name="issue[lock_version]"]').forEach(el => { el.value = data.lock_version; });
      }
      if (data.last_journal_id != null) {
        document.querySelectorAll('input[name="last_journal_id"]').forEach(el => { el.value = data.last_journal_id; });
      }
    }

    async _error(res) {
      const data = await res.json().catch(() => ({}));
      const box = this.element.querySelector('.rmap__error');
      box.textContent = data.errors?.join(', ') || data.error || `Erreur ${res.status}`;
      box.hidden = false;
    }
  });
})();
