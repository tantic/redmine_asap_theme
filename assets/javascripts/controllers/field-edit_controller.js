(async function () {
  while (typeof Stimulus === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const { Controller } = await import('@hotwired/stimulus');

  // Tracker badge of the side panel: the fields depend on the tracker, so the panel is reloaded
  Stimulus.register("tracker-switch", class extends Controller {
    static targets = ["select"]
    static values = { issueId: Number, lost: String, refused: String }

    async change() {
      const select = this.selectTarget;
      const value = select.value;
      const previous = [...select.options].find(o => o.defaultSelected)?.value;
      const lost = select.selectedOptions[0]?.dataset.lost;
      if (lost && !confirm(`${this.lostValue}\n${lost}`)) { select.value = previous; return; }

      select.disabled = true;
      try {
        const response = await fetch(`/issues/${this.issueIdValue}/field`, {
          method: 'PATCH',
          headers: {
            'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '',
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ field: 'tracker_id', value })
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
          // Lists, board or calendar behind the panel
          window.dispatchEvent(new CustomEvent('field-edit:saved', { detail: { issueId: this.issueIdValue, field: 'tracker_id', value } }));
          if (window.IssuePanel) window.IssuePanel.reload();
          else window.location.reload();
          return;
        }
        select.value = previous;
        const errors = data.errors?.join(', ') || `Erreur ${response.status}`;
        // Typically a field the new tracker requires: the full form lets the user fill it
        if (response.status === 422 && window.IssuePanel) {
          if (confirm(`${errors}\n\n${this.refusedValue}`)) window.IssuePanel.open(`/issues/${this.issueIdValue}/edit?issue[tracker_id]=${value}`);
        } else {
          alert(errors);
        }
      } catch (_) {
        select.value = previous;
        alert('Erreur de connexion.');
      } finally {
        select.disabled = false;
      }
    }
  });

  // Safety net for long texts: what is typed is kept in the browser until the server has it
  const DRAFT_PREFIX = 'asap_draft:';
  const DRAFT_DAYS = 7;
  const sameText = (a, b) => String(a ?? '').replace(/\r\n/g, '\n') === String(b ?? '').replace(/\r\n/g, '\n');

  Stimulus.register("field-edit", class extends Controller {
    static targets = ["display", "editor", "input"]
    static values = {
      issueId: Number,
      field:   String,
      user:    String,  // owner of the local draft: browsers can be shared
      type:    String,  // "text" | "select" | "textarea" | "date" — optionnel
      url:     String   // override endpoint, defaults to /issues/:id/field
    }

    connect() {
      this._ckFixed = false;
      this._pendingAttachments = []; // { token, filename } à inclure au save
      if (this.hasInputTarget) {
        const v = this.inputTarget.dataset.ckValue;
        this._initialValue = v !== undefined ? v : this.inputTarget.value;
      }
      if (this.typeValue === 'textarea') this._setupTextareaFiledrop();
      if (this._isLongText()) this._setupDraft();

      // Submitting another form (notes / "Enregistrer" at the bottom of the issue) while this
      // field is being edited would silently drop the edit: save it first, then submit.
      this._onFormSubmit = async (e) => {
        if (this._resubmitting || e.target.closest?.('[data-controller~="field-edit"]') === this.element) return;
        if (!this.element.classList.contains('field-edit--active') || !this._isDirty()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const form = e.target;
        const submitter = e.submitter;
        await this.save();
        if (this.element.classList.contains('field-edit--active')) return; // save failed: stay on the edit
        this._resubmitting = true;
        try { form.requestSubmit(submitter && form.contains(submitter) ? submitter : undefined); }
        finally { this._resubmitting = false; }
      };
      document.addEventListener('submit', this._onFormSubmit, true);
    }

    disconnect() {
      this._keepDraft(); // the panel may be switching to another issue
      clearInterval(this._draftTimer);
      window.removeEventListener('beforeunload', this._onBeforeUnload);
      document.removeEventListener('submit', this._onFormSubmit, true);
      this._disarmAutoSave();
    }

    _autoSaves() {
      return !!this.element.closest('.issue-panel--compact');
    }

    // No save button: a click or a focus anywhere else saves what changed, Escape gives up
    _armAutoSave() {
      this._disarmAutoSave();
      // Lists opened by the editor live outside the element
      const popups = '.cke_dialog, .cke_dialog_background_cover, .cke_panel, .cke_menu_panel, .ui-autocomplete, .ui-datepicker, .tribute-container, .select2-container, .select2-dropdown';
      // In a long text only the editor itself and its buttons are "inside": the title, the hint line
      // and the blank space around them are where users click to leave
      const editing = '.jstBlock, .cke, button, input, select, textarea, a, label';
      const inside = (target) => this.element.contains(target) &&
        (!this._isLongText() || !!target.closest(editing));
      const outside = (target) => target instanceof Element && !inside(target) && !target.closest(popups);
      this._onOutsidePointer = (e) => { if (outside(e.target)) this._commit(); };
      this._onFocusOut = (e) => { if (e.relatedTarget && outside(e.relatedTarget)) this._commit(); };
      this._onEscape = (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation(); // the panel must stay open
        this.cancel(e);
      };
      document.addEventListener('pointerdown', this._onOutsidePointer, true);
      this.element.addEventListener('focusout', this._onFocusOut);
      this.element.addEventListener('keydown', this._onEscape);
    }

    _disarmAutoSave() {
      if (!this._onOutsidePointer) return;
      document.removeEventListener('pointerdown', this._onOutsidePointer, true);
      this.element.removeEventListener('focusout', this._onFocusOut);
      this.element.removeEventListener('keydown', this._onEscape);
      this._onOutsidePointer = null;
    }

    _commit() {
      if (!this.element.classList.contains('field-edit--active')) return;
      // A half typed date or number reads as empty: leaving it must not erase the value
      if (this.inputTarget.validity?.badInput) this.cancel();
      else if (this._isDirty()) this.save();
      else this.cancel();
    }

    _isDirty() {
      if (!this.hasInputTarget || this._originalValue === undefined) return false;
      const input = this.inputTarget;
      const ck = window.CKEDITOR?.instances?.[input.id];
      // CKEditor rewrites the HTML it is given: compare with its own version, not the stored one
      if (ck) return this._ckBaseline !== undefined && ck.getData() !== this._ckBaseline;
      // a textarea turns the CRLF line ends Redmine stores into LF: not a change
      return !sameText(input.value, this._originalValue);
    }

    // Redmine and the CKEditor plugin warn on leaving the page when a text area was changed:
    // what was saved here, or deliberately discarded, must not trigger that
    _forgetUnsavedMarks() {
      if (!this._isLongText()) return;
      window.jQuery?.(this.inputTarget).removeData('changed');
      window.CKEDITOR?.instances?.[this.inputTarget.id]?.resetDirty?.();
    }

    _isLongText() {
      return this.hasInputTarget && this.inputTarget.tagName === 'TEXTAREA';
    }

    _labels() {
      const data = this.element.querySelector('.pc-desc-actions')?.dataset || {};
      return {
        discard: data.discard || 'Abandonner les modifications non enregistrées ?',
        found: data.draftFound || 'Un texte non enregistré a été retrouvé (DATE).',
        changed: data.draftChanged || 'Attention : le texte a été modifié depuis.',
        restore: data.draftRestore || 'Reprendre',
        remove: data.draftRemove || 'Supprimer'
      };
    }

    _draftKey() {
      return `${DRAFT_PREFIX}${this.userValue}:${this.issueIdValue}:${this.fieldValue}`;
    }

    _currentText() {
      return window.CKEDITOR?.instances?.[this.inputTarget.id]?.getData() ?? this.inputTarget.value;
    }

    _keepDraft() {
      if (!this._isLongText() || !this.element.classList.contains('field-edit--active')) return;
      // storage may be full or forbidden: the edit itself must go on
      try {
        if (this._isDirty()) {
          localStorage.setItem(this._draftKey(), JSON.stringify({ text: this._currentText(), base: this._originalValue, at: Date.now() }));
        } else {
          localStorage.removeItem(this._draftKey());
        }
      } catch (_) {}
    }

    _readDraft() {
      try {
        const draft = JSON.parse(localStorage.getItem(this._draftKey()));
        if (draft && Date.now() - draft.at < DRAFT_DAYS * 86400000) return draft;
        if (draft) this._clearDraft();
      } catch (_) {}
      return null;
    }

    _clearDraft() {
      if (!this._isLongText()) return;
      try { localStorage.removeItem(this._draftKey()); } catch (_) {}
      this.element.querySelector('.pc-draft')?.remove();
    }

    _setupDraft() {
      // typing, toolbar buttons and pasted images all end up in the textarea
      this.element.addEventListener('input', () => this._keepDraft());
      this.element.addEventListener('keyup', () => this._keepDraft());
      this.element.addEventListener('click', () => setTimeout(() => this._keepDraft(), 0));
      this._onBeforeUnload = (e) => {
        if (!this.element.isConnected || !this.element.classList.contains('field-edit--active') || !this._isDirty()) return;
        this._keepDraft();
        e.preventDefault();
        e.returnValue = '';
      };
      window.addEventListener('beforeunload', this._onBeforeUnload);
      // once the page script has filled the textarea
      setTimeout(() => this._offerDraft(), 0);
    }

    _offerDraft() {
      const draft = this._readDraft();
      if (!draft || !this.element.isConnected) return;
      const stored = this.inputTarget.dataset.ckValue ?? this.inputTarget.value;
      if (sameText(draft.text, stored)) return this._clearDraft();

      const labels = this._labels();
      const when = new Date(draft.at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'short', timeStyle: 'short' });
      const box = document.createElement('div');
      box.className = 'pc-draft';
      const text = document.createElement('span');
      text.textContent = labels.found.replace('DATE', when) + (sameText(draft.base, stored) ? '' : ` ${labels.changed}`);
      const button = (label, action) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
        b.addEventListener('click', action);
        return b;
      };
      box.append(text,
        button(labels.restore, () => this._restoreDraft(draft)),
        button(labels.remove, () => { if (window.confirm(labels.discard)) this._clearDraft(); }));
      this.element.querySelector('.pc-draft')?.remove();
      this.displayTarget.before(box);
    }

    _restoreDraft(draft) {
      this.element.querySelector('.pc-draft')?.remove();
      if (window.CKEDITOR && (window._issuePanelCkConfigs?.[this.inputTarget.id] !== undefined || window.CKEDITOR.instances[this.inputTarget.id])) {
        this._restoring = draft.text;
        this.edit();
      } else {
        this.edit();
        this.inputTarget.value = draft.text;
        this._keepDraft();
      }
    }

    _setupTextareaFiledrop() {
      const editor = this.editorTarget;
      editor.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        editor.classList.add('fileover');
      });
      editor.addEventListener('dragleave', () => editor.classList.remove('fileover'));
      editor.addEventListener('drop', async (e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        e.stopPropagation();
        editor.classList.remove('fileover');
        for (const file of e.dataTransfer.files) {
          if (!file.type.startsWith('image/')) continue;
          await this._uploadAndInsert(file);
        }
      });
      editor.addEventListener('paste', async (e) => {
        const clipboardData = e.clipboardData;
        if (!clipboardData) return;
        // Si du texte brut est présent → laisser le comportement natif du textarea
        if (clipboardData.types.some(t => /^text\/plain$/.test(t))) return;
        const images = [...clipboardData.files].filter(f => f.type.startsWith('image/'));
        if (!images.length) return;
        e.preventDefault();
        for (const file of images) {
          const d = new Date();
          const filename = 'clipboard-'
            + d.getFullYear()
            + String(d.getMonth() + 1).padStart(2, '0')
            + String(d.getDate()).padStart(2, '0')
            + String(d.getHours()).padStart(2, '0')
            + String(d.getMinutes()).padStart(2, '0')
            + '-' + Math.random().toString(36).slice(2, 7)
            + '.' + (file.name.split('.').pop() || 'png');
          await this._uploadAndInsert(new File([file], filename, { type: file.type }));
        }
      });
    }

    async _uploadAndInsert(file) {
      const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
      // Utiliser /uploads.js (pas .json) : format js n'est pas "api_request?" donc la
      // session est utilisée pour l'auth au lieu de nécessiter une clé API.
      const attachmentId = Date.now();
      const uploadUrl = `/uploads.js?attachment_id=${attachmentId}` +
        `&filename=${encodeURIComponent(file.name)}&content_type=${encodeURIComponent(file.type)}`;
      try {
        const res = await fetch(uploadUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/octet-stream' },
          body: file
        });
        if (!res.ok) return;
        const jsText = await res.text();
        // La réponse JS contient : fileSpan.find('input.token').val('TOKEN');
        const match = jsText.match(/\.val\('([^']+)'\)/);
        if (!match) return; // upload échoué (alerte dans la réponse JS)
        const token = match[1];

        this._pendingAttachments.push({ token, filename: file.name });

        const markup = this._imageMarkup(file.name);
        if (!markup) return;
        const textarea = this.inputTarget;
        const pos = textarea.selectionStart ?? textarea.value.length;
        const before = textarea.value.substring(0, pos);
        const after = textarea.value.substring(pos);
        const needsNewlineBefore = before.length > 0 && !before.endsWith('\n');
        const needsNewlineAfter = after.length > 0 && !after.startsWith('\n');
        textarea.value = before + (needsNewlineBefore ? '\n' : '') + markup + (needsNewlineAfter ? '\n' : '') + after;
      } catch (_) {}
    }

    _imageMarkup(filename) {
      const sanitized = filename.replace(/[\/\?\%\*\:\|\"\'<>\n\r]+/g, '_');
      const encoded = encodeURIComponent(sanitized).replace(/[!()]/g, c => '%' + c.charCodeAt(0).toString(16));
      switch (document.body.getAttribute('data-text-formatting')) {
        case 'textile':     return `!${encoded}!`;
        case 'common_mark': return `![](${encoded})`;
        default:            return '';
      }
    }

    _initCkEditor(input, valueToSet, cfg) {
      // Détruire l'instance existante si présente (ex: init cassée dans container caché)
      if (window.CKEDITOR?.instances?.[input.id]) {
        try { CKEDITOR.instances[input.id].destroy(true); } catch (e) {}
        delete CKEDITOR.instances[input.id];
      }
      requestAnimationFrame(() => {
        const inst = CKEDITOR.replace(input.id, cfg);
        if (inst) {
          this._ckBaseline = undefined;
          inst.on('instanceReady', () => {
            inst.setData(valueToSet, { callback: () => {
              this._ckBaseline = inst.getData();
              const restored = this._restoring;
              this._restoring = undefined;
              if (restored !== undefined) inst.setData(restored);
            } });
            inst.focus();
          });
          inst.on('key', (e) => {
            if (!this._autoSaves()) return;
            if (e.data.keyCode === CKEDITOR.CTRL + 13) { e.cancel(); this.save(); }
            else if (e.data.keyCode === 27) { e.cancel(); this.cancel(true); }
          });
          inst.on('change', () => this._keepDraft());
          // CKEditor does not report every change (spell checker, drag and drop, some inputs)
          clearInterval(this._draftTimer);
          this._draftTimer = setInterval(() => this._keepDraft(), 1000);
        }
      });
    }

    // Double click on a rich text: links, images and boxes keep their own behaviour
    editFromText(event) {
      if (event.target.closest('a, img, input, button, summary')) return;
      window.getSelection()?.removeAllRanges();
      this.edit(event);
    }

    edit(event) {
      // Ne pas activer l'édition si le clic vient d'un lien (ex: hiérarchie parente)
      if (event?.target.closest('a')) return;
      // already editing: a new call would put the stored value back over what is being typed
      if (this.element.classList.contains('field-edit--active')) return;
      this.element.querySelector('.pc-draft')?.remove();
      this.element.classList.add('field-edit--active');
      // armed after the current click, which would otherwise count as "elsewhere"
      if (this._autoSaves()) setTimeout(() => this._armAutoSave(), 0);
      this.displayTarget.classList.add('hidden!');
      this.editorTarget.classList.remove('hidden!');
      const input = this.inputTarget;
      // Lire la valeur courante au clic, pas celle stockée au connect() : en mode turbo
      // le script qui initialise textarea.value / dataset.ckValue tourne après Stimulus.
      if (this._originalValue === undefined) {
        const freshV = input.dataset.ckValue;
        this._originalValue = freshV !== undefined ? freshV : input.value;
      }
      const ckInstance = window.CKEDITOR?.instances?.[input.id];
      const capturedVal = window._issuePanelCkValues?.[input.id];

      if (window.CKEDITOR && window._issuePanelCkConfigs?.[input.id] !== undefined) {
        // Cas panel : CKEditor.replace a été intercepté au chargement, init on-demand.
        const cfg = window._issuePanelCkConfigs[input.id];
        const valueToSet = capturedVal !== undefined ? capturedVal : this._originalValue;
        this._initCkEditor(input, valueToSet, cfg);
      } else if (ckInstance) {
        if (this._ckFixed) {
          // Instance déjà correctement initialisée (container visible) : juste focus.
          ckInstance.focus();
        } else {
          // Page normale : CKEditor s'est initialisé dans le container caché → réinitialiser.
          this._ckFixed = true;
          const liveCkValue = input.dataset.ckValue;
          const valueToSet = liveCkValue !== undefined ? liveCkValue : (this._initialValue !== undefined ? this._initialValue : input.value);
          const cfg = { ...ckInstance.config };
          this._initCkEditor(input, valueToSet, cfg);
        }
      } else {
        // Forcer la valeur courante dans le champ (évite l'affichage d'une ancienne valeur)
        if (input.tagName === 'INPUT' || input.tagName === 'TEXTAREA') {
          input.value = this._originalValue;
          input.focus();
          try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
        } else {
          input.focus();
        }
      }
    }

    // With an argument, the user asked for it (button, Escape): typed text is not thrown away silently
    cancel(byUser) {
      if (byUser && this._isLongText() && this.element.classList.contains('field-edit--active')) {
        if (this._isDirty() && !window.confirm(this._labels().discard)) return;
        this._clearDraft();
      }
      this._disarmAutoSave();
      clearInterval(this._draftTimer);
      const input = this.inputTarget;
      if (this._originalValue !== undefined) {
        const ckInstance = window.CKEDITOR?.instances?.[input.id];
        if (ckInstance) {
          if (window._issuePanelCkConfigs?.[input.id] !== undefined) {
            // Panel : détruire l'instance créée à la demande
            try { ckInstance.destroy(true); } catch (e) {}
            delete CKEDITOR.instances[input.id];
            input.value = this._originalValue;
          } else {
            ckInstance.setData(this._originalValue, { callback: () => this._forgetUnsavedMarks() });
          }
        } else {
          input.value = this._originalValue;
        }
        this._originalValue = undefined;
        this._pendingAttachments = [];
      }
      this._forgetUnsavedMarks();
      this.element.classList.remove('field-edit--active');
      this.editorTarget.classList.add('hidden!');
      this.displayTarget.classList.remove('hidden!');
    }

    async save() {
      // blur, change and outside click may all ask for the same save
      if (this._saving) return this._saving;
      this._setSaving(true);
      this._saving = this._save().finally(() => {
        this._saving = null;
        this._setSaving(false);
      });
      return this._saving;
    }

    // Shown at once: the server may take a few seconds, the click must visibly do something.
    // The typed content stays on screen, frozen (it is not rendered before the server filtered it).
    _setSaving(on) {
      if (!this._autoSaves()) return;
      this.element.classList.toggle('pc-saving', on);
      const editor = this.hasInputTarget && window.CKEDITOR?.instances?.[this.inputTarget.id];
      if (editor?.status === 'ready') editor.setReadOnly(on);
    }

    async _save() {
      this._keepDraft(); // in case the request never comes back
      const input = this.inputTarget;
      // Lire la valeur depuis CKEditor si disponible, sinon depuis le textarea
      const ckInstance = window.CKEDITOR?.instances?.[input.id];
      const value = ckInstance ? ckInstance.getData() : input.value;

      try {
        const url = this.hasUrlValue ? this.urlValue : `/issues/${this.issueIdValue}/field`;
        const response = await fetch(url, {
          method: 'PATCH',
          headers: {
            'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({
            field: this.fieldValue,
            value: value,
            ...(this._pendingAttachments.length ? { attachments: this._pendingAttachments } : {})
          })
        });

        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          this._updateDisplay(input, value, data);
          this._initialValue = value;
          this._originalValue = value; // cancel() utilisera la valeur sauvegardée, pas l'ancienne
          this._pendingAttachments = [];
          this._clearDraft();
          input.dataset.ckValue = value;
          if (ckInstance) this._ckBaseline = value;
          if (this._autoSaves()) {
            this.element.classList.add('pc-saved');
            setTimeout(() => this.element.classList.remove('pc-saved'), 1600);
          }
          if (data.lock_version != null) {
            document.querySelectorAll('input[name="issue[lock_version]"]').forEach(el => {
              el.value = data.lock_version;
            });
          }
          if (data.last_journal_id != null) {
            document.querySelectorAll('input[name="last_journal_id"]').forEach(el => {
              el.value = data.last_journal_id;
            });
          }
          this.cancel();
          const savedDetail = {
            issueId: this.issueIdValue,
            field: this.fieldValue,
            value,
            newListId: data.new_list_id,
            priorityLevel: data.priority_level
          };
          // Bulle dans l'arbre DOM → capturé par issue_panel.js (refreshList)
          this.dispatch('saved', { bubbles: true, detail: savedDetail });
          // Dispatch sur window pour les controllers hors de l'arbre (panel flottant → todo)
          window.dispatchEvent(new CustomEvent('field-edit:saved', { detail: savedDetail }));
        } else {
          const data = await response.json().catch(() => ({}));
          const errors = data?.errors?.join(', ') || `Erreur ${response.status}`;
          alert(`Impossible de sauvegarder : ${errors}`);
        }
      } catch (e) {
        alert("Erreur de connexion.");
      }
    }

    // Appui Entrée sur un input texte → sauvegarde ; Échap → annule
    keydown(event) {
      if (event.key === 'Enter' && this.inputTarget.tagName !== 'TEXTAREA') {
        event.preventDefault();
        this.save();
      } else if (event.key === 'Enter' && this.inputTarget.tagName === 'TEXTAREA' && !event.ctrlKey && !event.metaKey) {
        this._continueList(event);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        this.cancel(event);
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.save();
      }
    }

    _continueList(event) {
      const input = this.inputTarget;
      // Laisser CKEditor gérer son propre Enter
      if (window.CKEDITOR?.instances?.[input.id]) return;

      const pos = input.selectionStart;
      if (pos !== input.selectionEnd) return; // sélection active, pas de continuation

      const text = input.value;
      const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
      const lineEnd   = text.indexOf('\n', pos);
      if (pos !== (lineEnd === -1 ? text.length : lineEnd)) return; // curseur pas en fin de ligne

      const line = text.substring(lineStart, pos);

      const bulletEmpty   = /^(\s*)[*\-+]\s*$/.test(line);
      const bulletMatch   = line.match(/^(\s*[*\-+] )/);
      const numberedEmpty = /^(\s*)\d+\.\s*$/.test(line);
      const numberedMatch = line.match(/^(\s*)(\d+)\. /);

      if (bulletEmpty || numberedEmpty) {
        // Item vide → terminer la liste
        event.preventDefault();
        const newText = text.substring(0, lineStart) + '\n' + text.substring(pos);
        input.value = newText;
        input.setSelectionRange(lineStart + 1, lineStart + 1);
      } else if (bulletMatch) {
        event.preventDefault();
        const insert = '\n' + bulletMatch[1];
        input.value = text.substring(0, pos) + insert + text.substring(pos);
        input.setSelectionRange(pos + insert.length, pos + insert.length);
      } else if (numberedMatch) {
        event.preventDefault();
        const insert = '\n' + numberedMatch[1] + (parseInt(numberedMatch[2]) + 1) + '. ';
        input.value = text.substring(0, pos) + insert + text.substring(pos);
        input.setSelectionRange(pos + insert.length, pos + insert.length);
      }
    }

    _updateDisplay(input, value, data = {}) {
      const display = this.displayTarget;

      // The subject display also holds the breadcrumb: only the title changes
      const title = this.fieldValue === 'subject' && display.querySelector('h3');
      if (title) {
        title.textContent = value;
        return;
      }

      if (data.rendered_html !== undefined) {
        display.innerHTML = data.rendered_html;
      } else if (input.tagName === 'SELECT') {
        const selected = input.options[input.selectedIndex];
        display.textContent = selected ? selected.text : value || '-';
      } else if (this.typeValue === 'textarea') {
        display.textContent = value || '';
      } else {
        display.textContent = value || '-';
      }

      // Mise à jour des couleurs inline (statut)
      if (data.status_bg_color !== undefined) {
        display.style.backgroundColor = data.status_bg_color || '';
        display.style.color = data.status_text_color || '';
      }

      // Mise à jour du badge open/closed dans le header
      if (data.status_badge_html !== undefined) {
        const badge = document.querySelector('.header .badge-status-open, .header .badge-status-closed');
        if (badge) badge.outerHTML = data.status_badge_html;
      }
    }
  });

})();
