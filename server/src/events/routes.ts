import { Router } from "express";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { asyncRoute, requireAuth, requireRoles, type AuthedRequest } from "@learning/shared";

const prisma = new PrismaClient();
const router = Router();

const eventSchema = z.object({
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  startsAt: z.string().datetime(),
  location: z.string(),
  ticketTypes: z.array(z.object({
    name: z.string(),
    priceCents: z.number().int().min(0),
    capacity: z.number().int().positive(),
    perUserLimit: z.number().int().positive().default(4)
  }))
});

router.get("/", asyncRoute(async (_req, res) => {
  const events = await prisma.event.findMany({
    orderBy: { startsAt: "asc" },
    include: { ticketTypes: true, organizer: { select: { id: true, name: true } } }
  });
  res.json({ events });
}));

router.post("/", requireAuth, requireRoles("organizer", "admin"), asyncRoute(async (req: AuthedRequest, res) => {
  const input = eventSchema.parse(req.body);
  const event = await prisma.event.create({
    data: {
      organizerId: req.user!.id,
      slug: input.slug,
      title: input.title,
      description: input.description,
      startsAt: new Date(input.startsAt),
      location: input.location,
      ticketTypes: { create: input.ticketTypes }
    },
    include: { ticketTypes: true }
  });
  res.status(201).json({ event });
}));

export default router;
