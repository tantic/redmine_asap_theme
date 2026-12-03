// Roadmap: remembers which versions are folded, and which show their closed issues
(function () {
  const key = (el) => `asap_roadmap:${el.dataset.versionId}`;
  const versions = () => document.querySelectorAll('#roadmap details.rm-version');
  const closedKey = (el) => `asap_roadmap_closed:${el.dataset.versionId}`;

  const openAnchored = () => {
    const name = decodeURIComponent(location.hash.slice(1));
    const target = name && document.getElementsByName(name)[0];
    const version = target && target.closest('details.rm-version');
    if (version) { version.open = true; target.scrollIntoView(); }
  };

  const showClosed = (version, show) => {
    version.classList.toggle('rm-show-closed', show);
    const btn = version.querySelector('.rm-toggle-closed');
    if (btn) btn.textContent = show ? btn.dataset.hide : btn.dataset.show;
  };

  // Large projects: the lines of a version are requested the first time it is opened
  const load = async (version) => {
    const box = version.querySelector('.rm-lazy');
    if (!box || !version.open || box.dataset.loading) return;
    box.dataset.loading = '1';
    try {
      const res = await fetch(box.dataset.url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      if (!res.ok) throw new Error(res.status);
      box.outerHTML = await res.text();
    } catch (_) {
      // folding and opening again retries
      delete box.dataset.loading;
    }
  };
  // "toggle" does not bubble
  document.addEventListener('toggle', (e) => {
    if (e.target.matches?.('#roadmap details.rm-version')) load(e.target);
  }, true);

  // Also called after the issue panel has replaced the list
  window.asapRoadmapInit = () => {
    versions().forEach((v) => {
      const stored = localStorage.getItem(key(v));
      if (stored !== null) v.open = stored === '1';
      if (localStorage.getItem(closedKey(v)) === '1') showClosed(v, true);
      load(v);
    });
  };

  // Only a choice of the user is stored: "toggle" also fires for the default state
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('#roadmap .rm-toggle-closed');
    if (btn) {
      const version = btn.closest('.rm-version');
      const show = !version.classList.contains('rm-show-closed');
      if (show) localStorage.setItem(closedKey(version), '1');
      else localStorage.removeItem(closedKey(version));
      showClosed(version, show);
      return;
    }
    const head = e.target.closest('#roadmap summary.rm-head');
    if (head && !e.target.closest('a')) {
      const version = head.parentElement;
      localStorage.setItem(key(version), version.open ? '0' : '1');
    }
  });

  window.addEventListener('hashchange', openAnchored);
  window.addEventListener('beforeprint', () => versions().forEach((v) => { v.open = true; v.classList.add('rm-show-closed'); }));
  document.addEventListener('DOMContentLoaded', () => { window.asapRoadmapInit(); openAnchored(); });
})();
