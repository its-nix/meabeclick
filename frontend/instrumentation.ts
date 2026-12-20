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
}
