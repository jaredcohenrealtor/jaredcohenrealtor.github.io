/*
 * The site's own home search (listings.html) and listing page (home.html),
 * from the MLS PIN IDX download that scripts/idx-import.mjs sends to the
 * Cloudflare Worker (GET /listings).
 *
 * Fail-safe: if the data is missing, more than 3 days old (MLS PIN Rules
 * 10.3(c)(v)) or can't load, listings.html keeps the BoldTrail search widget
 * ([data-search-fallback]) and home.html says the home isn't available here.
 * Stale listings are never shown.
 *
 * listings.html: filters live in the URL (?town=Newton&town=Needham&min=…
 * &max=…&beds=…&baths=…&type=…&sort=…&page=…), so a search can be shared and
 * the back button works. Cards link to /home.html?mls=<number>.
 */
(function () {
  "use strict";

  var C = window.ListingCards;
  var search = document.querySelector("[data-search]");
  var detail = document.querySelector("[data-listing-detail]");
  if ((!search && !detail) || !window.fetch || !C) return;

  var PER_PAGE = 24;
  var LAST_SEARCH = "jc-last-search";   // sessionStorage: the search page's last URL, for "Back to search"
  var dateTime = new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York"
  });

  function load() {
    return fetch(C.API + "/listings")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || d.stale || !Array.isArray(d.listings) || !d.listings.length) return null;
        // Double-check the age here too: never show data older than MLS PIN allows
        if (!(Date.now() - Date.parse(d.dataAsOf) <= C.MAX_AGE_MS)) return null;
        return d;
      })
      .catch(function () { return null; });
  }

  function updatedLine(d) {
    return "Listing data last updated " + dateTime.format(new Date(d.dataAsOf)) +
      ". Listings are courtesy of MLS PIN and the listing brokers named on each home.";
  }

  function num(v) {
    var n = Number(v);
    return v !== null && v !== "" && isFinite(n) && n > 0 ? n : 0;
  }

  function bathsTotal(l) {
    if (l.bathsFull !== undefined) return Number(l.bathsFull || 0) + 0.5 * Number(l.bathsHalf || 0);
    return Number(l.baths || 0);
  }

  function safeId(v) { return String(v || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 20); }

  function storageSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function storageGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }

  // ---- Search page -----------------------------------------------------------
  function initSearch(d) {
    var form = search.querySelector("[data-search-form]");
    var grid = search.querySelector("[data-search-results]");
    var countEl = search.querySelector("[data-search-count]");
    var pager = search.querySelector("[data-search-pager]");
    var prev = pager.querySelector("[data-page-prev]");
    var next = pager.querySelector("[data-page-next]");
    var pageLabel = pager.querySelector("[data-page-label]");
    var resultsTop = search.querySelector("[data-search-top]");
    var all = d.listings;

    // Swap the BoldTrail widget out for the site's own search
    var fallback = document.querySelector("[data-search-fallback]");
    if (fallback) {
      fallback.hidden = true;
      var slot = fallback.querySelector("[data-embed]");
      if (slot) slot.replaceChildren();
    }
    search.hidden = false;
    search.querySelector("[data-search-updated]").textContent = updatedLine(d);

    function readUrl() {
      var p = new URLSearchParams(window.location.search);
      return {
        towns: p.getAll("town").filter(function (t) { return C.AREAS.indexOf(t) !== -1; }),
        min: num(p.get("min")),
        max: num(p.get("max")),
        beds: num(p.get("beds")),
        baths: num(p.get("baths")),
        type: p.get("type") || "",
        sort: ["newest", "price-asc", "price-desc"].indexOf(p.get("sort")) !== -1 ? p.get("sort") : "newest",
        page: Math.max(1, Math.floor(num(p.get("page"))) || 1)
      };
    }

    function readForm() {
      var fd = new FormData(form);
      return {
        towns: fd.getAll("town").map(String),
        min: num(fd.get("min")),
        max: num(fd.get("max")),
        beds: num(fd.get("beds")),
        baths: num(fd.get("baths")),
        type: String(fd.get("type") || ""),
        sort: String(fd.get("sort") || "newest"),
        page: 1
      };
    }

    function writeForm(s) {
      Array.prototype.forEach.call(form.elements, function (el) {
        if (el.name === "town") el.checked = s.towns.indexOf(el.value) !== -1;
        else if (el.name && el.tagName === "SELECT") {
          var v = el.name === "type" || el.name === "sort" ? s[el.name] : String(s[el.name] || "");
          el.value = v;
          if (el.value !== v) el.selectedIndex = 0;   // a value that isn't an option
        }
      });
    }

    function query(s) {
      var p = new URLSearchParams();
      s.towns.forEach(function (t) { p.append("town", t); });
      ["min", "max", "beds", "baths"].forEach(function (k) { if (s[k]) p.set(k, String(s[k])); });
      if (s.type) p.set("type", s.type);
      if (s.sort !== "newest") p.set("sort", s.sort);
      if (s.page > 1) p.set("page", String(s.page));
      var q = p.toString();
      return window.location.pathname + (q ? "?" + q : "");
    }

    function matches(l, s) {
      if (s.towns.length && !s.towns.some(function (t) { return (l.areas || []).indexOf(t) !== -1; })) return false;
      if (s.min && !(l.price >= s.min)) return false;
      if (s.max && !(l.price <= s.max)) return false;
      if (s.beds && !(Number(l.beds) >= s.beds)) return false;
      if (s.baths && !(bathsTotal(l) >= s.baths)) return false;
      if (s.type && l.type !== s.type) return false;
      return true;
    }

    var sorters = {
      "newest": function (a, b) { return Number(b.mls) - Number(a.mls); },
      "price-asc": function (a, b) { return a.price - b.price; },
      "price-desc": function (a, b) { return b.price - a.price; }
    };

    function render(s) {
      var found = all.filter(function (l) { return matches(l, s); }).sort(sorters[s.sort]);
      var pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
      if (s.page > pages) s.page = pages;
      var shown = found.slice((s.page - 1) * PER_PAGE, s.page * PER_PAGE);

      var where = s.towns.length ? " in " + s.towns.join(", ") : "";
      countEl.textContent = found.length === 1 ? "1 home for sale" + where
        : found.length + " homes for sale" + where;

      var frag = document.createDocumentFragment();
      shown.forEach(function (l) {
        frag.appendChild(C.card(l, {
          href: "/home.html?mls=" + encodeURIComponent(l.mls),
          headingLevel: 3,
          photo: l.photos > 0 ? {
            src: C.photoUrl(l, 0, 800),
            srcset: C.photoUrl(l, 0, 400) + " 400w, " + C.photoUrl(l, 0, 800) + " 800w",
            sizes: "(min-width: 62.5em) 22rem, (min-width: 40em) 45vw, 100vw"
          } : null
        }));
      });
      grid.replaceChildren(frag);
      search.querySelector("[data-search-empty]").hidden = found.length > 0;

      pager.hidden = pages < 2;
      prev.disabled = s.page <= 1;
      next.disabled = s.page >= pages;
      pageLabel.textContent = "Page " + s.page + " of " + pages;
      state = s;
      storageSet(LAST_SEARCH, query(s));
    }

    var state = readUrl();
    writeForm(state);
    render(state);
    window.history.replaceState(null, "", query(state));

    function onChange() {
      var s = readForm();
      window.history.replaceState(null, "", query(s));
      render(s);
    }
    form.addEventListener("change", onChange);
    // The sort menu sits above the results, outside the form (form="search-form")
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!form.contains(el)) el.addEventListener("change", onChange);
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var s = readForm();
      window.history.replaceState(null, "", query(s));
      render(s);
      resultsTop.focus();
    });
    form.addEventListener("reset", function () {
      // Let the form clear itself first, then show everything
      window.setTimeout(function () {
        var s = readForm();
        window.history.replaceState(null, "", query(s));
        render(s);
      }, 0);
    });

    function goTo(page) {
      var s = Object.assign({}, state, { page: page });
      window.history.pushState(null, "", query(s));
      render(s);
      resultsTop.scrollIntoView({ block: "start" });
      resultsTop.focus({ preventScroll: true });
    }
    prev.addEventListener("click", function () { goTo(state.page - 1); });
    next.addEventListener("click", function () { goTo(state.page + 1); });
    window.addEventListener("popstate", function () {
      var s = readUrl();
      writeForm(s);
      render(s);
    });
  }

  // ---- Listing page (home.html?mls=…) ------------------------------------------
  function text(sel, value) {
    var el = detail.querySelector(sel);
    if (el) el.textContent = value;
    return el;
  }

  function factsList(l) {
    var rows = [
      ["Status", l.status],
      ["List price", C.price(l)],
      ["Property type", l.type],
      ["Style", l.style],
      ["Bedrooms", l.beds],
      ["Bathrooms", l.bathsFull !== undefined
        ? l.bathsFull + " full" + (Number(l.bathsHalf) > 0 ? ", " + l.bathsHalf + " half" : "")
        : l.baths],
      ["Living area", l.sqft ? Number(l.sqft).toLocaleString("en-US") + " sq ft" : null],
      ["Lot size", l.acres ? l.acres + " acres" : null],
      ["Year built", l.yearBuilt],
      ["Town", l.town],
      ["Neighborhood", l.neighborhood && l.neighborhood !== l.town ? l.neighborhood : null],
      ["MLS #", l.mls],
      ["Listing agent", l.agent],
      ["Listing office", l.office]
    ];
    var dl = document.createDocumentFragment();
    rows.forEach(function (r) {
      if (r[1] === undefined || r[1] === null || r[1] === "") return;
      var div = document.createElement("div");
      var dt = document.createElement("dt");
      var dd = document.createElement("dd");
      dt.textContent = r[0];
      dd.textContent = String(r[1]);
      div.appendChild(dt);
      div.appendChild(dd);
      dl.appendChild(div);
    });
    return dl;
  }

  function gallery(l) {
    var wrap = detail.querySelector("[data-detail-gallery]");
    var count = Math.min(Number(l.photos) || 0, 40);
    var main = wrap.querySelector("[data-gallery-main]");
    var thumbs = wrap.querySelector("[data-gallery-thumbs]");
    var label = C.address(l);
    if (!count) {
      wrap.classList.add("is-empty");
      main.remove();
      thumbs.remove();
      return;
    }

    function show(n) {
      main.src = C.photoUrl(l, n, 1200);
      main.srcset = C.photoUrl(l, n, 800) + " 800w, " + C.photoUrl(l, n, 1200) + " 1200w";
      main.alt = "Photo " + (n + 1) + " of " + count + ", " + label;
      Array.prototype.forEach.call(thumbs.children, function (b, i) {
        b.setAttribute("aria-pressed", i === n ? "true" : "false");
      });
    }

    main.addEventListener("error", function () {
      wrap.classList.add("is-empty");
      main.hidden = true;
    });

    if (count > 1) {
      for (var i = 0; i < count; i++) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "gallery__thumb";
        b.setAttribute("aria-label", "Show photo " + (i + 1) + " of " + count);
        var img = document.createElement("img");
        img.src = C.photoUrl(l, i, 200);
        img.alt = "";
        img.width = 200;
        img.height = 133;
        img.loading = "lazy";
        img.addEventListener("error", function () { this.parentNode.remove(); });
        b.appendChild(img);
        b.addEventListener("click", show.bind(null, i));
        thumbs.appendChild(b);
      }
    } else {
      thumbs.remove();
    }
    show(0);
  }

  function initDetail(d) {
    var mls = safeId(new URLSearchParams(window.location.search).get("mls"));
    var l = d && mls ? d.listings.filter(function (x) { return x.mls === mls; })[0] : null;
    var back = detail.querySelector("[data-back-to-search]");
    if (back && storageGet(LAST_SEARCH)) back.href = storageGet(LAST_SEARCH);

    if (!l) {
      text("[data-detail-title]", "This home isn't available here right now");
      detail.querySelector("[data-detail-missing]").hidden = false;
      return;
    }

    var place = C.place(l);
    document.title = C.address(l) + ", " + l.town + " | Jared Cohen, MA REALTOR®";
    text("[data-detail-title]", C.address(l));
    text("[data-detail-place]", place);
    text("[data-detail-price]", C.price(l));
    var status = text("[data-detail-status]", l.status);
    status.className += " listing-card__status--" + C.statusKind(l.status);
    status.hidden = false;
    detail.querySelector("[data-detail-price-block]").hidden = false;
    var facts = detail.querySelector("[data-detail-facts]");
    var quick = C.facts(l);
    facts.textContent = quick.join(" · ");
    detail.querySelector("[data-detail-list]").replaceChildren(factsList(l));
    var remarks = detail.querySelector("[data-detail-remarks]");
    if (l.remarks) remarks.querySelector("p").textContent = l.remarks;
    else remarks.remove();
    text("[data-detail-credit]", C.credit(l));
    text("[data-detail-updated]", updatedLine(d));
    detail.querySelector("[data-detail-ask]").href =
      "/contact.html?from=home&listing=" + encodeURIComponent(l.mls);
    gallery(l);
    detail.querySelector("[data-detail-found]").hidden = false;
  }

  load().then(function (d) {
    if (search && d) initSearch(d);
    if (detail) initDetail(d);
  });
})();
