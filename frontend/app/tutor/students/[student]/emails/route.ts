import { pageHandlers } from "@/lib/server/pages/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ student: string }> }) =>
  pageHandlers().addTutorEmail(req, (await params).student);
