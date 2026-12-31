// The downloads page: the Remote URL for the userscripts. Made from the page's own address, so the site works at any address.
(function () {
  "use strict";
  const box = document.getElementById("address"), button = document.getElementById("copy");
  box.value = new URL("art/", location.href).href;
  box.onfocus = () => box.select();
  button.onclick = async () => {
    try { await navigator.clipboard.writeText(box.value); button.textContent = "Copied"; } catch { box.select(); } // no clipboard without HTTPS: select it instead
  };
})();
