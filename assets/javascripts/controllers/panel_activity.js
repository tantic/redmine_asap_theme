// Issue panel, bottom part: "Activity" feed (filters, order, grouped changes) and docked comment box.
// The journals are Redmine's own markup: edit, quote, reactions and private notes keep working.
(function () {
  const GROUP_FROM = 5;
  const GROUP_VISIBLE = 3;

  const store = {
    get: () => { try { return localStorage.getItem('pc_activity_filter') || 'all'; } catch (_) { return 'all'; } },
    set: (v) => { try { localStorage.setItem('pc_activity_filter', v); } catch (_) {} }
  };

  function savePref(key, value) {
    window.IssuePanel?.invalidateCache?.();
    fetch('/user/pref', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
      body: JSON.stringify({ key, value })
    });
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // Hide runs of consecutive changes behind one line
  function render(feed, labels, filter) {
    feed.dataset.pcFilter = filter;
    feed.querySelectorAll(':scope > .pc-group').forEach(g => g.remove());
    const journals = [...feed.querySelectorAll(':scope > .journal')];
    journals.forEach(j => j.classList.remove('pc-off', 'pc-grouped'));

    journals.forEach(j => {
      const comment = j.classList.contains('has-notes');
      const change = j.classList.contains('has-details');
      if ((filter === 'comment' && !comment) || (filter === 'change' && !change)) j.classList.add('pc-off');
    });
    if (filter !== 'all') return;

    let run = [];
    const flush = () => {
      if (run.length >= GROUP_FROM) {
        const hidden = run.slice(GROUP_VISIBLE);
        hidden.forEach(j => j.classList.add('pc-grouped'));
        const row = el('div', 'pc-group');
        const label = `${hidden.length} ${labels.others}`;
        const button = el('button', 'pc-link', `${label} - ${labels.show}`);
        button.type = 'button';
        button.addEventListener('click', () => {
          const closed = hidden[0].classList.contains('pc-grouped');
          hidden.forEach(j => j.classList.toggle('pc-grouped', !closed));
          button.textContent = `${label} - ${closed ? labels.hide : labels.show}`;
        });
        row.appendChild(button);
        run[GROUP_VISIBLE - 1].after(row);
      }
      run = [];
    };
    journals.forEach(j => {
      if (j.classList.contains('has-notes')) flush(); else run.push(j);
    });
    flush();
  }

  function setupFeed(root, labels) {
    const feed = root.querySelector('#tab-content-history');
    if (!feed || feed.dataset.pcBound) return;
    feed.dataset.pcBound = '1';

    // Change rows read "Statut: ... <who> <when>": drop the "Updated by" prefix
    feed.querySelectorAll(':scope > .journal .journal-info').forEach(info => {
      const prefix = [...info.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
      if (prefix) prefix.textContent = '';
    });

    const bar = el('div', 'pc-filters');
    const filters = [['all', labels.all], ['comment', labels.comments], ['change', labels.changes]];
    const current = store.get();
    filters.forEach(([key, text]) => {
      const button = el('button', 'pc-chip' + (key === current ? ' is-active' : ''), text);
      button.type = 'button';
      button.addEventListener('click', () => {
        bar.querySelectorAll('.pc-chip').forEach(b => b.classList.toggle('is-active', b === button));
        store.set(key);
        render(feed, labels, key);
      });
      bar.appendChild(button);
    });

    let reverse = labels.reverse;
    const order = el('button', 'pc-link pc-order', reverse ? labels.newest : labels.oldest);
    order.type = 'button';
    order.addEventListener('click', () => {
      reverse = !reverse;
      order.textContent = reverse ? labels.newest : labels.oldest;
      feed.querySelectorAll(':scope > .pc-group').forEach(g => g.remove());
      [...feed.querySelectorAll(':scope > .journal')].reverse().forEach(j => feed.appendChild(j));
      render(feed, labels, feed.dataset.pcFilter);
      savePref('comments_reverse', reverse ? '1' : '0');
    });
    bar.appendChild(order);
    feed.prepend(bar);
    render(feed, labels, current);
  }

  // The editor created by the page is usable: bound to this textarea, rendered and editable
  function editorWorks(area) {
    const editor = window.CKEDITOR?.instances?.[area.id];
    if (!editor || editor.element?.$ !== area || editor.status !== 'ready') return false;
    const box = editor.container?.$;
    if (!box || !box.isConnected || box.getBoundingClientRect().height < 60) return false;
    if (editor.mode !== 'wysiwyg') return true;
    return !!box.querySelector('iframe')?.contentDocument?.body?.isContentEditable || !!editor.editable()?.isInline();
  }

  // Options of the page's own CKEDITOR.replace call, when no instance can give them
  function pageConfig(note, area) {
    const current = window.CKEDITOR?.instances?.[area.id];
    if (current) return Object.assign({}, current.config);
    for (const script of note.querySelectorAll('script')) {
      const match = script.textContent.match(/CKEDITOR\.replace\(textarea,\s*(\{.*\})\);/);
      if (match) { try { return JSON.parse(match[1]); } catch (_) {} }
    }
    return null;
  }

  // Rebuild a broken editor now that the box is visible; fall back to the plain textarea
  function repairEditor(note, area) {
    const ck = window.CKEDITOR;
    const config = pageConfig(note, area);
    const old = ck.instances[area.id];
    if (old) {
      try { old.destroy(true); } catch (_) {}
      delete ck.instances[area.id];
    }
    note.querySelectorAll(`#cke_${area.id}`).forEach(n => n.remove());
    const plain = () => { area.style.display = 'block'; area.style.visibility = 'visible'; area.focus(); };
    if (!config) return plain();
    config.height = editorHeight();
    try {
      const editor = ck.replace(area, config);
      editor.on('instanceReady', () => { bindShortcut(editor, area); editor.focus(); });
    } catch (_) { plain(); }
  }

  // Tall enough to write comfortably, short enough to keep the buttons on screen
  const editorHeight = () => Math.round(Math.min(340, Math.max(200, window.innerHeight * 0.34)));

  function bindShortcut(editor, area) {
    if (editor.pcShortcut) return;
    editor.pcShortcut = true;
    editor.on('key', (e) => {
      if (e.data.keyCode === window.CKEDITOR.CTRL + 13) { submit(area.form); e.cancel(); }
    });
  }

  function focusEditor(note, area, attempt = 0) {
    if (!note.classList.contains('is-open')) return;
    if (!window.CKEDITOR) { area.focus(); return; }
    if (editorWorks(area)) {
      const editor = window.CKEDITOR.instances[area.id];
      bindShortcut(editor, area);
      editor.resize('100%', editorHeight());
      editor.focus();
      return;
    }
    // still loading: give it a moment before rebuilding
    if (attempt < 4) setTimeout(() => focusEditor(note, area, attempt + 1), 250);
    else repairEditor(note, area);
  }

  function submit(form) {
    const button = form.querySelector('input[type="submit"]');
    form.requestSubmit(button || undefined);
  }

  const FILES_SHOWN = 12;

  // Many files: newest first, a first page, and a name filter
  function paginateFiles(list) {
    const tiles = [...list.querySelectorAll('.pc-file')];
    if (tiles.length <= 8) return;
    let showAll = false, term = '';
    const more = el('button', 'pc-link pc-files__more');
    more.type = 'button';
    const search = el('input', 'pc-files__search');
    search.type = 'search';
    search.placeholder = list.dataset.search;
    const apply = () => {
      const matching = tiles.filter(t => t.dataset.name.includes(term));
      tiles.forEach(t => { t.hidden = true; });
      (showAll || term ? matching : matching.slice(0, FILES_SHOWN)).forEach(t => { t.hidden = false; });
      const rest = matching.length - FILES_SHOWN;
      more.hidden = showAll || !!term || rest <= 0;
      more.textContent = list.dataset.more.replace('0', rest);
    };
    search.addEventListener('input', () => { term = search.value.trim().toLowerCase(); apply(); });
    // Enter in this field must not submit anything
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    more.addEventListener('click', () => { showAll = true; apply(); });
    list.before(search);
    list.after(more);
    apply();
  }

  // Full screen preview: images, PDF and small text files, with previous / next
  function openPreview(list, link) {
    const links = [...list.querySelectorAll('.pc-file__open')].filter(a => a.dataset.preview !== 'none');
    let index = links.indexOf(link);
    const overlay = el('div', 'pc-preview');
    const bar = el('div', 'pc-preview__bar');
    const name = el('span', 'pc-preview__name');
    const stage = el('div', 'pc-preview__stage');
    const button = (text, title, action) => {
      const b = el('button', 'pc-preview__btn', text);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', action);
      return b;
    };
    const anchor = (text) => {
      const a = el('a', 'pc-preview__btn', text);
      a.target = '_blank';
      a.rel = 'noopener';
      a.setAttribute('data-turbo', 'false');
      return a;
    };
    const tab = anchor(list.dataset.open);
    const download = anchor(list.dataset.download);

    const show = () => {
      const item = links[index];
      const src = item.dataset.src;
      name.textContent = `${item.dataset.filename}  (${index + 1}/${links.length})`;
      tab.href = item.href;
      download.href = src;
      download.setAttribute('download', item.dataset.filename);
      stage.replaceChildren();
      if (item.dataset.preview === 'image') {
        const img = el('img', 'pc-preview__image');
        img.src = src;
        img.alt = item.dataset.filename;
        stage.appendChild(img);
      } else if (item.dataset.preview === 'pdf') {
        const frame = el('iframe', 'pc-preview__frame');
        frame.src = src;
        frame.title = item.dataset.filename;
        stage.appendChild(frame);
      } else {
        const pre = el('pre', 'pc-preview__text', '...');
        stage.appendChild(pre);
        fetch(src, { credentials: 'same-origin' })
          .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
          .then(text => { pre.textContent = text; })
          .catch(() => { pre.textContent = list.dataset.none; });
      }
    };
    const move = (step) => { index = (index + step + links.length) % links.length; show(); };
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
    };
    // Capture phase: Escape closes the preview, not the issue panel behind it
    const onKey = (e) => {
      if (!['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') close(); else move(e.key === 'ArrowLeft' ? -1 : 1);
    };

    bar.append(name);
    if (links.length > 1) bar.append(button('<', 'Précédent', () => move(-1)), button('>', 'Suivant', () => move(1)));
    bar.append(tab, download, button('X', list.dataset.close, close));
    overlay.append(bar, stage);
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === stage) close();
    });
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    show();
  }

  // The whole tab accepts drops and pasted images, not only the dashed zone
  function setupUpload(tab) {
    const zone = () => tab.querySelector('.pc-drop__zone');
    const send = (files) => {
      const target = zone()?.querySelector('input[type="file"].filedrop');
      if (target && files.length && typeof uploadAndAttachFiles === 'function') uploadAndAttachFiles(files, target);
    };
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    tab.addEventListener('dragover', (e) => {
      if (!zone() || !hasFiles(e)) return;
      e.preventDefault();
      zone().classList.add('fileover');
    });
    tab.addEventListener('dragleave', (e) => {
      if (!tab.contains(e.relatedTarget)) zone()?.classList.remove('fileover');
    });
    tab.addEventListener('drop', (e) => {
      if (!zone() || !hasFiles(e)) return;
      e.preventDefault();
      zone().classList.remove('fileover');
      send(e.dataTransfer.files);
    });
    const onPaste = (e) => {
      if (!tab.isConnected) { document.removeEventListener('paste', onPaste); return; }
      if (tab.offsetParent === null || e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
      const images = [...(e.clipboardData?.files || [])]
        .filter(f => f.type.startsWith('image/'))
        .map((f, i) => new File([f], `clipboard-${stamp}-${i + 1}.${f.name.split('.').pop() || 'png'}`, { type: f.type }));
      if (!images.length) return;
      e.preventDefault();
      send(images);
    };
    document.addEventListener('paste', onPaste);
  }

  function setupFiles(root) {
    const tab = root.querySelector('#tab-content-panel_files');
    const list = tab?.querySelector('.pc-files');
    if (!list || list.dataset.pcBound) return;
    list.dataset.pcBound = '1';
    paginateFiles(list);
    setupUpload(tab);
    list.addEventListener('click', async (e) => {
      const link = e.target.closest('.pc-file__open');
      if (link && link.dataset.preview !== 'none' && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        openPreview(list, link);
        return;
      }
      const button = e.target.closest('[data-pc-delete]');
      if (!button || !confirm(button.dataset.confirm)) return;
      const res = await fetch(button.dataset.pcDelete, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Accept': 'text/javascript', 'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' }
      });
      if (!res.ok) return;
      button.closest('.pc-file').remove();
      // counters and history follow
      window.IssuePanel?.refresh?.();
    });
  }

  function setupComposer(root, labels) {
    const note = root.querySelector('.add-note-section.pc-note');
    if (!note || note.dataset.pcBound) return;
    note.dataset.pcBound = '1';
    const area = note.querySelector('textarea[name="issue[notes]"]');

    // The open box floats above the page: keep room underneath so that every comment stays reachable
    const body = note.closest('.issue-panel__body');
    let observer = null;
    const close = () => {
      note.classList.remove('is-open');
      observer?.disconnect();
      if (body) body.style.paddingBottom = '';
    };

    const open = () => {
      note.classList.add('is-open');
      if (body && window.ResizeObserver) {
        observer?.disconnect();
        observer = new ResizeObserver(() => {
          if (note.classList.contains('is-open')) body.style.paddingBottom = `${note.offsetHeight}px`;
        });
        observer.observe(note);
      }
      if (area) setTimeout(() => focusEditor(note, area), 30);
    };
    note.pcOpen = open;
    note.pcClose = close;
    note.querySelector('.pc-note__trigger')?.addEventListener('click', open);
    note.querySelector('.pc-note__cancel')?.addEventListener('click', close);
    // Escape closes the box, not the whole panel (the text is kept)
    note.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !note.classList.contains('is-open')) return;
      e.stopPropagation();
      close();
    });
    // The short toolbar is a CSS filter: nothing is rebuilt, the text stays
    note.querySelector('.pc-note__full')?.addEventListener('click', (e) => {
      note.classList.add('pc-full-toolbar');
      e.currentTarget.hidden = true;
    });
    area?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(area.form); }
    });
    // "Quote" on a comment writes in this box: open it first.
    // Bound on the box's container: the feed itself is replaced after each refresh.
    note.parentElement.addEventListener('click', (e) => {
      if (e.target.closest('#tab-content-history [data-action*="quote-reply"]')) open();
    }, true);
  }

  window.asapPanelActivity = function (root) {
    const source = root?.querySelector('#pc-activity-i18n');
    if (!source) return;
    const d = source.dataset;
    const labels = {
      all: d.all, comments: d.comments, changes: d.changes, newest: d.newest, oldest: d.oldest,
      others: d.others, show: d.show, hide: d.hide, reverse: d.reverse === '1'
    };
    root.style.paddingBottom = '';
    setupFeed(root, labels);
    setupComposer(root, labels);
    setupFiles(root);
  };
})();
