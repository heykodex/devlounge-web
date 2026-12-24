/** Signed proof of who is asking, for the DevLounge Network API. Made on the server only, after the site's own login check. */
const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function signActorToken(secret, discordUserId, now = Date.now(), seconds = 60) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const payload = b64(enc.encode(JSON.stringify({ aud: 'devlounge-network', sub: discordUserId, exp: Math.floor(now / 1000) + seconds })));
  return `v1.${payload}.${b64(await crypto.subtle.sign('HMAC', key, enc.encode(`v1.${payload}`)))}`;
}
