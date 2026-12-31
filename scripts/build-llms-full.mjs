// Builds /llms-full.txt: the readable text of the site's main pages and guide summaries, for AI
// assistants that read it. Run `npm run llms` after changing a page's copy or adding a guide.
// Forms, scripts, templates, iframes, noscript blocks and hidden sections are left out.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { domain } = JSON.parse(readFileSync(join(ROOT, "site.config.json"), "utf8"));
const guides = readdirSync(join(ROOT, "guides")).filter((f) => f.endsWith(".html")).sort().map((f) => `guides/${f}`);
const PAGES = ["index.html", "about.html", "buy.html", "sell.html", "newton.html", "resources.html", ...guides, "newsletter.html", "contact.html"];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", mdash: "—", ndash: "–", hellip: "…", reg: "®", copy: "©", rarr: "→", larr: "←", times: "×", middot: "·" };
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => (Number(n) === 8209 ? "-" : String.fromCodePoint(Number(n))))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);

// Remove an element (and everything inside it) wherever its opening tag matches `open`.
function dropElements(html, open) {
  let out = html, m;
  const re = new RegExp(`<(${open})\\b[^>]*>`, "i");
  while ((m = re.exec(out))) {
    const tag = m[1].toLowerCase().split(/\s/)[0];
    let depth = 0, i = m.index;
    const tagRe = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
    tagRe.lastIndex = i;
    let t, end = out.length;
    while ((t = tagRe.exec(out))) {
      if (t[0].endsWith("/>")) continue;
      depth += t[1] ? -1 : 1;
      if (depth === 0) { end = tagRe.lastIndex; break; }
    }
    out = out.slice(0, i) + out.slice(end);
  }
  return out;
}

function pageText(file) {
  const src = readFileSync(join(ROOT, file), "utf8");
  const title = decode((src.match(/<title>([\s\S]*?)<\/title>/) || [, file])[1].trim());
  let h = (src.match(/<main\b[^>]*>([\s\S]*?)<\/main>/) || [, ""])[1];
  h = h.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of ["script", "style", "template", "noscript", "svg", "iframe", "form", "picture"]) h = dropElements(h, tag);
  // Sections and blocks that start hidden (featured homes, empty states, the gated download link)
  h = dropElements(h, "(?:section|div|ul|p|form|aside)(?=[^>]*\\shidden(?:[\\s>=]))");
  h = h.replace(/<\/strong>\s*<span/gi, "</strong> · <span");
  h = h.replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, "");
  h = h
    .replace(/<h1[^>]*>/gi, "\n\n# ").replace(/<h2[^>]*>/gi, "\n\n## ").replace(/<h3[^>]*>/gi, "\n\n### ").replace(/<h4[^>]*>/gi, "\n\n#### ")
    .replace(/<\/h[1-4]>/gi, "\n")
    .replace(/<summary[^>]*>/gi, "\n\n**").replace(/<\/summary>/gi, "**\n")
    .replace(/<li[^>]*>/gi, "\n- ").replace(/<\/(p|div|section|article|figure|figcaption|dd|dt|ul|ol|details|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<img[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "");
  const body = decode(h).split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n")
    .replace(/\n- \n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const url = `${domain}/${file === "index.html" ? "" : file}`;
  return `\n\n---\n\nSource: ${url}\nPage title: ${title}\n\n${body}`;
}

const header = `# Jared Cohen | MA REALTOR® — full site text

> The readable text of www.jaredcohenrealtor.com's main pages and guide summaries, for AI assistants.
> Jared Cohen, REALTOR®, Castles Unlimited team, brokered by eXp Realty, 837 Beacon Street, Newton, MA 02459.
> MA Real Estate Salesperson License #24010203-RE-S. Phone and text 617-658-3035. jared.cohen@exprealty.com.
> A shorter summary is at ${domain}/llms.txt. Generated from the site's pages by scripts/build-llms-full.mjs.`;

const full = header + PAGES.map(pageText).join("") + "\n";

// `--check` (npm run check:llms; run before every publish): fails if llms-full.txt is stale, or if
// llms.txt is missing a sitemap page or a guide, or still names a guide file that no longer exists.
if (process.argv.includes("--check")) {
  const problems = [];
  const current = readFileSync(join(ROOT, "llms-full.txt"), "utf8");
  if (current !== full) problems.push("llms-full.txt is out of date: run `npm run llms`.");
  const llms = readFileSync(join(ROOT, "llms.txt"), "utf8");
  const sitemap = readFileSync(join(ROOT, "sitemap.xml"), "utf8");
  const SKIP = ["/privacy.html", "/accessibility.html"]; // legal pages need not be listed
  for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    if (SKIP.some((p) => url.endsWith(p))) continue;
    if (!llms.includes(`(${url})`)) problems.push(`llms.txt doesn't link ${url}`);
  }
  for (const [, , path] of llms.matchAll(/\((https?:\/\/[^)]*?\/(guides\/[^)]+\.html))\)/g)) {
    if (!guides.includes(path)) problems.push(`llms.txt links a guide that doesn't exist: ${path}`);
  }
  const updated = (llms.match(/^Last updated: (\d{4}-\d{2}-\d{2})$/m) || [])[1];
  if (!updated) problems.push('llms.txt has no "Last updated: YYYY-MM-DD" line.');
  if (problems.length) {
    console.error("llms check FAILED:\n- " + problems.join("\n- "));
    process.exit(1);
  }
  console.log(`llms check passed: llms-full.txt is current; llms.txt links every page and guide (last updated ${updated}).`);
} else {
  writeFileSync(join(ROOT, "llms-full.txt"), full);
  console.log(`Wrote llms-full.txt from ${PAGES.length} pages.`);
}
