// Where announcements are posted in Discord. Use channels that only the people they are for can see.
// Replace CONFIGURE_CHANNEL_ID with the real ID (right-click the channel, Copy ID). Until then, those announcements stay in the
// staff portal and nobody is pinged. The DevLounge bot needs View Channel, Send Messages, Embed Links and
// "Mention @everyone, @here, and All Roles" there: Discord ignores a role ping without that last one.
export const ANNOUNCEMENT_CHANNELS = {
  training: "CONFIGURE_CHANNEL_ID", // every trial
  moderator: "CONFIGURE_CHANNEL_ID",
  "moderator-trial": "CONFIGURE_CHANNEL_ID",
  event: "CONFIGURE_CHANNEL_ID",
  "event-trial": "CONFIGURE_CHANNEL_ID",
  support: "CONFIGURE_CHANNEL_ID",
  "support-trial": "CONFIGURE_CHANNEL_ID",
  marketplace: "CONFIGURE_CHANNEL_ID",
  "marketplace-trial": "CONFIGURE_CHANNEL_ID",
} as const;
