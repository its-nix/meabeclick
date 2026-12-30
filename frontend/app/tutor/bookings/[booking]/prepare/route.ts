import { tutorLoopHandlers } from "@/lib/server/tutor/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ booking: string }> }) =>
  tutorLoopHandlers().prepareLesson(req, (await params).booking);
