// The neighbourhood and topic pages: "Show phone", and the same anonymous counting as the main page (visits, new or
// returning, and call taps, on the public site only; a device that opened the site with #nocount is never counted).
(function () {
  var me = document.currentScript, code = (me && me.getAttribute("data-counter")) || "";
  var hosts = ["lakewoodnjrentals.com", "www.lakewoodnjrentals.com"];
  // the same two functions as in site/search-core.js (tests/test_pages.py checks they match)
  function dayOf(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function visitKind(firstDay, today) { return firstDay && firstDay < today ? "returning" : "new"; }
  function flag() { try { return localStorage.getItem("skipgc"); } catch (e) { return null; } }
  function paint() {
    document.getElementById("countNote").hidden = flag() !== "t";
    document.getElementById("countLine").hidden = !code;
  }
  function applySwitch() {
    if (location.hash !== "#nocount" && location.hash !== "#count") return;
    try {
      if (location.hash === "#nocount") localStorage.setItem("skipgc", "t"); else localStorage.removeItem("skipgc");
    } catch (e) {}
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    paint();
  }
  window.addEventListener("hashchange", applySwitch); applySwitch(); paint();
  if (code && hosts.indexOf(location.hostname.toLowerCase()) !== -1 && flag() !== "t") {
    var sc = document.createElement("script");
    sc.async = true; sc.src = "https://gc.zgo.at/count.v5.js"; sc.crossOrigin = "anonymous";
    sc.integrity = "sha384-atnOLvQb9t+jTSipvd75X2yginT4PjVbqDdlJAmxMm+wYElFmeR6EmLP5bYeoRVQ";
    sc.setAttribute("data-goatcounter", "https://" + code + ".goatcounter.com/count");
    // new or returning: the day of the first visit stays in this browser; a browser that cannot keep it is not counted
    sc.onload = function () {
      var first, today = dayOf(new Date());
      try { first = localStorage.getItem("lr-first"); if (!first) localStorage.setItem("lr-first", today); } catch (e) { return; }
      if (flag() !== "t" && window.goatcounter && window.goatcounter.count) {
        window.goatcounter.count({ path: "visitor: " + visitKind(first, today), title: "Visitor", event: true });
      }
    };
    document.head.appendChild(sc);
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest(".phone");
    if (!t) return;
    if (t.tagName === "BUTTON") {                       // reveal the number as a call link
      var number = atob(t.getAttribute("data-p")).split("").reverse().join("");
      var a = document.createElement("a");
      a.className = "phone"; a.href = "tel:" + number.replace(/[^0-9+]/g, ""); a.textContent = number;
      a.setAttribute("data-area", t.getAttribute("data-area") || "unknown");
      t.replaceWith(a); a.focus();
    } else if (flag() !== "t" && window.goatcounter && window.goatcounter.count) {
      window.goatcounter.count({ path: "call: " + (t.getAttribute("data-area") || "unknown"), title: "Call tap", event: true });
    }
  });
})();
