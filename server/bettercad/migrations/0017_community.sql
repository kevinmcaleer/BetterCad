-- Community projects on the welcome card: a maker suggests a model they've shared by link, and an admin approves it
-- before it shows to everyone. Taking the share link away, or deleting the model, takes it off the card.
CREATE TABLE community (
  model_id TEXT PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('suggested', 'approved', 'rejected')),
  suggested TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
  decided TEXT
);
CREATE INDEX community_state ON community(state, decided);
