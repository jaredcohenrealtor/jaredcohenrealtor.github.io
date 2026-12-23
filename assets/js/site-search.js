/*
 * Switches the site's search entry points from Jared's eXp search site to
 * the site's own search, but only while fresh MLS PIN data exists (the
 * Worker's GET /listings/status; at most 3 days old). Otherwise nothing
 * changes and the eXp links and BoldTrail widget stay.
 *
 * When the data is fresh:
 *   - town tiles (Home) and town chips (Search Homes, About) link to
 *     /listings.html?town=<town> in the same tab, instead of the eXp town
 *     pages in a new tab, and the hint lines under them say so;
 *   - the homepage search section shows its quick-search form
 *     ([data-quick-search]) instead of the BoldTrail widget
 *     ([data-search-fallback]).
 * listings.html itself is handled by listings.js.
 */
(function () {
  "use strict";

  var API = "https://jared-realtor-leads.jaredcohenrealtor.workers.dev";
  var EXP = "jaredcohen.exprealty.com";
  if (!window.fetch) return;

  var links = document.querySelectorAll('a.town-tile[href*="' + EXP + '"], a.chip[href*="' + EXP + '"]');
  var quick = document.querySelector("[data-quick-search]");
  if (!links.length && !quick) return;

  function townOf(a) {
    var name = a.querySelector(".town-tile__name");
    return (name ? name.textContent : a.firstChild && a.firstChild.textContent || "").trim();
  }

  function retarget(a) {
    var town = townOf(a);
    if (!town) return;
    a.href = "/listings.html?town=" + encodeURIComponent(town);
    a.removeAttribute("target");
    a.removeAttribute("rel");
    Array.prototype.forEach.call(a.querySelectorAll(".visually-hidden, .chip__icon, [aria-hidden='true']"), function (el) {
      el.remove();
    });
    if (a.classList.contains("chip")) {
      var hidden = document.createElement("span");
      hidden.className = "visually-hidden";
      hidden.textContent = " homes for sale";
      a.appendChild(hidden);
    }
  }

  function switchOver() {
    Array.prototype.forEach.call(links, retarget);
    Array.prototype.forEach.call(document.querySelectorAll(".chip-hint, [data-town-hint]"), function (p) {
      p.textContent = "Pick a town to see its homes for sale.";
    });
    if (quick) {
      var fallback = document.querySelector("[data-search-fallback]");
      if (fallback) {
        fallback.hidden = true;
        var slot = fallback.querySelector("[data-embed]");
        if (slot) slot.replaceChildren();
      }
      quick.hidden = false;
    }
  }

  fetch(API + "/listings/status")
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (s) {
      if (s && s.fresh === true && Date.now() - Date.parse(s.dataAsOf) <= 72 * 3600 * 1000) switchOver();
    })
    .catch(function () { /* keep the eXp links and the widget */ });
})();
