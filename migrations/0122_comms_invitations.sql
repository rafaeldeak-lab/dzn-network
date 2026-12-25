-- Invitations never confer access. Only an accepted membership permits history or writes.
CREATE TABLE IF NOT EXISTS dzn_comms_invitations (
  channel_id TEXT NOT NULL REFERENCES dzn_comms_channels(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','declined')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (channel_id, user_id),
  CHECK (user_id <> inviter_id)
);
CREATE INDEX IF NOT EXISTS idx_comms_invite_receiver ON dzn_comms_invitations(user_id, state, created_at);
CREATE INDEX IF NOT EXISTS idx_comms_invite_sender ON dzn_comms_invitations(inviter_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comms_invite_expiry ON dzn_comms_invitations(created_at);
