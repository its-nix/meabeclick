import { tutorLoopHandlers } from "@/lib/server/tutor/default-deps";

export const POST = (req: Request) => tutorLoopHandlers().reportPrompt(req);
