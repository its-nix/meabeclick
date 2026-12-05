export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.MEABECLICK_NEXT_API_ENTRY) return;
  if (process.env.ORIGIN?.startsWith("https:") && !process.env.ADDRESS_HEADER) {
    console.warn("ADDRESS_HEADER is unset. Client rate limits share one bucket.");
  }
  try {
    const { getApiRuntime } = await import("./lib/api-runtime");
    await getApiRuntime()?.startApiRuntime();
  } catch (error) {
    // Next can keep its listener open after a failed instrumentation hook.
    // Exit so the supervisor reports a failed app and can recover or roll back.
    console.error("MeABeClick API startup failed", error);
    process.exit(1);
  }
}
