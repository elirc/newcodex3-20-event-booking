import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.emailOutbox.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.waitlistEntry.deleteMany();
  await prisma.ticketType.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();

  const organizer = await prisma.user.create({ data: { id: "organizer-1", email: "organizer@example.com", name: "Jordan Organizer" } });
  await prisma.user.create({ data: { id: "attendee-1", email: "attendee@example.com", name: "Alex Attendee" } });

  const event = await prisma.event.create({
    data: {
      organizerId: organizer.id,
      slug: "systems-design-live-2026",
      title: "Systems Design Live 2026",
      description: "A one-day practical workshop for engineers building dependable products.",
      startsAt: new Date("2026-09-18T17:00:00Z"),
      location: "Seattle, WA",
      ticketTypes: {
        create: [
          { name: "General Admission", priceCents: 9900, capacity: 150, perUserLimit: 4 },
          { name: "Workshop Plus", priceCents: 19900, capacity: 40, perUserLimit: 2 }
        ]
      }
    }
  });

  console.log({ eventId: event.id });
}

main().finally(async () => prisma.$disconnect());
