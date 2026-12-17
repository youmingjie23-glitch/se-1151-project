const suiteTheme = (() => {
  const key = "se1151_theme";
  const preference = matchMedia("(prefers-color-scheme: dark)");
  const current = () => document.documentElement.dataset.theme;
  function savedTheme() {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function apply(theme) {
    document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
    document.dispatchEvent(new Event("suite-theme-change"));
  }
  function restore() {
    const saved = savedTheme();
    apply(saved === "dark" || saved === "light" ? saved : preference.matches ? "dark" : "light");
  }
  restore();
  preference.addEventListener("change", restore);
  window.addEventListener("storage", event => { if (event.key === key) restore(); });
  return {
    current,
    toggle() {
      const next = current() === "dark" ? "light" : "dark";
      try { localStorage.setItem(key, next); } catch {}
      apply(next);
    },
  };
})();
