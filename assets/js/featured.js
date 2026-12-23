/*
 * Featured homes: Castles Unlimited team listings shown with written consent
 * (owner's choice 2026-12-22; MLS PIN Rules 2.8 need the listing broker's
 * prior written consent). The list is /assets/data/featured.json, edited by
 * hand (see README "Featured homes"); RAS checks each listing nightly and
 * asks Jared to update or remove it when its status or price changes.
 *
 *   <section … data-featured hidden>
 *     <div class="listing-grid" data-featured-list data-heading-level="3"></div>
 *   </section>
 *
 * The section stays hidden while the list is empty or can't load. A listing
 * is shown only if it has every required detail and its consent date, and
 * only while its status is one MLS PIN allows on a public site (active or
 * under agreement), so a sold or withdrawn entry disappears by itself.
 */
(function () {
  "use strict";

  var sections = document.querySelectorAll("[data-featured]");
  if (!sections.length || !window.fetch || !window.ListingCards) return;

  var REQUIRED = ["mls", "status", "type", "price", "street", "town", "agent", "office", "consent"];
  var SHOWABLE = /^(active|new|price changed|back on market|extended|reactivated|under agreement|contingent)$/i;

  function showable(l) {
    return l && REQUIRED.every(function (k) { return l[k] !== undefined && l[k] !== null && l[k] !== ""; }) &&
      SHOWABLE.test(String(l.status).trim());
  }

  // featured.json "photo" is an image base under /assets/images/, made by
  // `npm run images` with 400 and 800 widths (e.g. "places/featured-12-elm-st").
  function photo(base) {
    if (!base) return null;
    var b = "/assets/images/" + base;
    return {
      src: b + "-800.webp",
      srcset: b + "-400.webp 400w, " + b + "-800.webp 800w",
      sizes: "(min-width: 62.5em) 22rem, (min-width: 40em) 45vw, 100vw"
    };
  }

  function render(data) {
    var listings = (data && Array.isArray(data.listings) ? data.listings : []).filter(showable);
    if (!listings.length) return;
    var from = window.ListingCards.pageSlug();

    Array.prototype.forEach.call(sections, function (section) {
      var grid = section.querySelector("[data-featured-list]");
      if (!grid) return;
      var level = grid.getAttribute("data-heading-level") || 3;
      var frag = document.createDocumentFragment();
      listings.forEach(function (l) {
        frag.appendChild(window.ListingCards.card(l, {
          href: "/contact.html?from=" + encodeURIComponent(from) + "&listing=" + encodeURIComponent(l.mls),
          cta: "Ask about this home",
          headingLevel: level,
          photo: photo(l.photo)
        }));
      });
      grid.replaceChildren(frag);
      section.hidden = false;
    });
  }

  fetch("/assets/data/featured.json", { cache: "no-cache" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(render)
    .catch(function () { /* stay hidden */ });
})();
