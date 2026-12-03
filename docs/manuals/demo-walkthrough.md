# Demo walkthrough

A 15–20 minute showing of the product to a prospective client on the laptop (ticket 16).
Setup and commands: README, [Run the demo](../../README.md#run-the-demo).

## Before the showing

- [ ] `./scripts/demo.sh` — the demo is running; `./scripts/demo.sh reset` — fresh data with dates relative to today.
- [ ] Browser tabs: the landing <http://localhost:8080>, the admin <http://localhost:8080/admin> (signed in as `demo@studio-anna.example` / `demo-password-2026`), Mailpit <http://localhost:8025>.
- [ ] A second browser window (or a private one) with the device toolbar on (iPhone SE) for the guest's phone view.
- [ ] Notifications and other apps closed; the laptop does not need the internet.

The demo salon is **Studio Urody Anna** in Kraków: 8 services in three categories, weekly hours Mon–Sat (Thursday from 10:00, Saturday until 14:00), about five weeks of bookings in every status, a training block and a break in the calendar, a day off in two weeks, and a blocked client.

## 1. The salon's website (guest, phone view)

1. Open the landing: salon description, services with prices, opening hours, contact and map links. Switch PL / EN.
2. Point out: the page is fast and found by search engines (server-rendered, structured data for Google).

## 2. A guest books a visit (phone view)

1. "Zarezerwuj wizytę" → pick a service → a month calendar shows only days with free times → pick a day → a time.
2. Fill in a name, a phone number and an email you can show (e.g. `ewa@example.com`), accept the privacy policy, book.
3. The confirmation page: date, time, service, salon contact, "add to calendar" (`.ics` file and Google Calendar). No personal data on the page.
4. Point out: two guests can never get the same time — the second sees "this time was just taken" and keeps the filled form.

## 3. Emails (Mailpit)

1. The guest's confirmation with the `.ics` attachment, reply goes to the salon's address.
2. The master's notification with the client's details and comment.
3. Point out: in the real installation these go through the salon's own mailbox; locally nothing leaves the laptop.

## 4. The admin calendar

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
2. Services: categories, prices "from" / "on request", hide / archive, change of order.
3. Settings: salon profile (what the website shows), working hours and days off, booking rules (lead time, horizon, limit of visits per phone).

## Closing points

- Built for one master or one salon; more masters, client portal and reminders are planned in the next releases.
- Runs on the salon's own server with its own domain, daily encrypted backups and monitoring; the salon owns its data (GDPR: export and anonymization of a client).
- Questions to ask: how bookings are taken today, how many masters, which services, the website/domain they have.

## After the showing

- `./scripts/demo.sh reset` — restore the demo data, or `./scripts/demo.sh down` to stop.
