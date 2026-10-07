# Event Booking Upskill Lab

This guide uses the event booking app to teach capacity allocation with `SELECT ... FOR UPDATE`, QR ticket creation, an email outbox, waitlist jobs, and system-design answers for scarcity and concurrency problems.

## Before You Start: This Repo Is Not Runnable On Its Own

This repo is a standalone copy of `apps/20-event-booking` from the parent monorepo [elirc/newcodex3](https://github.com/elirc/newcodex3). It depends on things that live only there:

- `@learning/shared` (`packages/shared` in newcodex3) provides `asyncRoute`, `errorHandler`, `requireAuth`, `requireRoles`, and the `ConflictError` / `NotFoundError` / `ValidationError` classes.
- [server/tsconfig.json](../server/tsconfig.json) extends `../../../tsconfig.base.json`, which only resolves inside the monorepo.
- The `-w` workspace commands need the monorepo root `package.json`.

There are no tests and no migrations. Every exercise below is checkable by reading, `grep`, or `node -e`, with nothing installed.

**Inferred commands (not run; only work from the newcodex3 root):**

| Goal | Command |
| --- | --- |
| Install | `npm install` |
| Run API (port 4020 by default) | `npm run dev -w @learning/event-booking-server` |
| Run UI | `npm run dev -w @learning/event-booking-client` |
| Seed (needs `DATABASE_URL` and migrations) | `npm run seed -w @learning/event-booking-server` |
| Typecheck | `npm run typecheck -w @learning/event-booking-server` |

First files to open:

1. [index.ts](../server/src/index.ts) - demo identity middleware and the two job trigger routes.
2. [schema.prisma](../server/prisma/schema.prisma#L10-L107) - events, ticket types, bookings, tickets, waitlist, email outbox.
3. [bookings/service.ts](../server/src/bookings/service.ts#L15-L85) - capacity lock, per-user limit, waitlist fallback, cancellation.
4. [bookings/routes.ts](../server/src/bookings/routes.ts) and [events/routes.ts](../server/src/events/routes.ts) - HTTP surface.
5. [qr.ts](../server/src/tickets/qr.ts#L3-L7) - QR payload generation.
6. [email.ts](../server/src/jobs/email.ts#L7-L29) - outbox processor.
7. [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33) - waitlist promotion.
8. [App.tsx](../client/src/App.tsx#L8-L47) - booking UI mock (local state only, no API calls).

Shared helpers referenced below are in the parent repo: [rbac.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/rbac.ts), [http.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/http.ts), [errors.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/errors.ts).

## System Map

```text
client/App.tsx                (mock: hardcoded ticket types, no fetch)

server/src/index.ts           helmet, cors, json, demo user from headers
  -> /api/events     events/routes.ts     public list, organizer/admin create (inline Prisma, no service)
  -> /api/bookings   bookings/routes.ts   requireAuth, zod quantity 1..10
       -> bookings/service.ts  $transaction(ReadCommitted)
            SELECT ... FOR UPDATE on TicketType
            Booking + N Ticket rows (QR) + soldCount increment + EmailOutbox row
  -> POST /api/jobs/email                 jobs/email.ts     (manual trigger, no scheduler)
  -> POST /api/jobs/waitlist/:id          jobs/waitlist.ts  (manual trigger, no scheduler)
```

| Layer | Owns | Anchors | Must not own |
| --- | --- | --- | --- |
| UI | Ticket choice and quantity intent | [App.tsx](../client/src/App.tsx#L8-L47) | Capacity truth |
| Booking service | Lock, limits, allocation, cancellation | [bookings/service.ts](../server/src/bookings/service.ts#L15-L85) | Email provider calls |
| QR helper | Payload string and data-URL image | [qr.ts](../server/src/tickets/qr.ts#L3-L7) | Authorization |
| Email job | Delivery attempts and status | [email.ts](../server/src/jobs/email.ts#L7-L29) | Capacity |
| Waitlist job | Promotion notifications (not reservations) | [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33) | Booking creation |

## Domain Glossary

| Term | Meaning | Where |
| --- | --- | --- |
| Event | Organizer-owned happening | [schema.prisma](../server/prisma/schema.prisma#L32-L44) |
| TicketType | Price + `capacity` + `soldCount` + `perUserLimit` (default 4) | [schema.prisma](../server/prisma/schema.prisma#L46-L59) |
| Booking | One attendee's allocation; `CONFIRMED`, `CANCELLED` (`WAITLISTED` is never assigned) | [schema.prisma](../server/prisma/schema.prisma#L61-L73) |
| Ticket | One QR credential per seat; `checkedInAt` exists but nothing sets it | [schema.prisma](../server/prisma/schema.prisma#L75-L83) |
| WaitlistEntry | Demand captured when sold out; `promotedAt` marks notification | [schema.prisma](../server/prisma/schema.prisma#L85-L96) |
| EmailOutbox | Deferred email record with status and attempts | [schema.prisma](../server/prisma/schema.prisma#L98-L107) |

## Key Flows

### Flow: Identity (Demo Only)

[index.ts](../server/src/index.ts#L15-L18) gives **every** request a user: `x-user-id` (default `attendee-1`), and role `organizer` if any `x-organizer` header is present, else `reader`. Consequences: `requireAuth` can never return 401 in this app, and no request can ever be `admin`.

### Flow: Book Tickets With Capacity Lock

| Step | File | What happens | Risk |
| --- | --- | --- | --- |
| Validate | [bookings/routes.ts](../server/src/bookings/routes.ts#L8-L11), [service.ts](../server/src/bookings/service.ts#L16) | zod allows 1..10; service rejects < 1 | Route max (10) is looser than any seeded `perUserLimit` (4 and 2) |
| Lock | [service.ts](../server/src/bookings/service.ts#L19-L24) | `$queryRaw` with `FOR UPDATE` on the `TicketType` row; tagged template, so `ticketTypeId` is a bound parameter | Everything after this holds the lock |
| Limit | [service.ts](../server/src/bookings/service.ts#L27-L34) | Per-request and cumulative per-user (sums `CONFIRMED` bookings) | Both throw `ConflictError` (409); 422 or 400 would describe the request better |
| Capacity | [service.ts](../server/src/bookings/service.ts#L36-L42) | If short, creates a `WaitlistEntry` and returns `WAITLISTED` (route answers 202) | No uniqueness: repeating the request creates duplicate entries |
| Allocate | [service.ts](../server/src/bookings/service.ts#L44-L58) | Booking, then one `createTicketQr` + `ticket.create` per seat, then `soldCount` increment | QR image rendering runs inside the locked transaction |
| Outbox | [service.ts](../server/src/bookings/service.ts#L60-L66) | Writes a `PENDING` email row in the same transaction | Good: no provider call while holding the lock |

The transaction runs at `ReadCommitted` ([L72](../server/src/bookings/service.ts#L72)); the row lock, not the isolation level, is what serializes bookings of one ticket type.

### Flow: Cancel

[cancelBooking](../server/src/bookings/service.ts#L75-L85) filters by `attendeeId` (ownership), refuses non-`CONFIRMED`, sets `CANCELLED`, decrements `soldCount`. Two gaps: the booking's `Ticket` rows are untouched, so cancelled QR codes still look valid; and it does **not** trigger waitlist promotion, even though the README says promotion happens "when tickets are cancelled". Promotion only runs when someone posts to `/api/jobs/waitlist/:ticketTypeId`.

### Flow: Email Outbox

[sendPendingEmails](../server/src/jobs/email.ts#L7-L29) takes up to 25 `PENDING` rows, sends each through Resend, and marks `SENT` or `FAILED`. `FAILED` is terminal (the query only selects `PENDING`), there is no backoff, and two concurrent runs can pick the same rows and double-send because nothing claims a row before sending.

### Flow: Waitlist Promotion

[promoteWaitlist](../server/src/jobs/waitlist.ts#L5-L33) reads the ticket type **without** a lock, computes `available`, then takes up to 5 oldest entries whose individual `quantity <= available`. It never subtracts as it goes, so the promoted entries together can exceed the free seats. Promotion only sends an email; it reserves nothing.

### Flow: Job Routes

The job routes at [index.ts](../server/src/index.ts#L23-L24) are plain `async` handlers, not wrapped in `asyncRoute`. Express 4 does not catch rejected promises, so a database error there never reaches `errorHandler`; it becomes an unhandled rejection (the request hangs, and Node 15+ terminates the process by default). They also have no role check: any caller can trigger them.

## Stack Mastery

**Concurrency control:** Junior: "lock the row." Mid-level: "read capacity and increment `soldCount` in one transaction that holds the lock." Senior: "keep the critical section short (move QR rendering out), test two concurrent bookings for the last seat, and make the job paths take the same lock."

**Outbox pattern:** the booking commits the email intent with the booking; the worker sends later. Know its weak spots here: no claim step, terminal `FAILED`.

**Prisma raw SQL safety:** `$queryRaw` with a tagged template parameterizes `${input.ticketTypeId}`. `$queryRawUnsafe` with string concatenation would not.

**React client validation:** [App.tsx](../client/src/App.tsx#L36-L41) sets `max={selected.limit}` on the input, but typing still allows larger numbers, and `book()` ([L14-L16](../client/src/App.tsx#L14-L16)) only compares against `remaining`, never `limit`. The server is the real guard.

## Exercises

Each exercise has a **Check** you can run against the code as it is.

1. **Explain the identity middleware.** Goal: say why `requireAuth` never fails here.
   **Check:** `grep -n "x-user-id\|x-organizer" server/src/index.ts` prints line 16; note the `?? "attendee-1"` default.

2. **Write the last-seat interleaving.** Goal: write the two-user timeline that oversells if the `FOR UPDATE` were removed.
   **Check:** `grep -n "FOR UPDATE\|isolationLevel" server/src/bookings/service.ts` prints lines 23 and 72. Your timeline must show both transactions reading the same `soldCount` before either increments, and explain why `ReadCommitted` alone does not prevent it.

3. **Find the 409s.** Goal: list every `ConflictError` in the booking service and propose a better status for each.
   **Check:** `grep -n "ConflictError(" server/src/bookings/service.ts` prints lines 27, 34, and 79.

4. **Prove cancellation does not promote.** Goal: show the only caller of `promoteWaitlist`.
   **Check:** `grep -rn "promoteWaitlist" server/src` shows the import and the route in `index.ts` (lines 8 and 24) and the definition in `waitlist.ts` (line 5). Nothing in `bookings/`.

5. **Simulate over-notification.** Goal: show the waitlist filter can promote more seats than exist.
   **Check:** `grep -n "take: 5\|lte: available" server/src/jobs/waitlist.ts` prints lines 14 and 16. Then `node -e 'const avail=3,q=[2,2,3];const n=q.filter(x=>x<=avail).slice(0,5);console.log(n.length, n.reduce((a,b)=>a+b,0))'` prints `3 7`: three entries promoted for 7 seats when 3 are free.

6. **Forge a QR payload.** Goal: show the payload is guessable.
   **Check:** `node -e 'console.log(`ticket:${"cbook123"}:${1}:${"attendee-1"}`)'` prints `ticket:cbook123:1:attendee-1`, the exact format built at [qr.ts](../server/src/tickets/qr.ts#L4). Anyone who knows a booking id and attendee id can produce a valid-looking code. Propose a signed or random opaque token.

7. **Find tickets that outlive their booking.** Goal: confirm cancellation leaves tickets active.
   **Check:** `grep -n "tx.ticket\." server/src/bookings/service.ts` prints only line 50 (the create).

8. **Mock vs seed parity.** Goal: compare the client's numbers with the seed.
   **Check:** `grep -n "capacity:" server/prisma/seed.ts` shows capacities 150 and 40; `grep -n "remaining:" client/src/App.tsx` shows `remaining: 32` and `remaining: 3`. Names, prices, and limits match; remaining counts are invented (a fresh seed has 150 and 40 free).

## Code Reading Gym

1. [bookings/service.ts](../server/src/bookings/service.ts#L18-L35): lock, per-user invariant, failure modes.
2. [bookings/service.ts](../server/src/bookings/service.ts#L44-L72): allocation and what runs while the lock is held.
3. [email.ts](../server/src/jobs/email.ts#L14-L26): retry behavior.
4. [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33): promotion invariants (and the missing one).
5. [qr.ts](../server/src/tickets/qr.ts#L3-L7): payload trust assumptions.

Fake-code contrast:

```ts
// Illustrative fake code: not from this repo.
const ticketType = await prisma.ticketType.findUnique({ where: { id } });
if (ticketType.soldCount < ticketType.capacity) {
  await prisma.ticketType.update({ where: { id }, data: { soldCount: ticketType.soldCount + 1 } });
}
```

Better shape: lock with `FOR UPDATE` ([L19-L24](../server/src/bookings/service.ts#L19-L24)), then increment inside the same transaction ([L55-L58](../server/src/bookings/service.ts#L55-L58)). Note that `waitlist.ts` still reads the ticket type in the "fake" style.

## Quality Engineering

No tests exist. Recipes to write first:

- Two concurrent bookings for the last seat: exactly one `CONFIRMED`, one `WAITLISTED`.
- Cumulative per-user limit across two bookings ([L29-L34](../server/src/bookings/service.ts#L29-L34)).
- Cancel decrements `soldCount` and refuses a second cancel ([L75-L85](../server/src/bookings/service.ts#L75-L85)).
- Email job marks `SENT` / `FAILED` ([email.ts](../server/src/jobs/email.ts#L22-L24)).
- Waitlist promotion with entries 2, 2, 3 and 3 free seats (fails today).

Debug scenarios:

1. Oversold: check every path that changes `soldCount` takes the lock (booking does; waitlist does not read under lock).
2. Confirmation missing: outbox row exists? status `FAILED`? (terminal).
3. Waitlisted user got an email but cannot book: promotion is not a reservation.
4. Server died after hitting a job endpoint: unhandled rejection in [index.ts](../server/src/index.ts#L23-L24).

Security checklist:

- Replace header identity; add a role check to job routes.
- Event creation already requires `organizer`/`admin` ([events/routes.ts](../server/src/events/routes.ts#L31)), but the role comes from a header.
- Sign QR payloads or use opaque random tokens; invalidate tickets on cancel.
- Email HTML interpolates `ticketType.name` and the event title (organizer-controlled); escape it.

## Contribution Practice

Good first tickets:

1. Disable "Book tickets" when quantity exceeds the limit in [App.tsx](../client/src/App.tsx#L36-L41).
2. Wrap the job routes in `asyncRoute`.
3. Retry `FAILED` emails under a max attempts count ([email.ts](../server/src/jobs/email.ts#L8-L12)).
4. Add a unique constraint or check for duplicate waitlist entries.
5. Call waitlist promotion after a successful cancel.

Mid-level tickets:

1. Lock the ticket type in `promoteWaitlist` and subtract seats as entries are promoted.
2. Reservation window for promoted entries.
3. Check-in endpoint that validates the QR and sets `checkedInAt`.
4. Move QR rendering out of the locked transaction.

Senior projects:

1. High-demand onsale architecture with a queue in front of booking.
2. Outbox with claim, backoff, idempotency, and dead-letter states.
3. Signed ticket credentials and fraud-resistant check-in.

## Interview Prep From This App

- What does `await createTicketQr` inside the loop ([L48-L53](../server/src/bookings/service.ts#L48-L53)) cost while a row lock is held?
- Why is `$queryRaw` with a tagged template safe from SQL injection?
- Design booking for the last seat. Junior: check capacity. Mid-level: transaction and row lock. Senior: isolation, queueing, idempotency, waitlist reservations, observability.
- What would you block if a PR removed `attendeeId` from the cancel query at [L77](../server/src/bookings/service.ts#L77)?

## Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| Waitlist over-notification | [waitlist.ts](../server/src/jobs/waitlist.ts#L10-L18) | More promised seats than exist | Confirmed (exercise 5) | Lock and subtract |
| Job routes crash process on error | [index.ts](../server/src/index.ts#L23-L24) | Outage | Confirmed by reading | `asyncRoute` |
| Failed emails never retried | [email.ts](../server/src/jobs/email.ts#L24) | Lost confirmations | High | Retry with attempts/backoff |
| Double-send under concurrent workers | [email.ts](../server/src/jobs/email.ts#L8-L12) | Duplicate emails | Medium | Claim rows before sending |
| Predictable QR, valid after cancel | [qr.ts](../server/src/tickets/qr.ts#L4), cancel path | Forged or reused tickets | High | Opaque tokens, invalidate on cancel |
| QR rendering inside lock | [service.ts](../server/src/bookings/service.ts#L48-L53) | Longer lock hold | Medium | Render after commit |

## Verification Notes

Re-verified on 2026-10-06 by reading every file in this repo plus `packages/shared` in the parent newcodex3 repo. All grep and `node -e` checks above were executed and their outputs quoted. Nothing was installed, built, or run; no database or provider calls were made.
