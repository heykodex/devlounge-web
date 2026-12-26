-- The launch spin is gone. The first 100 members are Early Members: a badge in their inventory.
-- spin_slots stays as the numbered list of Early Members; spun_at now records when they first saw the welcome page.
-- Past spin prizes stay in the inventory.
INSERT INTO inventory (id, discord_id, prize, created_at)
SELECT lower(hex(randomblob(16))), s.discord_id, 'early-member', s.granted_at FROM spin_slots s
WHERE NOT EXISTS (SELECT 1 FROM alt_links WHERE alt_discord_id=s.discord_id)
  AND NOT EXISTS (SELECT 1 FROM inventory i WHERE i.discord_id=s.discord_id AND i.prize='early-member');
