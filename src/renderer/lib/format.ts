const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o });
const DAY = f({ weekday: 'long', day: 'numeric', month: 'long' }), DAY_YEAR = f({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const MONTH = f({ month: 'long', year: 'numeric' }), TIME = f({ hour: 'numeric', minute: '2-digit' }), MON = f({ month: 'long' });
export const monthName = (key: string) => MONTH.format(Date.parse(`${key}-01T00:00:00Z`));
export const monthOnly = (key: string) => MON.format(Date.parse(`${key}-01T00:00:00Z`));
export const dayName = (key: string) => {
  const t = Date.parse(`${key}T00:00:00Z`);
  return (key.slice(0, 4) === String(new Date().getFullYear()) ? DAY : DAY_YEAR).format(t);
};
export const longDate = (t: number) => DAY_YEAR.format(t);
export const time = (t: number) => TIME.format(t);
export const duration = (s: number) => {
  const n = Math.max(0, Math.round(s)), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), x = String(n % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
export const bytes = (n: number) => {
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
};
export const num = (n: number) => n.toLocaleString();
export const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const message = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
