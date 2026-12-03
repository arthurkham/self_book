# 15a: Admin layout & IA pass

**Milestone:** M1 — local demo

**What to build:** With every M1 admin screen in place, Artur reviews the admin as a whole and the admin is recomposed accordingly: navigation, grouping of sections, placement of blocks on each screen, and a consistent visual style before the demo.

**Blocked by:** 15 (Move & resize)

**Status:** done (verified on the Mac 2026-12-03)

- [x] Artur's review of all admin screens collected into one list of changes (layout, navigation, visual polish) and approved before coding (2026-12-01, list below)
- [x] Navigation and section grouping updated in the admin layout (`admin-nav.tsx`, `layout.tsx`); admin URLs may change (no external links exist yet)
- [x] Blocks moved between screens or tabs without changing API contracts or data
- [x] Shared admin patterns (sortable lists, forms, confirmation dialogs, action buttons) look and behave the same on every screen
- [x] Daily-ops screens still work at 360px (spec §9.1); existing tests and the ticket 11 E2E test stay green

**Notes:** Until this ticket, each admin feature is kept as a self-contained component (no coupling to neighbouring blocks on a page) so it can be moved freely.

## Approved changes (review of 2026-12-01)

P1 = before the demo; P2 = if time allows.

### Navigation & structure

1. ✅ **P1** Header shows the salon name instead of "Panel", plus a "View site ↗" link to the landing
2. ✅ **P1** Navigation: Calendar · Clients · Services · Settings. Settings has three tabs: **Salon profile** (what the landing shows: basics, contact, links, privacy policy), **Working hours** (hours + days off), **Bookings** (languages, booking rules, notifications, fixed settings) — replaces the single ~3700px profile form; each tab saves on its own
3. ✅ **P1** Phone: the top tabs overflow. Decided after trying a bottom tab bar: "☰" in the header opens a panel sliding in from the left (native `<dialog>`) with the sections, the login email and "Log out"; desktop keeps the top tabs
4. ✅ **P2** Login email and "Log out" move into an account menu (M2 adds "Security" there) — on the phone already in the slide-in menu (item 3)
5. ✅ **P2** Admin 404 page in the admin style and language (now the default English Next.js page)
6. ✅ **P2** Every admin screen has its own browser tab title

### Calendar

7. ✅ **P1** Legend of the status colours (Confirmed / Pending / Completed / No-show / Time block / new = orange outline)
8. ✅ **P2** Week view: two-line events (time · client, then service) instead of one truncated line
9. ✅ **P2** "Show cancelled" moves into the toolbar row
10. ✅ **P2** Day view (all devices): hide the column header that repeats the screen title

### Booking card

11. ✅ **P1** Action order: Move, then status changes, then "Cancel visit" set apart last
12. ✅ **P1** Future bookings: hide the disabled Completed / No-show buttons and their hint

### Clients

13. ✅ **P1** One content container (~960px) for lists and forms; the calendar stays full width
14. ✅ **P2** Client card: "New booking" opens the manual booking form with the client selected
15. ✅ **P2** Client list: aligned columns

### Services

16. ✅ **P1** Less noise per service: tap the row to edit, "Archive" in a "⋯" menu, reorder arrows only in a "Change order" mode (desktop drag stays). Added after review: categories move to their own tab — one tab row "Services · Categories · Archive" (`?tab=`), category rows like service rows; a new or an existing category opens its own page with the same form layout as a service (`/admin/services/categories/new`, `/admin/services/categories/<id>`, changed 2026-12-02 from a dialog), delete via "⋯"

### Consistency

17. ✅ **P1** One save pattern: a sticky bottom bar with "Save" on the right (full width on the phone) on every settings form
18. ✅ **P1** Shared admin UI components (`components/admin/ui`: Button, Field, Dialog, Menu, Tabs, Toast, …) and design tokens (`tokens.scss`) instead of per-screen CSS copies ([ADR-0002](../adr/0002-admin-ui-kit.md)). Screen CSS holds layout only; every dialog is the one `Dialog`; showcase at `/admin/ui` (dev only). Unifying the copies changed a few sizes slightly (all buttons 44px high). Also: server data loading through one `adminLoad` (`lib/admin-load.ts`: 401 → login, 404 → not found); working-hours components moved under `settings/hours/` and the old `/admin/schedule` redirect removed
19. ✅ **P2** `color-scheme: light` for the admin (a dark system theme rendered some screens dark with dark text)

### Tech debt

20. ✅ **P1** Hydration warning in the calendar (FullCalendar's `aria-label` differs between server and browser): render the calendar on the client only

Also done in this pass: "⋯" and account menus close on a click outside or Esc (`MenuDismiss`).
