import QRCode from "qrcode";

export async function createTicketQr(input: { bookingId: string; ticketIndex: number; attendeeId: string }) {
  const payload = `ticket:${input.bookingId}:${input.ticketIndex}:${input.attendeeId}`;
  const qrDataUrl = await QRCode.toDataURL(payload, { errorCorrectionLevel: "M", margin: 1, width: 320 });
  return { payload, qrDataUrl };
}
