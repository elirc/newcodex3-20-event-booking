import { Prisma, PrismaClient } from "@prisma/client";
import { ConflictError, NotFoundError, ValidationError, type SessionUser } from "@learning/shared";
import { createTicketQr } from "../tickets/qr.js";

const prisma = new PrismaClient();

type LockedTicketType = {
  id: string;
  name: string;
  capacity: number;
  soldCount: number;
  perUserLimit: number;
};

export async function bookTickets(actor: SessionUser, input: { ticketTypeId: string; quantity: number }) {
  if (input.quantity < 1) throw new ValidationError("Quantity must be at least 1");

  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<LockedTicketType[]>`
      SELECT id, name, capacity, "soldCount", "perUserLimit"
      FROM "TicketType"
      WHERE id = ${input.ticketTypeId}
      FOR UPDATE
    `;
    const ticketType = rows[0];
    if (!ticketType) throw new NotFoundError("Ticket type");
    if (input.quantity > ticketType.perUserLimit) throw new ConflictError("Quantity exceeds per-user ticket limit");

    const alreadyBooked = await tx.booking.aggregate({
      where: { attendeeId: actor.id, ticketTypeId: input.ticketTypeId, status: "CONFIRMED" },
      _sum: { quantity: true }
    });
    const newTotal = (alreadyBooked._sum.quantity ?? 0) + input.quantity;
    if (newTotal > ticketType.perUserLimit) throw new ConflictError("Per-user ticket limit would be exceeded");

    const available = ticketType.capacity - ticketType.soldCount;
    if (available < input.quantity) {
      const waitlist = await tx.waitlistEntry.create({
        data: { attendeeId: actor.id, ticketTypeId: input.ticketTypeId, quantity: input.quantity }
      });
      return { status: "WAITLISTED" as const, waitlist };
    }

    const booking = await tx.booking.create({
      data: { attendeeId: actor.id, ticketTypeId: input.ticketTypeId, quantity: input.quantity }
    });

    for (let index = 0; index < input.quantity; index += 1) {
      const qr = await createTicketQr({ bookingId: booking.id, ticketIndex: index + 1, attendeeId: actor.id });
      await tx.ticket.create({
        data: { bookingId: booking.id, qrPayload: qr.payload, qrDataUrl: qr.qrDataUrl }
      });
    }

    await tx.ticketType.update({
      where: { id: input.ticketTypeId },
      data: { soldCount: { increment: input.quantity } }
    });

    await tx.emailOutbox.create({
      data: {
        to: actor.email,
        subject: `Your ${ticketType.name} tickets are confirmed`,
        html: `<p>Your booking ${booking.id} is confirmed for ${input.quantity} ticket(s).</p>`
      }
    });

    return {
      status: "CONFIRMED" as const,
      booking: await tx.booking.findUnique({ where: { id: booking.id }, include: { tickets: true, ticketType: { include: { event: true } } } })
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function cancelBooking(actor: SessionUser, bookingId: string) {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findFirst({ where: { id: bookingId, attendeeId: actor.id } });
    if (!booking) throw new NotFoundError("Booking");
    if (booking.status !== "CONFIRMED") throw new ConflictError("Only confirmed bookings can be cancelled");

    await tx.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });
    await tx.ticketType.update({ where: { id: booking.ticketTypeId }, data: { soldCount: { decrement: booking.quantity } } });
    return { cancelled: true, ticketTypeId: booking.ticketTypeId };
  });
}
