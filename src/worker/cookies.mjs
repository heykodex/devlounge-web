/** Reading and writing cookies. */
export const cookies = request => Object.fromEntries((request.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
export const cookie = (name, value, maxAge, httpOnly = true) => `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure${httpOnly ? '; HttpOnly' : ''}`;
