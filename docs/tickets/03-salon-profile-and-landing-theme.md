# 03: Salon profile & landing theme

**Milestone:** M1 — local demo

**What to build:** The admin fills in the salon profile in the admin panel. The landing page shows that information in the landing language, styled by the default overlay (theme tokens, logo, hero), with SEO metadata and a privacy page.

**Blocked by:** 02 (Admin login)

**Status:** done

- [x] `salon_settings` JSONB validated by a Zod schema in contracts, with defaults (timezone and currency fixed, not editable in the admin): name, description per locale, address, phone, email, social/map links, privacy policy text, timezone, currency, slot rules, anti-spam limits, `allow_buffer_past_closing`, landing language, admin language (spec §9.3)
- [x] Responsive admin "Salon profile" form covering all settings above
- [x] Landing renders salon information in the landing language; the admin UI uses the admin language
- [x] Overlay mechanism: `OVERLAY_PATH` / Docker build arg `OVERLAY_DIR`; default overlay in core with `landing.config.ts` (selects and orders blocks from the core block library), `theme.css` tokens and `assets/` (spec §13)
- [x] SEO meta tags and JSON-LD `BeautySalon` (spec §11)
- [x] `/privacy` page renders the privacy policy text from the salon profile (spec §11, §12)
- [x] Landing changes appear within about 10 seconds: server rendering + 10 s cache of the salon profile instead of build-time ISR (spec §9.3)
