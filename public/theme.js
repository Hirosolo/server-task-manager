// Dark (default) or light, remembered on this PC. Loaded in <head> so the page never flashes the wrong one.
(() => {
  const read = () => { try { return localStorage.getItem('theme') === 'light' ? 'light' : 'dark'; } catch (_) { return 'dark'; } };
  function apply(theme) {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="color-scheme"]').content = theme;
    window.chrome?.webview?.postMessage(theme);   // the Windows app matches its title bar
    const b = document.getElementById('theme');
    if (b) { const next = theme === 'dark' ? 'light' : 'dark'; b.setAttribute('aria-label', `Switch to ${next} mode`); b.title = `${next === 'light' ? 'Light' : 'Dark'} mode`; }
  }
  apply(read());
  addEventListener('DOMContentLoaded', () => {
    apply(read());
    document.getElementById('theme').addEventListener('click', () => {
      const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', theme); } catch (_) {}
      apply(theme);
    });
  });
})();
