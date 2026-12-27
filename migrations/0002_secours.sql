-- Code de secours du patron, pour changer un mot de passe oublié. Seule son empreinte est gardée.
CREATE TABLE secours (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  hash TEXT NOT NULL,
  cree INTEGER NOT NULL
);
