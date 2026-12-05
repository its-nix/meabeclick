export class DashboardRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function dashboardRequest<T>(path: string, method = "GET", data?: object): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  if (response.status === 401) throw new DashboardRequestError("ההתחברות פגה. רעננו את הדף והתחברו מחדש.", 401);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.error ?? body?.message;
    throw new DashboardRequestError(
      typeof message === "string" ? message : "הפעולה לא הושלמה. אפשר לנסות שוב.",
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }
  return body as T;
}
