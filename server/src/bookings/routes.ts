import { Router } from "express";
import { z } from "zod";
import { asyncRoute, requireAuth, type AuthedRequest } from "@learning/shared";
import { bookTickets, cancelBooking } from "./service.js";

const router = Router();

const bookSchema = z.object({
  ticketTypeId: z.string(),
  quantity: z.number().int().min(1).max(10)
});

router.post("/", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const input = bookSchema.parse(req.body);
  const result = await bookTickets(req.user!, input);
  res.status(result.status === "WAITLISTED" ? 202 : 201).json(result);
}));

router.post("/:bookingId/cancel", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json(await cancelBooking(req.user!, req.params.bookingId));
}));

export default router;
