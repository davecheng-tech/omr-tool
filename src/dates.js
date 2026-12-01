// Local-time date formats: YYYY-MM-DD and YYYY-MM-DD HH:MM(:SS).

const pad = (n) => String(n).padStart(2, '0');

export function ymd(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function ymdhm(t = Date.now(), seconds = false) {
  const d = new Date(t);
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ''}`;
}
