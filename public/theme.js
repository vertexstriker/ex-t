// Light, dark or system. The result is written to data-look, which alone picks the colours.
window.Theme = (() => {
  const root = document.documentElement, dark = matchMedia('(prefers-color-scheme:dark)');
  let mode = null;
  try { mode = localStorage.getItem('ext-mode'); } catch {}
  const apply = () => {
    const host = root.dataset.theme; // set by an app this page is embedded in, used until the person chooses
    const on = mode === 'dark' || (mode !== 'light' && (!mode && host ? host === 'dark' : dark.matches));
    const look = on ? 'dark' : 'light';
    if (root.dataset.look !== look) root.dataset.look = look;
    root.style.setProperty('color-scheme', look, 'important');
  };
  apply();
  dark.addEventListener('change', apply);
  const watch = new MutationObserver(apply);
  watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  return { get: () => mode || 'system', set(m) { mode = m; try { localStorage.setItem('ext-mode', m); } catch {} apply(); } };
})();
