// Theme: follows the system until the user picks one, then keeps the pick.
// A plain script in <head>, so the page never flashes the wrong theme first.
{
  const KEY = "artifacts-theme";
  const root = document.documentElement;
  const lightSystem = matchMedia("(prefers-color-scheme: light)");
  const picked = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const apply = () => { root.dataset.theme = picked() ?? (lightSystem.matches ? "light" : "dark"); };
  apply();
  lightSystem.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("theme").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem(KEY, next); } catch { /* private mode: this visit only */ }
    });
  });
}
