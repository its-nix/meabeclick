import { tutorLoopHandlers } from "@/lib/server/tutor/default-deps";

export const GET = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  tutorLoopHandlers().file(req, (await params).id);
