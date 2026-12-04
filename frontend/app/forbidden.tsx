import { Button } from "@/components/ui/button";

export default function ForbiddenPage() {
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6">
    <h1 className="text-3xl font-bold">אין גישה לדף הזה</h1>
    <p className="text-muted-foreground">אפשר להמשיך לדף האישי או ללוח הבקרה.</p>
    <div className="flex flex-wrap gap-2">
      <Button asChild><a href="/portal">לדף האישי</a></Button>
      <Button variant="outline" asChild><a href="/app/dashboard">ללוח הבקרה</a></Button>
    </div>
  </main>;
}
