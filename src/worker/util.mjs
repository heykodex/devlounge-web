export const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
/** 128 bits from the platform CSPRNG. Used for every public identifier and token. */
export const randomId = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async data => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));

/** An error whose message is safe to show to the person who caused it. */
export class UserError extends Error {}

export const RECORD_ID = /^[a-f0-9]{32}$/;
/** Accepts a bare modlog id or a pasted modlog URL. */
export const parseModlogId = input => {
  const id = String(input).trim().replace(/[<>]/g, '').replace(/\/+$/, '').split('/').pop().toLowerCase();
  if (!RECORD_ID.test(id)) throw new UserError('That isn’t a modlog ID. Paste the ID or the modlog link.');
  return id;
};
export const modlogUrl = (config, id) => `${config.siteUrl}/modlogs/${id}`;

/**
 * Is this form post from our own site? A browser sends `Origin: null` when the page was reached through a redirect from
 * another site (such as Discord's login), so that is accepted only when the browser also says the request is same-origin.
 * The CSRF token and the SameSite cookie still have to match as well.
 */
export function fromOwnSite(request, expectedOrigin) {
  const origin = request.headers.get('origin');
  if (!origin || origin === expectedOrigin) return true;
  return origin === 'null' && request.headers.get('sec-fetch-site') === 'same-origin';
}
