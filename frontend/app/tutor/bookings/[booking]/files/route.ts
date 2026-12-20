import { tutorLoopHandlers } from "@/lib/server/tutor/default-deps";

export const GET = async (req: Request, { params }: { params: Promise<{ booking: string }> }) =>
  tutorLoopHandlers().bookingFiles(req, (await params).booking);
