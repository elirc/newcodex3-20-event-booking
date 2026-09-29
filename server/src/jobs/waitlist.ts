import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export async function promoteWaitlist(ticketTypeId: string) {
  return prisma.$transaction(async (tx) => {
    const ticketType = await tx.ticketType.findUnique({ where: { id: ticketTypeId } });
    if (!ticketType) return { promoted: 0 };

    const available = ticketType.capacity - ticketType.soldCount;
    if (available < 1) return { promoted: 0 };

    const entries = await tx.waitlistEntry.findMany({
      where: { ticketTypeId, promotedAt: null, quantity: { lte: available } },
      orderBy: { createdAt: "asc" },
      take: 5,
      include: { attendee: true, ticketType: { include: { event: true } } }
    });

    for (const entry of entries) {
      await tx.waitlistEntry.update({ where: { id: entry.id }, data: { promotedAt: new Date() } });
      await tx.emailOutbox.create({
        data: {
          to: entry.attendee.email,
          subject: `Tickets opened for ${entry.ticketType.event.title}`,
          html: `<p>${entry.quantity} ticket(s) are available for a limited time. Complete booking from your waitlist page.</p>`
        }
      });
    }

    return { promoted: entries.length };
  });
}
