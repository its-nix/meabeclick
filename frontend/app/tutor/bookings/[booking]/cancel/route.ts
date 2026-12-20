import { pageHandlers } from "@/lib/server/pages/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ booking: string }> }) =>
  pageHandlers().cancelLesson(req, (await params).booking);
