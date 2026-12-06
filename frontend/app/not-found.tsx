import { Button } from "@/components/ui/button";

export default function NotFound() {
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6">
    <h1 className="text-3xl font-bold">הדף לא נמצא</h1>
    <p className="text-muted-foreground">אולי הקישור נקטע בהעתקה. פתחו אותו שוב מההודעה המקורית, או היכנסו לדף האישי.</p>
    <Button asChild><a href="/portal">לדף האישי</a></Button>
  </main>;
}
