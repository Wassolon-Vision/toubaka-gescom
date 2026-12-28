-- Assistant commercial : une conversation par personne (avec), entre elle et le patron.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cid TEXT NOT NULL UNIQUE,               -- numéro choisi par l'appareil : un nouvel essai ne crée pas de doublon
  avec INTEGER NOT NULL REFERENCES users(id),
  de INTEGER NOT NULL REFERENCES users(id),
  nom TEXT NOT NULL,
  pat INTEGER NOT NULL,                   -- 1 = écrit par le patron
  tx TEXT NOT NULL,
  t INTEGER NOT NULL,
  lu INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX messages_avec ON messages(avec, id);
CREATE INDEX messages_non_lus ON messages(pat, avec) WHERE lu = 0;
