import cors from "cors";
import express from "express";
import helmet from "helmet";
import { errorHandler } from "@learning/shared";
import bookingRoutes from "./bookings/routes.js";
import eventRoutes from "./events/routes.js";
import { sendPendingEmails } from "./jobs/email.js";
import { promoteWaitlist } from "./jobs/waitlist.js";

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }));
app.use(express.json());
app.use((req, _res, next) => {
  req.user = { id: req.header("x-user-id") ?? "attendee-1", email: req.header("x-user-email") ?? "attendee@example.com", roles: [req.header("x-organizer") ? "organizer" : "reader"] };
  next();
});

app.get("/health", (_req, res) => res.json({ ok: true, service: "event-booking" }));
app.use("/api/events", eventRoutes);
app.use("/api/bookings", bookingRoutes);
app.post("/api/jobs/email", async (_req, res) => res.json(await sendPendingEmails()));
app.post("/api/jobs/waitlist/:ticketTypeId", async (req, res) => res.json(await promoteWaitlist(req.params.ticketTypeId)));
app.use(errorHandler);

app.listen(process.env.PORT ?? 4020, () => {
  console.log("Event booking API listening");
});
