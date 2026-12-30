-- Only validated recipients. No message text, contact list or delivery history.
CREATE TABLE dzn_comms_mentions (
  message_id TEXT NOT NULL REFERENCES dzn_comms_messages(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, recipient_user_id)
);

CREATE INDEX idx_comms_mentions_recipient ON dzn_comms_mentions(recipient_user_id, message_id);
CREATE INDEX idx_comms_speaker ON dzn_comms_messages(channel_id, author_display_name COLLATE NOCASE, visibility_state);

CREATE TRIGGER dzn_comms_mentions_unavailable
AFTER UPDATE OF visibility_state ON dzn_comms_messages
WHEN NEW.visibility_state <> 'visible'
BEGIN
  DELETE FROM dzn_comms_mentions WHERE message_id=NEW.id;
END;
