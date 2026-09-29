import { PrismaClient } from "@prisma/client";
import { Resend } from "resend";

const prisma = new PrismaClient();
const resend = new Resend(process.env.RESEND_API_KEY ?? "re_learning");

export async function sendPendingEmails(limit = 25) {
  const messages = await prisma.emailOutbox.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: limit
  });

  for (const message of messages) {
    try {
      await resend.emails.send({
        from: process.env.EMAIL_FROM ?? "events@example.com",
        to: message.to,
        subject: message.subject,
        html: message.html
      });
      await prisma.emailOutbox.update({ where: { id: message.id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } } });
    } catch {
      await prisma.emailOutbox.update({ where: { id: message.id }, data: { status: "FAILED", attempts: { increment: 1 } } });
    }
  }

  return { processed: messages.length };
}
