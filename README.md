# Maidan (server)

Express and MongoDB API for **Maidan**, an app for booking sports turfs in Dhaka by the hour.

- Live site: https://maidan-turf.vercel.app
- Live API: https://maidan-turf-api.vercel.app
- Client repo: https://github.com/Abir-wq/maidan-client

## The problem

Turfs in Dhaka are often booked by phone. Players cannot see which hours are free, two teams can be promised the same hour, and one person pays and then chases everyone for their share. Maidan shows live availability, confirms a booking only after payment, and gives each booking a link that shows every friend what they owe.

## Roles

| Role | Can do |
| --- | --- |
| Player | Search turfs, book an hour, pay, move or cancel a booking, invite a squad, review turfs they played on |
| Owner | Create, edit and delete their own turfs, approve, decline or complete bookings, see earnings |
| Admin | See all users, bookings and payments, change roles, block users, retry failed refunds |

## Tech stack

| Part | Built with |
| --- | --- |
| Client | Next.js (App Router), React, Tailwind CSS, TanStack Query, React Hook Form |
| Server | Node.js, Express 5, Mongoose, Zod |
| Database | MongoDB Atlas |
| Login | JWT, bcryptjs, Google Identity Services |
| Payments | Stripe Checkout in test mode |
| Hosting | Vercel (client and server) |

## Demo logins

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@maidan.test` | `Admin1234` |
| Owner | `owner@maidan.test` | `Owner1234` |
| Player | `player@maidan.test` | `Player1234` |

Payments use Stripe test mode: card `4242 4242 4242 4242`, any future date, any CVC. The seeded history is demo data and did not go through Stripe.

## Features

- Email and password login, Google login, and a JWT checked on every private API
- Two full CRUD resources (turfs and bookings), plus reviews, all with ownership checks
- Server-side search, filter, sort and pagination
- Validation with Zod on the server, matched by form checks on the client
- Stripe Checkout, confirmed on the server when the player returns. If they close the tab after paying, the server asks Stripe before it releases the slot. A webhook route is also included and turns on when `STRIPE_WEBHOOK_SECRET` is set
- Automatic refunds when an owner declines or a player cancels in time
- **Squad links:** friends join a match without an account and see their exact share
- Printable receipts, and slot boards that refresh every 15 seconds

### Booking status

```
pending -> paid -> approved -> completed
   |         |         |
   +---------+---------+--> cancelled (refunded if it was paid)
```

- `pending`: the slot is held for 35 minutes while the player pays
- `paid`: only after the server has confirmed the payment with Stripe
- `approved` and `completed`: only by the owner of that turf, and `completed` only after the hour has ended

## Where the token is stored, and why

The JWT is kept in an **httpOnly cookie**, not in `localStorage`.

- JavaScript cannot read an httpOnly cookie, so an injected script (XSS) cannot steal the token.
- `SameSite=Lax` stops other websites from sending the cookie with their POST requests (CSRF).
- The client and API are on different domains, and browsers may block cookies between domains. So the browser calls `/api` on the client's own domain and Next.js forwards it here. The cookie is then first-party.

The middleware also loads the user from the database on every request. It costs one small query, but a block or role change works immediately instead of when the token expires.

## Design decision: the database prevents double booking

The obvious way is to check whether a slot is free and then save the booking. That fails when two players press Book together: both checks say "free" before either booking is saved.

Instead there is a **partial unique index** on turf, date and hour that covers only active bookings ([src/models/Booking.js](src/models/Booking.js)). The API just tries to save. MongoDB accepts one and rejects the rest, and the API turns that rejection into "Someone just booked this slot". Cancelled bookings leave the index, so the slot opens again.

I chose this over a transaction or a lock because the rule lives in one place and holds even with many server instances. One test sends 20 requests for the same slot and checks that exactly one succeeds. To watch the unsafe version fail, run `node teaching/race-demo.js`.

## Run it locally

Needs Node 20 or newer. To try it without installing MongoDB:

```bash
npm install
npm run dev:memory     # temporary database with demo data, http://localhost:5000
```

With your own database:

```bash
cp .env.example .env   # fill in the values
npm run seed           # demo data, only works on an empty database
npm run dev
```

Run `npm test` for the 20 tests. Stripe is replaced by a fake in the tests.

## Main endpoints

| Endpoint | Access |
| --- | --- |
| `POST /api/auth/register`, `/login`, `/google`, `/logout` | Public |
| `GET, PATCH /api/auth/me` | Logged in |
| `GET /api/turfs`, `/turfs/:id`, `/turfs/:id/slots?date=` | Public |
| `POST, PATCH, DELETE /api/turfs` | Owner, own turfs |
| `POST, PATCH, DELETE /api/bookings`, `POST /bookings/:id/cancel` | Player, own bookings |
| `PATCH /api/bookings/:id/status` | Owner of the turf |
| `POST /api/payments/checkout`, `/verify` | Player, own bookings |
| `GET /api/payments`, `/bookings`, `/users`, `/stats/admin` | Admin |
| `GET /api/squad/:code`, `POST /squad/:code/join` | Anyone with the link |
