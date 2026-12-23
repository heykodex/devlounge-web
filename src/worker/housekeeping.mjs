import { retryDms } from './appeals-data.mjs';
/** Hourly tidy-up of the website's own short-lived rows. The bot cleans up after itself. */
export async function housekeeping(ctx) {
  const now = ctx.now();
  await ctx.db.batch([
    ['DELETE FROM sessions WHERE expires_at<?', [now]],
    ['DELETE FROM staff_sessions WHERE expires_at<? OR created_at<?', [now, now - 90 * 86400]],
    ['DELETE FROM appeal_sessions WHERE expires_at<?', [now]],
    ['DELETE FROM oauth_states WHERE expires_at<?', [now]],
    ['DELETE FROM rate_limits WHERE window_start<?', [now - 3600]],
  ]);
  await retryDms(ctx).catch(e => console.error('appeal DM retry failed', e.message));
}
