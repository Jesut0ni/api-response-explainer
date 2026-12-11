// Human-friendly times: "in 12 minutes (Thu 11 Dec 2026, 14:05)".

export function formatDuration(seconds) {
  const s = Math.abs(Math.round(seconds));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(s / 3600);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(s / 86400);
  if (d < 60) return `${d} day${d === 1 ? '' : 's'}`;
  const mo = Math.round(d / 30.44);
  if (mo < 24) return `${mo} month${mo === 1 ? '' : 's'}`;
  const y = Math.round(d / 365.25);
  return `${y} year${y === 1 ? '' : 's'}`;
}

export function relative(date, now = Date.now()) {
  const diff = (date.getTime() - now) / 1000;
  if (Math.abs(diff) < 5) return 'just now';
  return diff > 0 ? `in ${formatDuration(diff)}` : `${formatDuration(diff)} ago`;
}

export function absolute(date) {
  try {
    return date.toLocaleString(undefined, {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return date.toISOString();
  }
}

export function formatWhen(date, now = Date.now()) {
  return `${relative(date, now)} (${absolute(date)})`;
}
