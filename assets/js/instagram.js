/*
 * Homepage Instagram grid (owner 2026-12-22: replaces the SnapWidget embed).
 *
 * The Cloudflare Worker keeps a copy of Jared's latest posts (it calls the
 * Instagram Graph API hourly; see docs/cloudflare-worker.js, "Site data") and
 * serves each tile's image itself, because Meta's image links expire.
 *
 *   <ul class="ig-grid" data-ig-feed hidden></ul>
 *
 * Renders up to 12 square tiles, each linking to its post in a new tab, and
 * shows only full rows (at most two) for the current width: 3 columns on
 * phones, 4 from 40em, 6 from 62.5em (the grid columns in styles.css). With
 * fewer posts than one row, all of them show. If the feed can't load or is
 * empty, the list stays hidden and the "@jaredcohenrealtor on Instagram" link
 * under it is all that shows.
 */
(function () {
  "use strict";

  // The same Worker the forms post to (forms.js WORKER_URL)
  var API = "https://jared-realtor-leads.jaredcohenrealtor.workers.dev";
  var MAX_TILES = 12;
  var ROWS = 2;
  // Widest first: [media query, columns]. Keep in sync with .ig-grid in styles.css.
  var COLUMNS = [["(min-width: 62.5em)", 6], ["(min-width: 40em)", 4]];

  var list = document.querySelector("[data-ig-feed]");
  if (!list || !window.fetch) return;

  var SVG_NS = "http://www.w3.org/2000/svg";
  // Small corner badges: a play triangle for reels/videos, stacked squares for carousels
  var ICONS = {
    video: "M8 5.5v13l11-6.5z",
    carousel: "M7 3h12a2 2 0 0 1 2 2v12h-2V5H7zM3 8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
  };

  // A short, readable description from the caption: first line, no hashtags
  // or mentions, cut at a word boundary.
  function excerpt(caption) {
    var line = (caption || "").split("\n")[0]
      .replace(/[#@][\w.]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length <= 100) return line;
    return line.slice(0, 100).replace(/\s+\S*$/, "") + "…";
  }

  function kind(item) {
    if (item.product === "REELS") return "reel";
    if (item.type === "VIDEO") return "video";
    if (item.type === "CAROUSEL_ALBUM") return "carousel";
    return "post";
  }

  function badge(k) {
    var path = k === "carousel" ? ICONS.carousel : (k === "reel" || k === "video") ? ICONS.video : null;
    if (!path) return null;
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "ig-tile__badge");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", path);
    svg.appendChild(p);
    return svg;
  }

  function tile(item) {
    var k = kind(item);
    var li = document.createElement("li");
    var a = document.createElement("a");
    a.className = "ig-tile";
    a.href = item.permalink;
    a.target = "_blank";
    a.rel = "noopener";

    var img = document.createElement("img");
    img.src = API + "/instagram/img/" + encodeURIComponent(item.id);
    img.alt = item.alt || excerpt(item.caption) || "Instagram " + k;
    img.width = 400;
    img.height = 400;
    img.loading = "lazy";
    img.decoding = "async";
    // An image that fails (e.g. a post deleted since the last refresh) takes its tile with it
    img.addEventListener("error", function () {
      li.remove();
      if (!list.children.length) list.hidden = true;
      else fitRows();
    });
    a.appendChild(img);

    var icon = badge(k);
    if (icon) a.appendChild(icon);

    var hint = document.createElement("span");
    hint.className = "visually-hidden";
    hint.textContent = " (Instagram " + k + ", opens in a new tab)";
    a.appendChild(hint);

    li.appendChild(a);
    return li;
  }

  function columns() {
    for (var i = 0; i < COLUMNS.length; i++) {
      if (window.matchMedia(COLUMNS[i][0]).matches) return COLUMNS[i][1];
    }
    return 3;
  }

  // Show whole rows only, so a lone tile never sits on a row of its own
  function fitRows() {
    var tiles = list.children;
    var cols = columns();
    var shown = tiles.length < cols ? tiles.length : Math.min(ROWS, Math.floor(tiles.length / cols)) * cols;
    for (var i = 0; i < tiles.length; i++) tiles[i].hidden = i >= shown;
  }

  function render(data) {
    var items = data && Array.isArray(data.items) ? data.items : [];
    items = items.filter(function (i) {
      return i && i.id && /^https:\/\/(www\.)?instagram\.com\//.test(i.permalink || "");
    }).slice(0, MAX_TILES);
    if (!items.length) return;

    var frag = document.createDocumentFragment();
    items.forEach(function (item) { frag.appendChild(tile(item)); });
    list.replaceChildren(frag);
    fitRows();
    list.hidden = false;
    COLUMNS.forEach(function (c) {
      var mq = window.matchMedia(c[0]);
      if (mq.addEventListener) mq.addEventListener("change", fitRows);
    });
  }

  fetch(API + "/instagram")
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(render)
    .catch(function () { /* stay hidden: the profile link is the fallback */ });
})();
