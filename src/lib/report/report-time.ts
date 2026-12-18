export function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso;
  }
}
export function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}
