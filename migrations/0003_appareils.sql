-- Appareils connectés : nom lisible, date de connexion et dernière utilisation.
ALTER TABLE sessions ADD COLUMN app TEXT;
ALTER TABLE sessions ADD COLUMN cree INTEGER;
ALTER TABLE sessions ADD COLUMN vu INTEGER;
-- Appareils qui se sont déjà connectés : ils ne sont pas bloqués quand quelqu'un d'autre attaque le compte.
CREATE TABLE connus (
  jeton TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  fin INTEGER NOT NULL
);
CREATE INDEX connus_user ON connus(user_id);
