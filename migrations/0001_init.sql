-- Comptes. "hash" = SHA-256(sel + clé dérivée du mot de passe sur l'appareil).
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patron','vendeur')),
  sel TEXT NOT NULL,
  hash TEXT NOT NULL,
  actif INTEGER NOT NULL DEFAULT 1,
  cree INTEGER NOT NULL
);
CREATE TABLE sessions (
  jeton TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  fin INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE essais (cle TEXT PRIMARY KEY, n INTEGER NOT NULL, fin INTEGER NOT NULL);

-- Toutes les données. Chaque écriture reçoit un nouveau "n" : un appareil demande
-- simplement ce qui dépasse le dernier "n" qu'il connaît.
-- pub = version visible par un vendeur (sans prix d'achat) ; NULL = réservé au patron.
CREATE TABLE objets (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  pub TEXT,
  par INTEGER NOT NULL,
  recu INTEGER NOT NULL
);
