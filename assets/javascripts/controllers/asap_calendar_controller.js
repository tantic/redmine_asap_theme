// Calendar page: month and week drawn by FullCalendar Standard
(async function () {
  while (typeof Stimulus === 'undefined' || typeof window.FullCalendar === 'undefined') {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const { Controller } = await import('@hotwired/stimulus');

  const UNDATED_KEY = 'asap_calendar_undated';
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const frDate = value => value.split('-').reverse().join('/');

  Stimulus.register('asap-calendar', class extends Controller {
    static targets = ['grid', 'title', 'weekends', 'picker', 'year', 'month', 'message', 'notice',
      'menuForm', 'menuIssue', 'quick', 'errors', 'projectRow',
      'undated', 'undatedList', 'undatedButton', 'undatedCount', 'confirm', 'confirmList',
      'viewButton', 'day'];
    static values = {
      unscheduledUrl: String, undoUrl: String, moveUrl: String, canCreate: Boolean, optionsUrl: String, createUrl: String, newIssueUrl: String,
      url: String, query: String, date: String, today: String, locale: String,
      firstDay: Number, offDays: Array, labels: Object,
      view: String, weekends: Boolean, prefUrl: String
    };

    connect() {
      this._view = this.viewValue || 'month';
      const weekends = this.weekendsValue;
      this.weekendsTarget.checked = weekends;
      this.gridTarget.innerHTML = '';
      // FullCalendar has its own dark mode switch: follow the theme class on <html>
      const colorScheme = () => { document.body.dataset.colorScheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'; };
      colorScheme();
      this._themeObserver = new MutationObserver(colorScheme);
      this._themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

      this.calendar = new FullCalendar.Calendar(this.gridTarget, {
        initialView: this._view === 'week' ? 'dayGridWeek' : 'dayGridMonth',
        // a week shows everything it holds, scrolling if needed
        views: { dayGridWeek: { dayMaxEvents: false, titleFormat: { day: 'numeric', month: 'short', year: 'numeric' } } },
        initialDate: this.dateValue,
        now: this.todayValue,
        locale: this.localeValue,
        firstDay: this.firstDayValue,
        weekends,
        headerToolbar: false,
        fixedWeekCount: false,
        height: this._height(),
        dayMaxEvents: true,
        moreLinkClick: 'popover',
        moreLinkContent: arg => `+${arg.num} ${this.labelsValue.more}`,
        eventOrder: 'start,-duration,title',
        dayCellClass: arg => (this.offDaysValue.includes(arg.date.getDay()) ? 'asap-cal-off' : ''),
        events: (info, success, failure) => this._fetch(info).then(success, failure),
        eventClass: arg => this._classes(arg.event),
        eventDidMount: arg => this._decorate(arg),
        // Each event says whether it can be moved or resized (rights, workflow, parent tasks)
        eventResizableFromStart: true,
        droppable: true,
        eventDrop: info => this._moved(info, false),
        eventResize: info => this._moved(info, true),
        drop: info => this._schedule(info),
        // A click on a day or a drag over several days
        selectable: this.canCreateValue,
        unselectAuto: false,
        select: info => this._openQuick(info.startStr.slice(0, 10), this._dayBefore(info.end), info.jsEvent),
        eventClick: arg => this._open(arg),
        datesSet: arg => this._datesSet(arg)
      });
      this.calendar.render();
      if (localStorage.getItem(UNDATED_KEY) === '1') this._showUndated(true);

      this._onResize = () => this.calendar.setOption('height', this._height());
      window.addEventListener('resize', this._onResize);
      // Showing or hiding the filters moves the grid
      const form = document.getElementById('query_form');
      if (form) {
        this._formObserver = new ResizeObserver(() => requestAnimationFrame(this._onResize));
        this._formObserver.observe(form);
      }
      // An issue edited in the side panel must move or change colour in the grid
      this._onSaved = () => { this._dirty = true; this.calendar.refetchEvents(); };
      window.addEventListener('field-edit:saved', this._onSaved);
      this._watchPanel();
      window.addEventListener('asap:issue-panel-saved', this._onSaved);
      this._onOutside = e => {
        if (this.hasQuickTarget && !this.quickTarget.hidden && !this.quickTarget.contains(e.target)) this.closeQuick();
      };
      document.addEventListener('mousedown', this._onOutside);
    }

    disconnect() {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('field-edit:saved', this._onSaved);
      window.removeEventListener('asap:issue-panel-saved', this._onSaved);
      document.removeEventListener('mousedown', this._onOutside);
      this._panelObserver?.disconnect();
      this._formObserver?.disconnect();
      this._themeObserver?.disconnect();
      this._draggable?.destroy();
      clearTimeout(this._noticeTimer);
      this.calendar?.destroy();
    }

    prev() { this.calendar.prev(); }
    next() { this.calendar.next(); }
    today() { this.calendar.today(); }

    pick() {
      if (this.pickerTarget.value) this.calendar.gotoDate(`${this.pickerTarget.value}-01`);
    }

    toggleWeekends() {
      const show = this.weekendsTarget.checked;
      this._savePref('calendar_weekends', show ? '1' : '0');
      this.calendar.setOption('weekends', show);
    }

    // ── Month and week ───────────────────────────────────────────

    setView({ params }) {
      const view = params.view;
      if (view === this._view) return;
      this._view = view;
      this._savePref('calendar_view', view);
      this.closeQuick();
      // The date goes with the view change: FullCalendar defers its updates, two calls in a row
      // would lose one
      const type = view === 'week' ? 'dayGridWeek' : 'dayGridMonth';
      const date = this._dateFor(type);
      this.viewButtonTargets.forEach(b => b.setAttribute('aria-pressed', b.dataset.asapCalendarViewParam === view));
      this.calendar.changeView(type, date);
    }

    // First day of the month or of the week on screen (getDate() is not one of them)
    _periodStart() {
      return this.calendar.view.currentStart;
    }

    // Which week to open from a month, which month from a week: the one with today when it is on
    // screen, otherwise the first week, or the month holding most of the week
    _dateFor(type) {
      const from = this.calendar.view.type;
      const start = this._periodStart();
      if (from === 'dayGridMonth') {
        return iso(start).slice(0, 7) === this.todayValue.slice(0, 7) ? this.todayValue : iso(start);
      }
      const day = offset => iso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset));
      return this.todayValue >= day(0) && this.todayValue <= day(6) ? this.todayValue : day(3);
    }

    // Remembered on the account; the calendar works even when this fails
    _savePref(key, value) {
      if (!this.prefUrlValue) return;
      fetch(this.prefUrlValue, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
        body: JSON.stringify({ key, value })
      }).catch(() => {});
    }

    _dayBefore(date) {
      const day = new Date(date);
      day.setDate(day.getDate() - 1);
      return iso(day);
    }

    _decorate({ event, el }) {
      if (event.display === 'background') return;
      el.title = this._tooltip(event);
      if (event.extendedProps.kind !== 'issue') return;
      el.addEventListener('contextmenu', e => this._contextMenu(e, event.id.replace('issue-', '')));
    }

    // Right click: the core issue context menu (status, assignee, priority, delete...)
    _contextMenu(event, issueId) {
      if (typeof contextMenuShow !== 'function' || !this.hasMenuIssueTarget || event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      this.menuIssueTarget.value = issueId;
      contextMenuCreate();
      contextMenuShow({ target: this.menuIssueTarget, pageX: event.pageX, pageY: event.pageY, clientY: event.clientY });
    }

    // ── Quick create ─────────────────────────────────────────────

    newToday(event) {
      this._openQuick(this.todayValue, this.todayValue, event);
    }

    async _openQuick(start, due, jsEvent) {
      if (!this.hasQuickTarget) return;
      const form = this.quickTarget;
      form.reset();
      form.start_date.value = start;
      form.due_date.value = due;
      this._showErrors([]);
      this.noticeTarget.textContent = '';
      form.hidden = false;
      this._place(jsEvent);
      form.subject.focus({ preventScroll: true });
      await this._loadOptions(this._lastProjectId);
    }

    // Next to the pointer, kept inside the window and the calendar column (the sidebar would cover it)
    _place(jsEvent) {
      const form = this.quickTarget;
      const box = this.element.getBoundingClientRect();
      const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
      const x = clamp((jsEvent?.clientX ?? innerWidth / 2) + 8, Math.max(8, box.left), Math.min(innerWidth - 12, box.right) - form.offsetWidth);
      const y = clamp((jsEvent?.clientY ?? 160) + 8, 8, innerHeight - form.offsetHeight - 12);
      form.style.left = `${x - box.left}px`;
      form.style.top = `${y - box.top}px`;
    }

    async _loadOptions(projectId) {
      const form = this.quickTarget;
      const url = new URL(this.optionsUrlValue, location.origin);
      if (projectId) url.searchParams.set('target_id', projectId);
      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const tracker = form.tracker_id.value || this._lastTrackerId;
        const fill = (select, list, selected) => {
          select.replaceChildren(...list.map(item => new Option(item.name, item.id)));
          if (list.some(item => String(item.id) === String(selected))) select.value = selected;
        };
        this._projects = data.projects;
        fill(form.project_id, data.projects, data.project_id);
        fill(form.tracker_id, data.trackers, tracker);
        this.projectRowTarget.hidden = data.projects.length < 2;
      } catch (_) {
        this._showErrors([this.labelsValue.error]);
      }
    }

    changeProject() {
      this._loadOptions(this.quickTarget.project_id.value);
    }

    closeQuick() {
      if (!this.hasQuickTarget) return;
      this.quickTarget.hidden = true;
      this.calendar.unselect();
    }

    _showErrors(errors) {
      this.errorsTarget.replaceChildren(...errors.map(message => Object.assign(document.createElement('li'), { textContent: message })));
      this.errorsTarget.hidden = errors.length === 0;
    }

    async create(event) {
      event.preventDefault();
      if (this._creating) return;
      const form = this.quickTarget;
      this._creating = true;
      try {
        const issue = Object.fromEntries(['project_id', 'tracker_id', 'subject', 'start_date', 'due_date'].map(name => [name, form[name].value]));
        const response = await fetch(this.createUrlValue, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json', Accept: 'application/json',
            'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
          },
          body: JSON.stringify({ issue })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return this._showErrors(data.errors || [`Erreur ${response.status}`]);
        this._lastProjectId = issue.project_id;
        this._lastTrackerId = issue.tracker_id;
        this.closeQuick();
        this._created = data;
        window.IssuePanel?.invalidateCache?.();
        this.calendar.refetchEvents();
      } catch (_) {
        this._showErrors([this.labelsValue.error]);
      } finally {
        this._creating = false;
      }
    }

    // After the reload: confirm, and say so when the filters hide the new issue
    _announceCreated(events) {
      const created = this._created;
      if (!created) return;
      this._created = null;
      const shown = events.some(e => e.id === `issue-${created.id}`);
      const template = shown ? this.labelsValue.created : this.labelsValue.filtered;
      const link = Object.assign(document.createElement('a'), { href: created.url, textContent: `#${created.id}` });
      link.addEventListener('click', e => {
        if (!window.IssuePanel || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        window.IssuePanel.open(created.url);
      });
      const [before, after] = template.split('#ID');
      this._notify();
      this.noticeTarget.replaceChildren(before, link, after || '');
    }

    // The standard form, prefilled: in the side panel when the user has it
    fullForm() {
      const form = this.quickTarget;
      const project = this._projects?.find(p => String(p.id) === form.project_id.value);
      const url = new URL(this.newIssueUrlValue, location.origin);
      if (project) url.pathname = url.pathname.replace(/issues\/new$/, `projects/${project.identifier}/issues/new`);
      ['tracker_id', 'subject', 'start_date', 'due_date'].forEach(name => {
        if (form[name].value) url.searchParams.set(`issue[${name}]`, form[name].value);
      });
      this.closeQuick();
      if (window.IssuePanel) {
        window.IssuePanel.open(url.pathname + url.search);
      } else {
        url.searchParams.set('back_url', location.href);
        location.assign(url.toString());
      }
    }

    // ── Move, resize, undo ───────────────────────────────────────

    _moved({ event, revert }, resized) {
      const p = event.extendedProps;
      const start = iso(event.start);
      const due = event.end ? this._dayBefore(event.end) : start;
      const dates = {};
      // Moving keeps the dates the issue has; resizing sets both
      if (resized || p.startDate) dates.start_date = start;
      if (resized || p.dueDate) dates.due_date = due;
      this._saveDates(event.id.replace('issue-', ''), dates, p.lockVersion, revert);
    }

    // An undated issue dropped on a day starts and ends that day
    _schedule({ date, draggedEl }) {
      const day = iso(date);
      this._saveDates(draggedEl.dataset.id, { start_date: day, due_date: day }, draggedEl.dataset.lockVersion, () => {});
    }

    async _send(url, method, body) {
      const response = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json',
          'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''
        },
        body: JSON.stringify(body)
      });
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
    }

    async _saveDates(id, dates, lockVersion, revert, confirmed = false) {
      // One change at a time: the next one needs the new versions of the issues
      if (this._saving && !confirmed) return revert();
      this._saving = true;
      this._notify();
      try {
        const body = { ...dates, lock_version: lockVersion, confirmed };
        const { ok, status, data } = await this._send(`${this.moveUrlValue}/${id}/dates`, 'PATCH', body);
        if (!ok) {
          revert();
          this._notify((data.errors || [`Erreur ${status}`]).join(' - '), true);
          if (data.conflict) this.calendar.refetchEvents();
          return;
        }
        if (data.confirm) {
          if (await this._askConfirmation(data.changes)) return await this._saveDates(id, dates, lockVersion, revert, true);
          revert();
          return;
        }
        window.IssuePanel?.invalidateCache?.();
        this._announceMove(id, data);
        this.calendar.refetchEvents();
      } catch (_) {
        revert();
        this._notify(this.labelsValue.error, true);
      } finally {
        this._saving = false;
      }
    }

    _askConfirmation(changes) {
      const t = this.labelsValue;
      const shown = date => (date ? frDate(date) : t.noDate);
      // One line per date that changes
      const lines = c => [t.start, t.due].map((label, i) => (c.from[i] === c.to[i] ? null
        : `${label} : ${t.becomes.replace('OLD', shown(c.from[i])).replace('NEW', shown(c.to[i]))}`)).filter(Boolean).join('\n');
      const items = changes.filter(c => !c.moved && c.id).map(c => {
        const li = document.createElement('li');
        const name = `#${c.id} ${c.subject}${c.parent ? ` (${this.labelsValue.parentTask})` : ''}`;
        li.append(
          Object.assign(document.createElement('b'), { textContent: name }),
          Object.assign(document.createElement('span'), { textContent: lines(c) }));
        return li;
      });
      const hidden = changes.filter(c => !c.moved && !c.id).length;
      if (hidden) items.push(Object.assign(document.createElement('li'), { textContent: `${hidden} ${this.labelsValue.hidden}` }));
      this.confirmListTarget.replaceChildren(...items);
      const dialog = this.confirmTarget;
      dialog.returnValue = 'cancel';
      dialog.showModal();
      return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true }));
    }

    _announceMove(id, data) {
      const others = data.changes.filter(c => !c.moved).length;
      let text = this.labelsValue.moved.replace('#ID', `#${id}`);
      if (others) text += ` ${this.labelsValue.movedOthers.replace('COUNT', others)}`;
      this._notify(text);
      if (!data.undo) return;
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: this.labelsValue.undo });
      button.addEventListener('click', () => this._undo(data.undo, button));
      this.noticeTarget.append(' ', button);
    }

    async _undo(token, button) {
      if (this._saving) return;
      this._saving = true;
      button.disabled = true;
      try {
        const { ok, status, data } = await this._send(this.undoUrlValue, 'POST', { token });
        if (ok) this._notify(this.labelsValue.undone);
        else this._notify((data.errors || [`Erreur ${status}`]).join(' - '), true);
        window.IssuePanel?.invalidateCache?.();
        this.calendar.refetchEvents();
      } catch (_) {
        this._notify(this.labelsValue.error, true);
      } finally {
        this._saving = false;
      }
    }

    _notify(text = '', error = false) {
      this.noticeTarget.textContent = text;
      this.noticeTarget.classList.toggle('is-error', error);
      this._expireNotice();
    }

    _expireNotice() {
      clearTimeout(this._noticeTimer);
      this._noticeTimer = setTimeout(() => { this.noticeTarget.textContent = ''; }, 20000);
    }

    // ── Issues without dates ─────────────────────────────────────

    toggleUndated() {
      this._showUndated(this.undatedTarget.hidden);
    }

    _showUndated(show) {
      if (!this.hasUndatedTarget) return;
      localStorage.setItem(UNDATED_KEY, show ? '1' : '0');
      this.undatedTarget.hidden = !show;
      this.undatedButtonTarget.setAttribute('aria-expanded', show);
      if (show) {
        this._draggable ||= new FullCalendar.Interaction.Draggable(this.undatedListTarget, {
          itemSelector: '.asap-cal-undated__item',
          // The event is only added by the reload, once the server accepted the dates
          eventData: el => ({ title: el.dataset.title, create: false, duration: { days: 1 } })
        });
      }
    }

    async _loadUndated() {
      try {
        const response = await fetch(`${this.unscheduledUrlValue}?${this.queryValue}`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const items = data.issues.map(issue => this._undatedItem(issue));
        this.undatedCountTarget.textContent = `${items.length}${data.truncated ? '+' : ''}`;
        this.undatedCountTarget.hidden = items.length === 0;
        const note = text => Object.assign(document.createElement('li'), { className: 'asap-cal-undated__note', textContent: text });
        if (!items.length) items.push(note(this.labelsValue.undatedEmpty));
        if (data.truncated) items.push(note(this.labelsValue.undatedTruncated));
        this.undatedListTarget.replaceChildren(...items);
      } catch (_) {
        this._notify(this.labelsValue.error, true);
      }
    }

    _undatedItem(issue) {
      const li = document.createElement('li');
      li.className = 'asap-cal-undated__item';
      li.dataset.id = issue.id;
      li.dataset.lockVersion = issue.lockVersion;
      li.dataset.title = `#${issue.id} ${issue.subject}`;
      li.title = [`${issue.tracker} - ${issue.project}`, issue.assignee].filter(Boolean).join('\n');
      if (issue.color) li.style.borderLeftColor = issue.color;
      const link = Object.assign(document.createElement('a'), { href: issue.url, textContent: li.dataset.title, draggable: false });
      link.addEventListener('click', e => {
        if (!window.IssuePanel || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        window.IssuePanel.open(issue.url);
      });
      li.append(link);
      return li;
    }

    // The month fills the window, never so small that a day shows less than a few issues;
    // extra events go behind "+N"
    _height() {
      const top = this.gridTarget.getBoundingClientRect().top + window.scrollY;
      return Math.max(720, window.innerHeight - top - 24);
    }

    async _fetch(info) {
      const last = new Date(info.end);
      last.setDate(last.getDate() - 1);
      const params = new URLSearchParams(this.queryValue);
      params.set('from', iso(info.start));
      params.set('to', iso(last));
      try {
        const response = await fetch(`${this.urlValue}?${params}`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        this.messageTarget.textContent = data.truncated ? this.labelsValue.truncated : '';
        const holidays = data.holidays.map(day => ({ start: day, allDay: true, display: 'background', className: 'asap-cal-holiday', title: this.labelsValue.holiday }));
        this._announceCreated(data.events);
        if (this.hasUndatedTarget) this._loadUndated();
        return data.events.concat(holidays);
      } catch (error) {
        this.messageTarget.textContent = this.labelsValue.error;
        throw error;
      }
    }

    _classes(event) {
      const p = event.extendedProps;
      if (!p.kind) return '';
      return ['asap-cal-event', `asap-cal-event--${p.kind}`, p.closed && 'is-closed', p.late && 'is-late'].filter(Boolean).join(' ');
    }

    _tooltip(event) {
      const p = event.extendedProps;
      const t = this.labelsValue;
      if (p.kind === 'version') return `${t.version} : ${event.title}\n${t.project} : ${p.project}`;
      return [
        `${p.tracker} ${event.title}`,
        `${t.project} : ${p.project}`,
        `${t.status} : ${p.status} (${t.done} ${p.doneRatio} %)`,
        p.priority && `${t.priority} : ${p.priority}`,
        p.assignee && `${t.assignee} : ${p.assignee}`,
        p.startDate ? `${t.start} : ${frDate(p.startDate)}` : t.noStart,
        p.dueDate ? `${t.due} : ${frDate(p.dueDate)}` : t.noDue,
        p.lockedReason && t[`locked_${p.lockedReason}`]
      ].filter(Boolean).join('\n');
    }

    // Plain click on an issue opens the side panel when the user has it; otherwise the link is followed
    _open({ event, jsEvent }) {
      if (event.extendedProps.kind !== 'issue' || !window.IssuePanel) return;
      if (jsEvent.ctrlKey || jsEvent.metaKey || jsEvent.shiftKey || jsEvent.button !== 0) return;
      jsEvent.preventDefault();
      window.IssuePanel.open(event.url);
    }

    // Comments, uploads or the full form do not emit field-edit:saved: reload when the panel closes
    _watchPanel() {
      const panel = document.getElementById('issue-panel');
      if (!panel) return;
      let open = panel.classList.contains('is-open');
      this._panelObserver = new MutationObserver(() => {
        const isOpen = panel.classList.contains('is-open');
        if (open && !isOpen) this.calendar.refetchEvents();
        open = isOpen;
      });
      this._panelObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
    }

    // Keeps the shown month in the URL and in the filter form (reload, bookmark, apply filters)
    _datesSet(arg) {
      this.titleTarget.textContent = arg.view.title;
      const month = this._periodStart();
      if (this.hasDayTarget) this.dayTarget.value = month.getDate();
      // a week belongs to the month holding most of its days
      const most = arg.view.type === 'dayGridWeek' ? new Date(month.getFullYear(), month.getMonth(), month.getDate() + 3) : month;
      this.pickerTarget.value = `${most.getFullYear()}-${pad(most.getMonth() + 1)}`;
      if (this.hasYearTarget) this.yearTarget.value = month.getFullYear();
      if (this.hasMonthTarget) this.monthTarget.value = month.getMonth() + 1;
      const url = new URL(window.location.href);
      url.searchParams.set('year', month.getFullYear());
      url.searchParams.set('month', month.getMonth() + 1);
      url.searchParams.set('view', this._view);
      if (this._view === 'week') url.searchParams.set('day', month.getDate());
      else url.searchParams.delete('day');
      window.history.replaceState(window.history.state, '', url);
    }
  });
})();
