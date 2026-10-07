# 20. Event Booking System

Enterprise patterns demonstrated:

- Organizer-owned events with multiple ticket types and capacity.
- Seat-count limits enforced by service validation.
- Concurrent booking safety using `SELECT ... FOR UPDATE`.
- QR-code ticket payload generation.
- Transactional email dispatch boundary.
- Waitlist promotion job, triggered manually via `POST /api/jobs/waitlist/:ticketTypeId` (cancellation does not trigger it yet).

The booking transaction only locks the ticket type row long enough to allocate inventory and create tickets. Email work is deferred so external providers cannot hold database locks open.
