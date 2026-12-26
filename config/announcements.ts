// Where each team's announcements are posted in Discord. Use a channel that only that team can see.
// Replace CONFIGURE_CHANNEL_ID with the real ID (right-click the channel, Copy ID). Until then, announcements for that team
// stay in the staff portal and nobody is pinged. Clover needs View Channel, Send Messages, Embed Links and
// "Mention @everyone, @here, and All Roles" there: Discord ignores a role ping without that last one.
export const ANNOUNCEMENT_CHANNELS = {
  moderator: "CONFIGURE_CHANNEL_ID",
  event: "CONFIGURE_CHANNEL_ID",
  support: "CONFIGURE_CHANNEL_ID",
  marketplace: "CONFIGURE_CHANNEL_ID",
} as const;
