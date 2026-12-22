/*
 * Builds listing cards (.listing-card) for featured homes (featured.js) and
 * the home search (listings.js). Shared, so every card shows the same
 * required details.
 *
 * MLS PIN requires these on every listing an IDX site displays (Rules
 * 10.3(c)(ii), Attachment C): property type, status, listing number, street
 * number and name, unit, town, state, list price, listing office and listing
 * agent. The card shows all of them. The data is never reworded, only
 * formatted (e.g. 1250000 -> $1,250,000).
 *
 * Listing fields used (the same for featured.json and the search data):
 *   mls, status, type, price, street, unit, town, neighborhood, state, zip,
 *   beds, baths | bathsFull + bathsHalf, sqft, agent, office
 *
 *   window.ListingCards.card(listing, {
 *     href: "…",              // where the card's title link goes
 *     cta: "Ask about this home",   // optional visible call to action
 *     headingLevel: 3,         // the title's heading level (default 3)
 *     photo: { src, srcset, sizes } // optional; decorative (alt="")
 *   })
 *
 * Also shared: ListingCards.API, MAX_AGE_MS, AREAS and photoUrl().
 */
(function () {
  "use strict";

  var money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  var count = new Intl.NumberFormat("en-US");

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function present(v) { return v !== null && v !== undefined && v !== ""; }

  function plural(n, one, many) { return count.format(n) + " " + (Number(n) === 1 ? one : many); }

  function address(l) {
    return l.street + (present(l.unit) ? ", Unit " + l.unit : "");
  }

  function place(l) {
    var town = l.town + (present(l.neighborhood) && l.neighborhood !== l.town ? " (" + l.neighborhood + ")" : "");
    return town + ", " + (l.state || "MA") + (present(l.zip) ? " " + l.zip : "");
  }

  function price(l) {
    return present(l.price) && isFinite(l.price) ? money.format(Number(l.price)) : "Price on request";
  }

  function facts(l) {
    var out = [];
    if (present(l.beds)) out.push(plural(l.beds, "bed", "beds"));
    if (present(l.bathsFull)) {
      out.push(plural(l.bathsFull, "full bath", "full baths") +
        (Number(l.bathsHalf) > 0 ? ", " + plural(l.bathsHalf, "half", "half") : ""));
    } else if (present(l.baths)) {
      out.push(plural(l.baths, "bath", "baths"));
    }
    if (present(l.sqft) && Number(l.sqft) > 0) out.push(count.format(l.sqft) + " sq ft");
    return out;
  }

  // Under agreement / contingent / pending get the muted pill; everything else
  // that may be shown (active, new, price changed, back on market…) the royal one.
  function statusKind(status) {
    return /agreement|contingent|pending/i.test(status || "") ? "pending" : "active";
  }

  function credit(l) {
    return "Listed by " + l.agent + ", " + l.office;
  }

  var HOUSE = "M12 3 2 11.5h3V21h5.5v-5.5h3V21H19v-9.5h3z";

  function media(o) {
    var wrap = el("div", "listing-card__media");
    if (o.photo && o.photo.src) {
      var img = document.createElement("img");
      img.src = o.photo.src;
      if (o.photo.srcset) img.srcset = o.photo.srcset;
      if (o.photo.sizes) img.sizes = o.photo.sizes;
      img.width = 800;
      img.height = 533;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", function () { img.remove(); wrap.classList.add("is-empty"); });
      wrap.appendChild(img);
    } else {
      wrap.classList.add("is-empty");
    }
    // Shown when there's no photo (or it fails to load)
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "listing-card__placeholder");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", HOUSE);
    svg.appendChild(path);
    wrap.appendChild(svg);
    return wrap;
  }

  function card(l, o) {
    o = o || {};
    var article = el("article", "listing-card");
    article.appendChild(media(o));

    var status = el("span", "listing-card__status listing-card__status--" + statusKind(l.status), l.status);
    article.appendChild(status);

    var body = el("div", "listing-card__body");
    body.appendChild(el("p", "listing-card__price", price(l)));

    var level = Math.min(6, Math.max(2, Number(o.headingLevel) || 3));
    var title = el("h" + level, "listing-card__title");
    var link = el("a", "listing-card__link", address(l));
    link.href = o.href || "#";
    if (o.cta) link.appendChild(el("span", "visually-hidden", ": " + o.cta.toLowerCase()));
    title.appendChild(link);
    body.appendChild(title);

    body.appendChild(el("p", "listing-card__place", place(l)));

    var f = facts(l);
    if (f.length) {
      var ul = el("ul", "listing-card__facts");
      f.forEach(function (text) { ul.appendChild(el("li", "", text)); });
      body.appendChild(ul);
    }

    body.appendChild(el("p", "listing-card__meta", (l.type || "Property") + " · MLS # " + l.mls));
    body.appendChild(el("p", "listing-card__credit", credit(l)));

    if (o.cta) {
      var cta = el("p", "listing-card__cta");
      cta.appendChild(el("span", "link-arrow", o.cta));
      cta.setAttribute("aria-hidden", "true");
      body.appendChild(cta);
    }

    article.appendChild(body);
    return article;
  }

  // Listing photos (search data only; featured homes use the site's own
  // images). MLS PIN serves them from its Media Server. ASSUMPTION
  // (2026-12-22): hotlinking is allowed and photo numbers start at 0; both
  // are waiting on MLS PIN Data Services' answer. If photos must be copied,
  // the importer copies them to R2 and only this function changes.
  function photoUrl(l, n, width) {
    var w = width || 800;
    return "https://media.mlspin.com/photo.aspx?mls=" + encodeURIComponent(l.mls) +
      "&n=" + (n || 0) + "&w=" + w + "&h=" + Math.round(w * 2 / 3);
  }

  window.ListingCards = {
    // The Cloudflare Worker that serves the site's data (and takes the forms)
    API: "https://jared-realtor-leads.jaredcohenrealtor.workers.dev",
    // MLS PIN Rules 10.3(c)(v): listing data at most 3 days old
    MAX_AGE_MS: 72 * 3600 * 1000,
    // The service area, in the site's usual order (CLAUDE.md "Brand facts")
    AREAS: ["Newton", "Needham", "Brookline", "Chestnut Hill", "Natick", "Waltham", "Brighton", "Allston", "Watertown", "Wellesley"],
    photoUrl: photoUrl,
    card: card,
    address: address,
    place: place,
    price: price,
    facts: facts,
    credit: credit,
    statusKind: statusKind,
    // The page's own slug, for ?from= on contact links (index, listings, home…)
    pageSlug: function () {
      return window.location.pathname.split("/").pop().replace(/\.html$/, "") || "index";
    }
  };
})();
