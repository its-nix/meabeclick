import { BookingShell } from '../../booking-shell';

export default function UnauthorizedQuestionnaire() {
  return (
    <BookingShell>
      <h1 className="text-2xl font-bold">אין גישה לשאלון</h1>
      <p className="mt-2 text-muted-foreground">אפשר להיכנס דרך הדף האישי של המשפחה.</p>
      <a href="/portal" className="mt-2 inline-flex min-h-11 items-center font-semibold text-primary underline">פתיחת הדף האישי</a>
    </BookingShell>
  );
}
