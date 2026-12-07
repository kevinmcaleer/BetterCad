-- Ask AI keys (2026-12-07): a person's own AI provider key, saved to their account only when they tick
-- "Save to my kevsrobots account", so every browser they sign in on can use Ask AI. Encrypted with AES-GCM under a
-- key derived from SECRET_KEY; the plain key is never stored.
CREATE TABLE ai_keys (
  user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  secret BLOB NOT NULL,
  modified TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  PRIMARY KEY (user_id, provider)
);
