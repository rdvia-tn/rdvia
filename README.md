# Rdvia landing page

Waitlist page in EN/FR/AR for testing whether small businesses in Tunisia want Rdvia, an AI receptionist for phone calls and WhatsApp.

Plain HTML + CSS + vanilla JS. No build step.

## Files
- `index.html`: markup, SEO/OG/hreflang tags, GA4 snippet
- `style.css`: styles, mobile-first, with CSS logical properties so the RTL layout works
- `script.js`: language switching, form validation and submission, analytics events
- `i18n.js`: all text in all three languages (edit copy here)
- `favicon.svg`

## Before going live
1. `script.js`: set `FORM_ENDPOINT` (Formspree, Tally, a webhook, or a Google Apps Script web app). For Apps Script, also set `FORM_NO_CORS = true`.
2. `index.html`: replace both `G-XXXXXXXXXX` with your GA4 ID.
3. `i18n.js`: replace `testimonials` with real interview quotes, then remove the sample note in `index.html`.
4. `index.html`: replace `https://rdvia.example` (canonical, hreflang, og:url) and `contact@rdvia.example`.
5. Optional: add `og.png` (1200×630) and uncomment the `og:image` tag.

## Run locally
```bash
python3 -m http.server 8080
# open http://localhost:8080  (add ?lang=en|fr|ar to force a language)
```

## Analytics events
`cta_click` (cta_location), `language_switch` (from_language, to_language), `signup_success` (business_type). Every event includes `language`.

## Deploy
Any static host works: GitHub Pages, Netlify, Vercel, Cloudflare Pages, or Nginx.
