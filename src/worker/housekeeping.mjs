import { dropOldSightings } from './verify-checks.mjs';
import { dropOldDms } from './staff-delivery.mjs';
import { retryDms } from './appeals-data.mjs';
import { retryDms as retryTicketDms } from './tickets-data.mjs';
import { retryDms as retryMarketDms, retryLogs, publishWaiting } from './marketplace-data.mjs';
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
  await dropOldSightings(ctx).catch(e => console.error('old sightings', e.message));
  await dropOldDms(ctx).catch(e => console.error('old staff DMs', e.message));
  await retryDms(ctx).catch(e => console.error('appeal DM retry failed', e.message));
  await retryTicketDms(ctx).catch(e => console.error('ticket DM retry failed', e.message));
  await retryMarketDms(ctx).catch(e => console.error('marketplace DM retry failed', e.message));
  await publishWaiting(ctx).catch(e => console.error('waiting listings failed', e.message));
  await retryLogs(ctx).catch(e => console.error('marketplace log retry failed', e.message));
}
