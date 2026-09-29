# Event Booking Upskill Lab

This guide uses the event booking app to teach capacity allocation, `SELECT ... FOR UPDATE`, QR ticket creation, transactional email outbox, waitlist jobs, and system-design interview answers for scarcity/concurrency problems.

## Fast Track

**Inferred commands:** from [server/package.json](../server/package.json) and [client/package.json](../client/package.json).

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from repo root | Inferred, not run |
| Run API | `npm run dev -w @learning/event-booking-server` | Inferred, not run |
| Run UI | `npm run dev -w @learning/event-booking-client` | Inferred, not run |
| Seed | `npm run seed -w @learning/event-booking-server` | Inferred, not run |
| Typecheck | `npm run typecheck -w @learning/event-booking-server` | Inferred, not run |

First files to open:

1. [schema.prisma](../server/prisma/schema.prisma#L10-L107) - events, ticket types, bookings, tickets, waitlist, email outbox.
2. [bookings/service.ts](../server/src/bookings/service.ts#L15-L85) - capacity lock, booking, waitlist, cancellation.
3. [qr.ts](../server/src/tickets/qr.ts#L1-L7) - QR payload generation.
4. [email.ts](../server/src/jobs/email.ts#L7-L29) - email outbox processor.
5. [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33) - waitlist promotion.
6. [App.tsx](../client/src/App.tsx#L8-L47) - booking UI mock.

Fast win: add client-side guard that disables "Book tickets" when quantity exceeds the selected ticket limit in [App.tsx](../client/src/App.tsx#L36-L41). Teach-back: explain why the server still needs the limit check at [bookings/service.ts](../server/src/bookings/service.ts#L27-L34).

## System Map

```text
React ticket picker
  -> booking API
    -> booking service transaction
      -> SELECT ... FOR UPDATE on TicketType
      -> Booking + Ticket rows + EmailOutbox row
        -> email worker
        -> waitlist promotion worker
```

| Layer | Owns | Anchors | Must not own |
| --- | --- | --- | --- |
| UI | Ticket type selection and quantity intent | [App.tsx](../client/src/App.tsx#L8-L47) | Capacity truth |
| Booking service | Locking, limits, allocation, cancellation | [bookings/service.ts](../server/src/bookings/service.ts#L15-L85) | External email send calls |
| QR helper | Ticket payload and QR image generation | [qr.ts](../server/src/tickets/qr.ts#L1-L7) | Booking authorization |
| Email worker | Delivery attempts and status | [email.ts](../server/src/jobs/email.ts#L7-L29) | Capacity allocation |
| Waitlist worker | Promotion notifications | [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33) | Confirmed booking creation |
| Persistence | Event/ticket/booking/outbox model | [schema.prisma](../server/prisma/schema.prisma#L32-L107) | Provider-side delivery state |

## Domain Glossary

| Term | Meaning | Where |
| --- | --- | --- |
| Event | Organizer-created happening | [schema.prisma](../server/prisma/schema.prisma#L32-L44) |
| TicketType | Capacity and price bucket | [schema.prisma](../server/prisma/schema.prisma#L46-L59) |
| Booking | Attendee allocation for quantity | [schema.prisma](../server/prisma/schema.prisma#L61-L73) |
| Ticket | Individual QR-bearing credential | [schema.prisma](../server/prisma/schema.prisma#L75-L83) |
| WaitlistEntry | Request when capacity is unavailable | [schema.prisma](../server/prisma/schema.prisma#L85-L96) |
| EmailOutbox | Deferred email side-effect record | [schema.prisma](../server/prisma/schema.prisma#L98-L107) |

## Key Flows

### Flow: Book Tickets With Capacity Lock

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate | Service | [bookings/service.ts](../server/src/bookings/service.ts#L15-L17) | Rejects invalid quantity | Missing upper bound in route/service mismatch |
| Lock | DB/service | [bookings/service.ts](../server/src/bookings/service.ts#L18-L24) | Locks ticket type row with `FOR UPDATE` | Long transaction if slow side effects happen inside |
| Limit | Service | [bookings/service.ts](../server/src/bookings/service.ts#L27-L35) | Checks per-user total | Race controlled by locked ticket type, not user aggregate |
| Capacity | Service | [bookings/service.ts](../server/src/bookings/service.ts#L36-L42) | Waitlists if insufficient seats | Waitlist can duplicate user requests |
| Allocate | Service | [bookings/service.ts](../server/src/bookings/service.ts#L44-L58) | Creates booking/tickets and increments sold count | QR generation happens inside transaction |
| Outbox | Service | [bookings/service.ts](../server/src/bookings/service.ts#L60-L66) | Queues email | Good: no provider call inside booking path |

Drill: explain why `FOR UPDATE` matters when two users try to book the last seat.

### Flow: Generate QR Tickets

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Loop | Booking service | [bookings/service.ts](../server/src/bookings/service.ts#L48-L53) | Creates one ticket per quantity | Slow for large quantities |
| Payload | QR helper | [qr.ts](../server/src/tickets/qr.ts#L3-L7) | Builds payload and data URL | Payload should be signed in production |
| Persist | DB | [schema.prisma](../server/prisma/schema.prisma#L75-L83) | Stores unique payload and QR image | Large data URLs increase DB size |

### Flow: Email Confirmation Outbox

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Enqueue | Booking service | [bookings/service.ts](../server/src/bookings/service.ts#L60-L66) | Creates `PENDING` email row | Email content is minimal |
| Process | Worker | [email.ts](../server/src/jobs/email.ts#L7-L29) | Sends through Resend, marks sent/failed | Failed messages are not retried after `FAILED` |
| Persist status | DB | [schema.prisma](../server/prisma/schema.prisma#L98-L107) | Tracks status, attempts, sentAt | No backoff schedule |

### Flow: Waitlist Promotion

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Capacity check | Worker | [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L12) | Computes available seats | No lock on ticket type |
| Select entries | Worker | [waitlist.ts](../server/src/jobs/waitlist.ts#L13-L18) | Finds oldest eligible entries | Multiple entries can over-notify against same seats |
| Notify | Worker | [waitlist.ts](../server/src/jobs/waitlist.ts#L20-L29) | Marks promoted and queues email | Promotion is not a reservation |

## Stack Mastery

**Concurrency control:** [bookings/service.ts](../server/src/bookings/service.ts#L18-L24) is the core interview example. Junior answer: "lock the row." Mid-level answer: "read capacity and increment sold count in one transaction." Senior answer: "keep transaction short, define isolation level, avoid external I/O, add tests for concurrent booking."

**Outbox pattern:** [bookings/service.ts](../server/src/bookings/service.ts#L60-L66) records email intent, and [email.ts](../server/src/jobs/email.ts#L7-L29) sends later. This reduces blast radius from email provider outages.

**React client validation:** [App.tsx](../client/src/App.tsx#L36-L43) can guide the user, but server checks remain authoritative at [bookings/service.ts](../server/src/bookings/service.ts#L27-L35).

## Pattern Cards

### Pattern: Row Lock For Scarce Resource

**Problem:** Prevent overselling finite capacity.
**Real example:** [bookings/service.ts](../server/src/bookings/service.ts#L18-L24).
**Second example:** sold count increment at [bookings/service.ts](../server/src/bookings/service.ts#L55-L58).
**Failure modes:** slow work inside transaction, missing lock in promotion path.
**Drill:** Write the interleaving that oversells without the lock.

### Pattern: Outbox For External Side Effects

**Problem:** External providers fail independently of database commits.
**Real example:** [bookings/service.ts](../server/src/bookings/service.ts#L60-L66).
**Second example:** worker sends later at [email.ts](../server/src/jobs/email.ts#L14-L25).
**Failure modes:** no retry policy, marking failed permanently too early.

### Pattern: Waitlist As Deferred Intent

**Problem:** Capture demand when capacity is sold out.
**Real example:** [bookings/service.ts](../server/src/bookings/service.ts#L36-L42).
**Second example:** promotion worker at [waitlist.ts](../server/src/jobs/waitlist.ts#L13-L29).
**Failure modes:** duplicate entries, no reservation window, over-notification.

### Pattern: Server-Enforced Limit

**Problem:** Client controls are bypassable.
**Real example:** [bookings/service.ts](../server/src/bookings/service.ts#L27-L35).
**Second example:** UI displays limit at [App.tsx](../client/src/App.tsx#L36-L40).
**Failure modes:** only disabling a button without service validation.

## Code Reading Gym

Annotation drills:

1. [bookings/service.ts](../server/src/bookings/service.ts#L18-L35): annotate lock, per-user invariant, failure modes.
2. [bookings/service.ts](../server/src/bookings/service.ts#L44-L72): annotate booking allocation and side effects.
3. [email.ts](../server/src/jobs/email.ts#L14-L25): annotate retry behavior.
4. [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33): annotate promotion invariants.
5. [qr.ts](../server/src/tickets/qr.ts#L3-L7): annotate payload trust assumptions.

Fake-code contrast:

```ts
// Illustrative fake code: not from this repo.
const ticketType = await prisma.ticketType.findUnique({ where: { id } });
if (ticketType.soldCount < ticketType.capacity) {
  await prisma.ticketType.update({ data: { soldCount: ticketType.soldCount + 1 } });
}
```

Better shape: lock with `FOR UPDATE` at [bookings/service.ts](../server/src/bookings/service.ts#L18-L24), then update sold count inside the same transaction at [bookings/service.ts](../server/src/bookings/service.ts#L55-L58).

Review kata: a PR sends email directly inside booking after creating tickets. Important finding: provider latency/failure would extend the transaction; use [EmailOutbox](../server/prisma/schema.prisma#L98-L107).

## Quality Engineering

Testing recipes:

- Concurrent booking test for last seat using [bookings/service.ts](../server/src/bookings/service.ts#L18-L58).
- Per-user limit test at [bookings/service.ts](../server/src/bookings/service.ts#L27-L35).
- Sold-out returns waitlist at [bookings/service.ts](../server/src/bookings/service.ts#L36-L42).
- Cancel decrements sold count at [bookings/service.ts](../server/src/bookings/service.ts#L75-L85).
- Email worker marks sent/failed at [email.ts](../server/src/jobs/email.ts#L14-L25).
- Waitlist promotion queues emails at [waitlist.ts](../server/src/jobs/waitlist.ts#L20-L29).

Debug scenarios:

1. Oversold tickets: inspect lock and sold count update at [bookings/service.ts](../server/src/bookings/service.ts#L18-L58).
2. Confirmation email missing: inspect outbox write at [bookings/service.ts](../server/src/bookings/service.ts#L60-L66), then worker status at [email.ts](../server/src/jobs/email.ts#L22-L25).
3. Waitlist user notified but cannot book: inspect [waitlist.ts](../server/src/jobs/waitlist.ts#L10-L18); no reservation exists.
4. QR scans invalid: inspect payload at [qr.ts](../server/src/tickets/qr.ts#L3-L7).
5. User cancels someone else's booking: inspect ownership filter at [bookings/service.ts](../server/src/bookings/service.ts#L75-L78).

Security checklist:

- Booking cancellation must filter by attendee id.
- Ticket QR payloads should be signed or opaque in production.
- Organizer event creation should require organizer/admin role.
- Rate-limit booking attempts.
- Email HTML should avoid user-controlled unsanitized content.
- Waitlist promotion must avoid leaking event details to wrong users.

## Contribution Practice

Good first tickets:

1. Disable booking button when quantity exceeds limit. Anchor: [App.tsx](../client/src/App.tsx#L36-L41).
2. Add QR payload signing design note. Anchor: [qr.ts](../server/src/tickets/qr.ts#L3-L7).
3. Add email retry eligibility for `FAILED` rows under max attempts. Anchor: [email.ts](../server/src/jobs/email.ts#L22-L25).
4. Add duplicate waitlist prevention. Anchor: [schema.prisma](../server/prisma/schema.prisma#L85-L96).
5. Add cancellation-triggered waitlist promotion call. Anchor: [bookings/service.ts](../server/src/bookings/service.ts#L75-L85).

Mid-level tickets:

1. Add reservation window for promoted waitlist entries.
2. Add check-in endpoint that validates QR payload and sets `checkedInAt`.
3. Add organizer dashboard for sales and waitlist metrics.
4. Move QR generation outside critical lock or bound quantity more strictly.

Senior projects:

1. Design a high-demand ticket onsale architecture with queueing.
2. Design a resilient email outbox with backoff, idempotency, and dead-letter states.
3. Design signed ticket credentials and fraud-resistant check-in.
4. Design waitlist reservation semantics and expiration jobs.

## Interview Prep From This App

Language/runtime:

- What is the cost of `await createTicketQr` inside a loop at [bookings/service.ts](../server/src/bookings/service.ts#L48-L53)? Senior answer includes transaction duration and bounded quantity.

Framework/database:

- Explain why `$queryRaw` is used at [bookings/service.ts](../server/src/bookings/service.ts#L19-L24). What safety properties come from Prisma parameter interpolation?

System design:

- Design event booking for the last seat. Junior: check capacity. Mid-level: transaction and row lock. Senior: isolation, queueing, idempotency, monitoring, waitlist, payment reservation, rollback.

Code review:

- What would you block if a PR removed `attendeeId` from the cancellation query at [bookings/service.ts](../server/src/bookings/service.ts#L75-L78)?

Behavioral:

- "Tell me about handling external service failure." Use the email outbox split between [bookings/service.ts](../server/src/bookings/service.ts#L60-L66) and [email.ts](../server/src/jobs/email.ts#L7-L29).

## Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| QR generation inside transaction | [bookings/service.ts](../server/src/bookings/service.ts#L48-L53) | Longer lock duration | Medium | Precompute bounded or move after allocation with compensation |
| Waitlist promotion lacks lock/reservation | [waitlist.ts](../server/src/jobs/waitlist.ts#L5-L33) | Over-notification | High | Lock ticket type and create reservation |
| Failed emails not retried | [email.ts](../server/src/jobs/email.ts#L22-L25) | Lost confirmations | High | Retry with attempts/backoff |
| QR payload is predictable | [qr.ts](../server/src/tickets/qr.ts#L3-L7) | Forgery risk | Medium | Sign or use opaque random token |

## Verification Notes

Inspected on 2026-07-04: booking service, email job, waitlist job, QR helper, Prisma schema, React app, package scripts. Commands were limited to line-numbered file reads. No database, provider, or concurrency tests were run.
