export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.MEABECLICK_JOBS !== "off") {
    try {
      // The tutor loop's background jobs (lesson PDFs to Drive). A failed start must not stop the app.
      const { startDefaultJobRunner } = await import("./lib/server/tutor/default-deps");
      startDefaultJobRunner();
    } catch (error) {
      console.error("MeABeClick job runner did not start", error);
    }
  }
  if (!process.env.MEABECLICK_NEXT_API_ENTRY) return;
  if (process.env.ORIGIN?.startsWith("https:") && !process.env.ADDRESS_HEADER) {
    // Every visitor would share one address, so one client could lock sign-in
    // and booking for all. Production sets it in docker-compose.yml.
    console.error("ADDRESS_HEADER is unset: client rate limits would share one bucket. Refusing to start.");
    process.exit(1);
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
