# Rdvia landing page

Waitlist page in EN/FR/AR for testing whether small businesses in Tunisia want Rdvia, an AI receptionist for phone calls and WhatsApp.

Plain HTML + CSS + vanilla JS. No build step.

## Files
- `index.html`: markup, SEO/OG/hreflang tags, analytics consent banner
- `style.css`: styles, mobile-first, with CSS logical properties so the RTL layout works
- `script.js`: config, language switching, form validation and submission, spam filtering, consent-gated analytics
- `i18n.js`: all text in all three languages (edit copy here)
- `favicon.svg`
- `.github/workflows/pages.yml`: CI checks + GitHub Pages deploy
- `.github/scripts/check-i18n.cjs`: fails CI if a language is missing a key

## Before going live
1. `script.js`: set `FORM_ENDPOINT` (Formspree, Tally, a webhook, or a Google Apps Script web app). For Apps Script, also set `FORM_NO_CORS = true`.
2. `script.js`: set `GA_ID` to your GA4 ID. Empty = no analytics and no consent banner.
3. `index.html`: replace `https://rdvia.example` (canonical, hreflang, og:url) and `contact@rdvia.example`.
4. Optional: add `og.png` (1200×630) and uncomment the `og:image` tag.

## Run locally
```bash
python3 -m http.server 8080
# open http://localhost:8080  (add ?lang=en|fr|ar to force a language)
```

## Consent, privacy and spam
- **Signup consent**: a required checkbox; the payload includes `consent: true`.
- **Analytics consent**: GA4 loads only after the visitor clicks Accept. The choice is saved in `localStorage` (`rdvia_analytics`), and "Cookie settings" in the footer reopens the banner. Declining deletes any `_ga*` cookies.
- **Spam**: a hidden honeypot field (`website`) plus a 2-second minimum fill time. Bots get the success screen, but nothing is sent.
- **Testimonials**: removed. Made-up quotes skew a validation test. Add a section back only with real interview quotes, with permission.

## Analytics events
`cta_click` (cta_location), `language_switch` (from_language, to_language), `signup_success` (business_type; only real submissions, never bots or preview mode). Every event includes `language`. No events are sent before consent.

## Deploy (GitHub Pages)
1. Repo `Settings → Pages → Build and deployment → Source`: **GitHub Actions**.
2. Push to `main`. The `Check & deploy to GitHub Pages` workflow runs the checks (JS syntax, `htmlhint`, i18n keys) and then publishes only the public files.
3. Pull requests run the checks only; nothing is deployed.
4. Custom domain: add a `CNAME` file containing the domain (the workflow copies it), then set it under `Settings → Pages`. Update the URLs in `index.html` to match.

Without a custom domain the site is at `https://<user>.github.io/rdvia-landing/`. Every asset path is relative, so it works under that subpath.

Any other static host works too: Netlify, Vercel, Cloudflare Pages, or Nginx.
