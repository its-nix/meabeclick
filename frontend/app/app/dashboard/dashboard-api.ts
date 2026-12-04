export async function dashboardRequest<T>(path: string, method = "GET", data?: object): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  if (response.status === 401) throw new Error("ההתחברות פגה. רעננו את הדף והתחברו מחדש.");
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.error ?? body?.message;
    throw new Error(typeof message === "string" ? message : "הפעולה לא הושלמה. אפשר לנסות שוב.");
  }
  return body as T;
}
