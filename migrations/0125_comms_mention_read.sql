-- Private to the recipient. The message's existing retention and removal
-- rules also remove its read flag. No copy of the message or read timestamp.
ALTER TABLE dzn_comms_mentions ADD COLUMN is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1));
CREATE INDEX idx_comms_mentions_unread ON dzn_comms_mentions(recipient_user_id, message_id) WHERE is_read=0;
