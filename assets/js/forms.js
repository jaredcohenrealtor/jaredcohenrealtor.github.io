/*
 * Lead forms → Cloudflare Worker → BoldTrail.
 * Full spec: docs/lead-capture.md (local only). Handles every
 * <form data-lead-form="contact|guide|newsletter">.
 *
 * - Validates fields in the browser and shows errors next to each field.
 *   The phone is required only where its input has `required` (the contact
 *   form); on guide gates and the newsletter it's optional (owner,
 *   2026-12-23), checked only when filled in, and left out of the payload
 *   when blank.
 * - Spam: drops submissions that fill the hidden "website" field or arrive
 *   under 1.5 seconds after the first interaction (shown a normal "thanks").
 * - Sends JSON to the Worker; success only when the reply has success === true.
 * - Guide forms: on success, hide the form, reveal [data-guide-unlock], and
 *   remember the unlock in this browser (localStorage).
 * - Newsletter form (The Newton Note): its edition comes from a hidden
 *   input (newton) since 2026-12-31; the checkbox code for picking editions
 *   stays for a later second edition. The note starts with the sign-up line,
 *   whose #hashtags BoldTrail turns into contact tags on purpose (see EDITIONS).
 * - Never put API tokens here. The Worker URL is the only integration value.
 */
(function () {
  "use strict";

  var WORKER_URL = "https://jared-realtor-leads.jaredcohenrealtor.workers.dev/";
  var MIN_FILL_MS = 1500;   // measured from the first interaction with a field
  var TIMEOUT_MS = 20000;
  var DEAL_TYPES = ["buyer", "seller", "buyer,seller", "renter"];

  // Newsletter editions (newsletter.html; Jared, 2026-12-08). Since 2026-12-31
  // the page offers only The Newton Note (the newton edition, a hidden input):
  // RAS sends no "elsewhere" edition yet. BoldTrail turns
  // each #word in a note into a tag on the contact, and RAS reads those tags to
  // know who subscribed and to which edition. These are the ONLY # the site
  // puts in a note on purpose; the context block below never carries one.
  var EDITIONS = {
    newton: {
      captureMethod: "Newsletter Sign-up (Newton)",
      note: "Newsletter sign-up: Newton edition. #ras-subscribed #ras-newsletter-newton",
      thanks: "<p><strong>Thanks, you're signed up for The Newton Note.</strong> It comes every Thursday morning, and you can unsubscribe any time.</p>"
    },
    elsewhere: {
      captureMethod: "Newsletter Sign-up (Elsewhere)",
      note: "Newsletter sign-up: Elsewhere edition. #ras-subscribed #ras-newsletter-elsewhere",
      thanks: "<p><strong>Thanks, you're signed up for the Everywhere else edition.</strong> It comes once a month, and you can unsubscribe any time.</p>"
    }
  };
  // Both editions (Jared, 2026-12-08: people may pick both): both tags, one line
  var BOTH_EDITIONS = {
    captureMethod: "Newsletter Sign-up (Newton + Elsewhere)",
    note: "Newsletter sign-up: Newton and Elsewhere editions. #ras-subscribed #ras-newsletter-newton #ras-newsletter-elsewhere",
    thanks: "<p><strong>Thanks, you're signed up for both editions</strong>, Newton &amp; nearby and Everywhere else. Each comes once a month, and you can unsubscribe any time.</p>"
  };
  var TEXTS_TAG = " #ras-texts";   // added to the note only when "Text me too" is checked

  // Friendly names for ?from= values, used in capture_method / the lead note
  var PAGE_NAMES = {
    "index": "Home", "about": "About", "listings": "Search Homes",
    "resources": "Guides", "contact": "Contact", "404": "Page not found",
    "fair-housing": "Fair Housing", "privacy": "Privacy Policy", "accessibility": "Accessibility",
    "newsletter": "Newsletter", "home": "Listing details",
    "buy": "How Buying Works", "sell": "Selling Your Home", "newton": "Newton Villages",
    "index-cma": "Home (market analysis offer)", "sell-cma": "Selling Your Home (market analysis offer)",
    "listings-alerts": "Search Homes (listing alerts offer)"
  };

  // Links that carry a specific request start the message for the visitor (they can edit it)
  var FROM_MESSAGES = {
    "index-cma": "I'd like a free comparative market analysis for my home. My address is: ",
    "sell-cma": "I'd like a free comparative market analysis for my home. My address is: ",
    "listings-alerts": "I'd like email alerts for new listings. I'm looking for: "
  };

  // "Ask about this home" links (featured homes, home search) add
  // ?listing=<MLS number>. Only letters, digits and dashes are kept.
  function listingAsked() {
    return (new URLSearchParams(window.location.search).get("listing") || "")
      .replace(/[^A-Za-z0-9-]/g, "").slice(0, 20);
  }

  function pageName(slug) {
    if (!slug) return "";
    if (PAGE_NAMES[slug]) return PAGE_NAMES[slug] + " page";
    if (slug.indexOf("guide-") === 0) {
      return slug.slice(6).split("-").map(function (w) {
        return w.charAt(0).toUpperCase() + w.slice(1);
      }).join(" ") + " guide page";
    }
    return slug + " page";
  }

  // BoldTrail turns #words in notes into contact hashtags, so keep '#' out of
  // anything the site adds to the note.
  function noHash(s) { return String(s).replace(/#/g, ""); }

  function visitInfo() {
    try { return JSON.parse(sessionStorage.getItem("jc-visit")) || {}; }
    catch (e) { return {}; }
  }

  function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, val) { try { localStorage.setItem(key, val); } catch (e) { /* ignore */ } }

  // ---- Validation --------------------------------------------------------
  function digits(s) { return String(s || "").replace(/\D/g, ""); }

  function normalizePhone(s) {
    var d = digits(s);
    return d.length === 11 && d.charAt(0) === "1" ? d.slice(1) : d;
  }

  var MESSAGES = {
    first_name: "Please enter your first name.",
    last_name: "Please enter your last name.",
    email: "Please enter a valid email address, like name@example.com.",
    cell_phone_1: "Please enter a 10-digit phone number.",
    texts_need_phone: "Add a mobile number to get texts, or uncheck the text box.",
    consent: "Please check this box to continue.",
    edition: "Please choose at least one edition."
  };

  // Newsletter: the optional texts box ("Text me too"), never required
  function wantsTexts(form) {
    var box = form.querySelector('input[name="text_optin"]');
    return !!(box && box.checked);
  }

  // The editions ticked, in page order: ["newton"], ["elsewhere"] or both; a
  // hidden edition input (the page's only edition) counts as chosen
  function chosenEditions(form) {
    var boxes = form.querySelectorAll('input[name="edition"]:checked, input[type="hidden"][name="edition"]');
    var keys = [];
    for (var i = 0; i < boxes.length; i++) {
      if (EDITIONS[boxes[i].value]) keys.push(boxes[i].value);
    }
    return keys;
  }

  // What a sign-up says about its editions: capture method, note line, thanks
  function editionInfo(keys) {
    if (keys.length > 1) return BOTH_EDITIONS;
    return keys.length ? EDITIONS[keys[0]] : null;
  }

  // A fieldset of checkboxes where at least one must be ticked (the editions)
  function choiceGroup(input) {
    return input.closest ? input.closest("fieldset[data-choice-group]") : null;
  }

  // A radio group's (or choice group's) error belongs to its fieldset, so it's
  // read with the question
  function errorOwner(input) {
    return ((input.type === "radio" || choiceGroup(input)) && input.closest("fieldset[id]")) || input;
  }

  function hasError(input) {
    return !!document.getElementById(errorOwner(input).id + "-error");
  }

  function fieldError(form, input, message) {
    var owner = errorOwner(input);
    var group = owner !== input;
    var id = owner.id + "-error";
    var err = document.getElementById(id);
    if (!message) {
      if (err) err.remove();
      if (!group) input.removeAttribute("aria-invalid");
      var described = (owner.getAttribute("aria-describedby") || "").replace(id, "").trim();
      if (described) owner.setAttribute("aria-describedby", described);
      else owner.removeAttribute("aria-describedby");
      return;
    }
    if (!err) {
      err = document.createElement("p");
      err.className = "field__error";
      err.id = id;
      var container = group ? owner : (input.closest(".field, .checkbox") || input.parentNode);
      // For the checkbox row, put the error under the whole row
      if (container.classList.contains("checkbox")) container.after(err);
      else container.appendChild(err);
    }
    err.textContent = message;
    if (!group) input.setAttribute("aria-invalid", "true");
    var ids = (owner.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
    if (ids.indexOf(id) === -1) ids.push(id);
    owner.setAttribute("aria-describedby", ids.join(" "));
  }

  function checkField(form, input) {
    var name = input.name;
    var value = (input.value || "").trim();
    var problem = "";
    if (name === "consent") problem = input.checked ? "" : MESSAGES.consent;
    else if (name === "edition") problem = chosenEditions(form).length ? "" : MESSAGES.edition;
    else if (input.type === "radio") {
      var picked = form.querySelector('input[type="radio"][name="' + name + '"]:checked');
      problem = picked ? "" : (MESSAGES[name] || "Please choose one.");
    }
    else if (input.required && !value) problem = MESSAGES[name] || "This field is required.";
    // Optional phone (newsletter): "Text me too" needs a number to text
    else if (name === "cell_phone_1" && !value && wantsTexts(form)) problem = MESSAGES.texts_need_phone;
    else if (name === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) problem = MESSAGES.email;
    else if (name === "cell_phone_1" && value && normalizePhone(value).length !== 10) problem = MESSAGES.cell_phone_1;
    fieldError(form, input, problem);
    return !problem;
  }

  function validate(form) {
    var inputs = form.querySelectorAll("input, select, textarea");
    var firstBad = null;
    var groups = {};
    for (var i = 0; i < inputs.length; i++) {   // in page order, so the first problem gets focus
      var input = inputs[i];
      var grouped = (input.type === "radio" && input.required) || choiceGroup(input);
      // The phone is checked even when optional: a filled-in number must be
      // 10 digits, and the texts box needs one
      if (!input.required && !grouped && input.name !== "cell_phone_1") continue;
      if (grouped) {   // check each radio or choice group once
        if (groups[input.name]) continue;
        groups[input.name] = true;
      }
      if (!checkField(form, input) && !firstBad) firstBad = input;
    }
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  // ---- Payload -----------------------------------------------------------
  // The page on this site the visitor was on just before this one, if any
  function previousPage() {
    try {
      var ref = new URL(document.referrer);
      if (ref.host !== window.location.host) return "";
      var file = ref.pathname.split("/").pop().replace(/\.html$/, "") || "index";
      return pageName(ref.pathname.indexOf("/guides/") === 0 ? "guide-" + file : file);
    } catch (e) { return ""; }
  }

  function contextBlock(extraLines) {
    var visit = visitInfo();
    var from = new URLSearchParams(window.location.search).get("from");
    var lines = ["---", "Submitted from: " + window.location.origin + window.location.pathname];
    lines.push("Came from: " + (from ? pageName(from) : (previousPage() || "direct")));
    lines.push("Found the site via: " + (visit.referrer || "direct") +
      (visit.landing ? " (landed on " + visit.landing + ")" : ""));
    if (visit.utm) lines.push("Campaign: " + visit.utm);
    return lines.concat(extraLines || []).map(noHash).join("\n");
  }

  function buildPayload(form) {
    var kind = form.getAttribute("data-lead-form");
    var data = new FormData(form);
    var get = function (k) { return String(data.get(k) || "").trim(); };
    var from = new URLSearchParams(window.location.search).get("from");

    var payload = {
      first_name: get("first_name"),
      last_name: get("last_name"),
      email: get("email")
    };
    // Optional on guide gates and the newsletter: left out when blank (the
    // Worker accepts email-only leads). Always filled on the contact form.
    var phone = normalizePhone(get("cell_phone_1"));
    if (phone) payload.cell_phone_1 = phone;

    if (kind === "newsletter") {
      // Signing up is the email opt-in. Texts are opt-in only through the
      // optional "Text me too" box (its label is the newsletter text-message
      // consent in docs/consent-text.md). text_on is sent as false otherwise,
      // so BoldTrail never assumes it. The phone is optional on this form, but
      // validate() asks for one when the texts box is checked.
      var edition = editionInfo(chosenEditions(form));   // validate() made sure there's at least one
      var texts = wantsTexts(form);
      payload.email_optin = true;
      payload.text_on = texts;
      payload.source = "newsletter_signup";
      payload.capture_method = edition.captureMethod;
      payload.message = edition.note + (texts ? TEXTS_TAG : "") + "\n\n" + contextBlock();
      return payload;
    }

    // Contact form and guide gate: their required consent box sets all three opt-ins
    payload.email_optin = 1;
    payload.phone_on = 1;
    payload.text_on = 1;

    if (kind === "guide") {
      var title = form.getAttribute("data-guide-title") || "Guide";
      payload.source = "Website - Guide Download - " + title;
      payload.capture_method = "Guide gate: " + window.location.pathname;
      payload.message = contextBlock(["Requested guide: " + title]);
    } else {
      payload.source = "Website - Contact Form";
      payload.capture_method = "Contact page form" + (from ? " (via " + pageName(from) + " 'Let's talk' link)" : "");
      var looking = get("looking_to");
      var extra = [];
      if (DEAL_TYPES.indexOf(looking) !== -1) payload.deal_type = looking;
      else if (looking === "exploring") extra.push("Looking to: Just exploring");
      if (listingAsked()) extra.push("Asked about listing: MLS " + listingAsked());
      var userMessage = get("message");
      payload.message = (userMessage ? userMessage + "\n\n" : "") + contextBlock(extra);
    }
    return payload;
  }

  // ---- UI states ---------------------------------------------------------
  function setStatus(form, html) {
    var status = form.querySelector(".form-status");
    if (status) status.innerHTML = html;
    return status;
  }

  var ERROR_HTML =
    '<div class="alert alert--error"><p><strong>Something went wrong and your request wasn\'t sent.</strong> ' +
    'Please call or text me at <a href="tel:+16176583035">617&#8209;658&#8209;3035</a> or email ' +
    '<a href="mailto:jared.cohen@exprealty.com">jared.cohen@exprealty.com</a>.</p></div>';

  function showSuccess(form) {
    var kind = form.getAttribute("data-lead-form");
    if (kind === "guide") {
      unlockGuide(form, true);
      storageSet("jc-guide:" + form.getAttribute("data-guide-pdf"), "1");
      return;
    }
    var box = document.createElement("div");
    box.className = "alert alert--success";
    box.setAttribute("role", "status");
    box.setAttribute("tabindex", "-1");
    var edition = kind === "newsletter" ? editionInfo(chosenEditions(form)) : null;
    box.innerHTML = edition ? edition.thanks
      : "<p><strong>Thanks, your message is on its way.</strong> I’ll reply personally the same business day, usually much sooner.</p>";
    form.replaceWith(box);
    box.focus();
  }

  function unlockGuide(form, moveFocus) {
    var unlock = form.parentNode.querySelector("[data-guide-unlock]");
    if (!unlock) return;
    form.hidden = true;
    unlock.hidden = false;
    var intro = form.parentNode.querySelector("[data-gate-intro]");
    if (intro) intro.hidden = true;
    if (moveFocus) {
      var link = unlock.querySelector("a");
      if (link) link.focus();
    }
  }

  // ---- Submit --------------------------------------------------------------
  function onSubmit(event) {
    var form = event.target;
    event.preventDefault();
    setStatus(form, "");

    if (!validate(form)) return;

    var honeypot = form.querySelector('input[name="website"]');
    var started = Number(form.querySelector('input[name="form_started"]').value) || 0;
    // No interaction at all (fields filled by script), or submitted almost instantly
    // after the first interaction, means it's very likely a bot.
    if ((honeypot && honeypot.value) || !started || Date.now() - started < MIN_FILL_MS) {
      showSuccess(form);   // quietly drop likely spam
      return;
    }

    var button = form.querySelector('button[type="submit"]');
    var label = button.textContent;
    button.disabled = true;
    button.textContent = "Sending…";

    var controller = window.AbortController ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;

    fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload(form)),
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) { return res.json().catch(function () { return {}; }); })
      .then(function (data) {
        if (data && data.success === true) showSuccess(form);
        else throw new Error("not successful");
      })
      .catch(function () {
        setStatus(form, ERROR_HTML);
        button.disabled = false;
        button.textContent = label;
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  function startTimer(e) {
    var form = e.currentTarget;
    var t = e.target;
    if (!t.matches || !t.matches("input, select, textarea") || t.name === "website") return;
    var started = form.querySelector('input[name="form_started"]');
    if (started && !started.value) started.value = String(Date.now());
  }

  // ---- Wire up -------------------------------------------------------------
  var forms = document.querySelectorAll("form[data-lead-form]");
  for (var i = 0; i < forms.length; i++) {
    var form = forms[i];
    // Spam timer starts at the visitor's first interaction with a field (not page
    // load), so people using autofill aren't mistaken for bots.
    form.addEventListener("focusin", startTimer);
    form.addEventListener("input", startTimer);

    // Re-check an already-flagged field AS THE VISITOR TYPES, so its error clears
    // before they reach the button. (Re-checking on blur removed the error during
    // the click itself, shifting the button out from under the cursor.)
    form.addEventListener("input", function (e) {
      if (e.target.getAttribute && e.target.getAttribute("aria-invalid") === "true") {
        checkField(e.currentTarget, e.target);
      }
    });
    form.addEventListener("change", function (e) {
      var f = e.currentTarget;
      var t = e.target;
      if (t.type === "checkbox" && t.getAttribute("aria-invalid") === "true") {
        checkField(f, t);
      }
      // A radio or choice group with an error clears once an option is chosen
      if ((t.type === "radio" || choiceGroup(t)) && hasError(t)) checkField(f, t);
      // Unchecking "Text me too" clears the "add a mobile number" error
      if (t.name === "text_optin") {
        var phoneInput = f.querySelector('input[name="cell_phone_1"]');
        if (phoneInput && phoneInput.getAttribute("aria-invalid") === "true") checkField(f, phoneInput);
      }
    });
    form.addEventListener("submit", onSubmit);

    // Came from "Ask about this home"? Start the message for them (they can edit it).
    var msg = form.querySelector('textarea[name="message"]');
    if (msg && !msg.value && listingAsked()) {
      msg.value = "I'd like to know more about the home with MLS number " + listingAsked() + ".";
    }
    var fromParam = new URLSearchParams(window.location.search).get("from");
    if (msg && !msg.value && FROM_MESSAGES[fromParam]) msg.value = FROM_MESSAGES[fromParam];

    // Already unlocked this guide in this browser? Skip the form.
    if (form.getAttribute("data-lead-form") === "guide" &&
        storageGet("jc-guide:" + form.getAttribute("data-guide-pdf"))) {
      unlockGuide(form, false);
    }
  }
})();
