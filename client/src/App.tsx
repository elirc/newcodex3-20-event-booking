import { useState } from "react";

const ticketTypes = [
  { id: "ga", name: "General Admission", priceCents: 9900, remaining: 32, limit: 4 },
  { id: "workshop", name: "Workshop Plus", priceCents: 19900, remaining: 3, limit: 2 }
];

export default function App() {
  const [selectedId, setSelectedId] = useState("ga");
  const [quantity, setQuantity] = useState(1);
  const [status, setStatus] = useState<"idle" | "confirmed" | "waitlisted">("idle");
  const selected = ticketTypes.find((ticket) => ticket.id === selectedId)!;

  function book() {
    setStatus(selected.remaining >= quantity ? "confirmed" : "waitlisted");
  }

  return (
    <main className="event-shell">
      <section className="event">
        <p className="date">September 18, 2026 / Seattle, WA</p>
        <h1>Systems Design Live 2026</h1>
        <p>A one-day practical workshop for engineers building dependable products.</p>
      </section>

      <aside className="booking">
        <h2>Tickets</h2>
        <label>
          Ticket type
          <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            {ticketTypes.map((ticket) => (
              <option key={ticket.id} value={ticket.id}>{ticket.name} / ${(ticket.priceCents / 100).toFixed(2)}</option>
            ))}
          </select>
        </label>
        <label>
          Quantity
          <input type="number" min={1} max={selected.limit} value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} />
        </label>
        <p>{selected.remaining} remaining. Limit {selected.limit} per attendee.</p>
        <button onClick={book}>Book tickets</button>
        {status === "confirmed" && <strong className="success">Confirmed. QR tickets will arrive by email.</strong>}
        {status === "waitlisted" && <strong className="notice">Sold out. You have joined the waitlist.</strong>}
      </aside>
    </main>
  );
}
