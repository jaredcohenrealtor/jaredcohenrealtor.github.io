# www.jaredcohenrealtor.com

Live at **https://www.jaredcohenrealtor.com** (served by GitHub Pages from this repo, `jaredcohenrealtor.github.io`).

Website for **Jared Cohen | MA REALTOR®**, Castles Unlimited team, brokered by eXp Realty.
It's a plain static site (HTML, CSS and vanilla JS) hosted on GitHub Pages. There's no framework and no build step: every file is served exactly as it is.

## Preview while you edit

```
npm install        # first time only
npm run serve      # http://localhost:5500 — reloads on every save
```

View it in VS Code with `Ctrl+Shift+P` → **Simple Browser: Show** → `http://localhost:5500`, or open that address in Chrome.
Always use the server rather than double-clicking an `.html` file, because the shared header and footer only load over HTTP.

## How to edit common things

| I want to… | Edit this |
|---|---|
| Change the menu or footer (every page) | `partials/header.html` / `partials/footer.html`. If you add or remove a menu link, also update the `<noscript>` links on each page. |
| Change colors, fonts, spacing | The tokens at the top of `assets/css/styles.css` (section 1) |
| Change a page's text | That page's `.html` file |
| Add a new guide (PDF) | Ask Claude: `/add-guide path/to/file.pdf` |
| Change a guide's title, date or description | `assets/js/guides-data.js` **and** that guide's page in `guides/` |
| Add a new page | Ask Claude: `/new-page <name>` |
| Swap or add a photo | Put the original in `assets/_source/` (photos of me: `imagesOfMe/`, homes and places: `imagesOfProperties/`), list it in `scripts/optimize-images.mjs`, run `npm run images`. Stock (Pexels) photos are for mood only: never label one as a listing, a sale, or a town. |
| Turn the scroll-in animation on or off for a block | Add or remove `data-reveal` on it (or `data-reveal-stagger` on a list). Visitors who turn on "reduce motion" never see animation. |
| Change the domain (e.g. to a custom domain) | Edit `domain` in `site.config.json`, run `npm run set-domain`, then add the domain to the Cloudflare Worker's allowed origins |
| Check everything before publishing | `npm run validate`, or ask Claude: `/check-site` |
| Add, update or remove a featured home | `assets/data/featured.json` (see "Featured homes" below) |

## Folders

- `partials/`: the shared header and footer, loaded onto every page
- `guides/`: one page per guide, each with a download form
- `assets/css`, `assets/js`: the single stylesheet and the scripts
- `assets/images/`: optimized WebP images (generated, don't hand-edit)
- `assets/guides/`: optimized guide PDFs
- `assets/_source/`: original full-size files. Not committed or published.
- `internal/`: the style guide (http://localhost:5500/internal/styleguide.html), the guide template and the favicon/share-image sources. Local only: not committed or published.
- `scripts/`: dev-only helpers (image/PDF optimization, validation, domain switch)

## Publishing

Work happens on the `dev` branch. GitHub Pages publishes only `main`, so merging `dev` into `main` is what makes changes live.
Merge into `main` only when you're ready to publish.

## Home search (MLS PIN IDX download)

`listings.html` has the site's own search, and `home.html?mls=…` shows one home. Both run on MLS PIN's free
"Manual IDX Download". **They only appear while that data is at most 3 days old** (MLS PIN's rule). Otherwise the
page quietly falls back to the BoldTrail widget and the eXp town links, as before.

**Before it can go live:**
1. Written permission from eXp's MA broker for an IDX display (MLS PIN Rules §10.3(c)(vi)).
2. Ask MLS PIN Data Services (dataservices@mlspin.com, 800-695-3000 x7112) two things: may a script fetch the
   download on a schedule, and may photos be shown straight from media.mlspin.com?
3. Cloudflare: in the Worker's settings add the secret `IMPORT_KEY` (any long random string), and keep a copy in
   `~/.config/jaredcohenrealtor/idx-import-key` on your computer (never in this repo). The `SITE_DATA` KV binding is
   the same one the Instagram grid uses.

**Refreshing the listings (at least every 3 days; daily is safer):**
1. Pinergy → Tools → IDX Downloads: download the on-market listings and the agent and office rosters into
   `assets/_source/idx/` (not committed).
2. `npm run idx` checks and prepares them, and prints how many homes each town has. `npm run idx -- --upload` sends
   them to the site.

The first real download may need the column names in `scripts/idx-import.mjs` (FIELDS) adjusted; the script says
which ones it couldn't find. `npm run test:idx` tests its filtering.

## Featured homes

The "Featured homes" section (Home and Search Homes) shows Castles Unlimited team listings from
`assets/data/featured.json`. It stays hidden while that list is empty.

- **Only with written consent.** MLS PIN Rules §2.8 require the listing broker's prior written consent to advertise
  another agent's listing. Get a written OK from the listing agent and eXp (photos included) before adding one, and
  keep the emails.
- **Each entry** needs: `mls`, `status` (exactly as in the MLS, e.g. "Active", "Under Agreement"), `type`, `price`
  (a number), `street`, `unit` (if any), `town`, `state`, `zip`, `beds`, `baths` (or `bathsFull` + `bathsHalf`),
  `sqft`, `agent`, `office` ("Castles Unlimited, eXp Realty"), `consent` (the date of the written OK), `updated`,
  and optionally `photo` (an image made by `npm run images` with 400 and 800 widths, e.g.
  `"places/featured-12-sample-road"`).
- **Keep it current:** update or remove a listing within 3 days of any change in the MLS. A listing whose status
  isn't active or under agreement (e.g. "Sold") is hidden automatically, and so is one missing a required detail or
  its consent date.
- "Ask about this home" opens the contact form with the MLS number in the message and in the BoldTrail note.

## Lead forms

The contact form and the guide-download forms post to a Cloudflare Worker, which creates the contact in BoldTrail.
The BoldTrail API token lives only in the Worker's secret settings. **Never put a token or password in this repo**, because everything here is public.
