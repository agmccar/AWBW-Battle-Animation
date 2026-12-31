// The Theme menu at the top right of each page. Loaded in <head>, so a saved theme applies before the page is drawn. site.css has the colors.
(function () {
  "use strict";
  const KEY = "sprite_tester_theme", root = document.documentElement;
  const saved = () => { try { const t = localStorage.getItem(KEY); return t === "light" || t === "dark" ? t : "auto"; } catch { return "auto"; } }; // storage can be blocked
  const apply = (theme) => { if (theme === "auto") delete root.dataset.theme; else root.dataset.theme = theme; };
  apply(saved());

  document.addEventListener("DOMContentLoaded", () => {
    const label = document.createElement("label"), menu = document.createElement("select");
    label.id = "theme"; label.append("Theme ", menu);
    for (const [value, text] of [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]]) menu.add(new Option(text, value));
    menu.value = saved();
    menu.onchange = () => { apply(menu.value); try { localStorage.setItem(KEY, menu.value); } catch { /* it then lasts until the page closes */ } };
    document.body.prepend(label);
    // the Back button can show a page as it was before the theme changed on another one
    window.addEventListener("pageshow", (e) => { if (e.persisted) { menu.value = saved(); apply(menu.value); } });
  });
})();
