/** "10 min", "5 h", "3 d", "2 mo", "1.4 y": the predicted interval shown on a rating button. */
export function formatInterval(dueIso: string, now: Date): string {
  const ms = new Date(dueIso).getTime() - now.getTime();
  const min = ms / 60_000;
  if (min < 1) return '<1 min';
  if (min < 60) return `${Math.round(min)} min`;
  const hours = min / 60;
  if (hours < 24) return `${Math.round(hours)} h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)} d`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}
