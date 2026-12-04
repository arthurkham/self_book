# Demo walkthrough

A 15–20 minute showing of the product to a prospective client on the laptop (ticket 16).
Setup and commands: README, [Run the demo](../../README.md#run-the-demo).

## Before the showing

- [ ] `./scripts/demo.sh` — the demo is running; `./scripts/demo.sh reset` — fresh data with dates relative to today.
- [ ] Once per phone: `./scripts/demo.sh totp --qr` and scan the QR with an authenticator app (privately — the QR holds the secret). Works for a demo admin created with TOTP already enabled; for a demo updated with its data kept, see README, [Run the demo](../../README.md#run-the-demo).
- [ ] Browser tabs: the landing <http://localhost:8080>, the admin login <http://localhost:8080/admin> (not signed in yet: the login is part of the showing), Mailpit <http://localhost:8025>.
- [ ] A second browser window (or a private one) with the device toolbar on (iPhone SE) for the guest's phone view.
- [ ] Notifications and other apps closed; the laptop does not need the internet.

The demo salon is **Studio Urody Anna** in Kraków: 9 services in three categories (fixed, "from" and "on request" prices), weekly hours Mon–Sat (Thursday from 10:00, Saturday until 14:00), about five weeks of bookings in every status, a training block and a break in the calendar, a day off in two weeks, and a blocked client.

## 1. The salon's website (guest, phone view)

1. Open the landing: salon description, services with prices, opening hours, contact and social links. Switch PL / EN.
2. Point out: the page is fast and found by search engines (server-rendered, structured data for Google).

## 2. A guest books a visit (phone view)

1. "Zarezerwuj wizytę" → pick a service → a month calendar shows only days with free times → pick a day → a time.
2. Fill in a name, a phone number and an email you can show (e.g. `ewa@example.com`), accept the privacy policy, book.
3. The confirmation page: date, time, service, salon contact, "add to calendar" (`.ics` file and Google Calendar). No personal data on the page.
4. Point out: two guests can never get the same time — the second is told the time was just taken, sees fresh times and keeps the filled form.

## 3. Emails (Mailpit)

1. The guest's confirmation with the `.ics` attachment, reply goes to the salon's address.
2. The master's notification with the client's details and comment.
3. Point out: in the real installation these go through the salon's own mailbox; locally nothing leaves the laptop.

## 4. The admin calendar

0. Log in as `demo@studio-anna.example` / `demo-password-2026`, then the 6-digit code from the phone. Point out: two-factor login is mandatory for the salon's admin; on the first login of a real installation the admin sets a new password, adds the authenticator and saves recovery codes.
1. The orange badge "new bookings" → open the guest's booking: the calendar jumps to the day and opens the card.
2. Day / week / month views, the status colours and legend; the "Szkolenie" block and the "Przerwa" break; cancelled visits behind "show cancelled".
3. Open a past visit: statuses Completed / No-show; a future visit: Move, Cancel.
4. Phone view of the admin: the "☰" menu, the day view, tap on a free slot.

## 5. Manual booking

1. "+" or a click on a free slot → "Booking": pick an existing client by name or phone, or add a new one (the phone is optional).
2. Warnings instead of hard limits: outside working hours, on the day off, over a time block — the admin confirms and books anyway; only an overlapping visit is never allowed.
3. "Send confirmation to the client" (when the client has an email) → show the email in Mailpit.

## 6. Move a visit

1. Desktop: drag a visit to another time → one confirmation dialog with any warnings.
2. Or "Move" in the booking card (also on the phone).
3. "Send the client the new time" → Mailpit: the email with the old and the new time and an updated calendar entry.

## 7. Clients, services, settings

1. Clients: search by name or phone digits, the client card with the visit history; **Kamil Wróbel** is blocked (reason, date) and his refused online attempt is listed.
2. Services: categories, prices "from" / "on request", hide / archive, change of order (drag on the desktop).
3. Settings: salon profile (what the website shows), working hours and days off, booking rules (lead time, horizon, limit of visits per phone).

## Closing points

- What was shown is the working product for one master or one salon; more masters, a client portal and reminders are planned in the next releases.
- **Part of the production deployment after the contract (not in this demo yet):** the salon's own server and domain with HTTPS, daily encrypted backups, monitoring with alerts, password reset and account recovery, and the GDPR tools (export and anonymization of a client). The salon owns its data.
- Questions to ask: how bookings are taken today, how many masters, which services, the website/domain they have.

## After the showing

- `./scripts/demo.sh reset` — restore the demo data, or `./scripts/demo.sh down` to stop.
