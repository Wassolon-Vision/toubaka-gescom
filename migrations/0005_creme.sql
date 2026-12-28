-- Deuxième boutique : la crémerie a sa propre table, pour ne jamais mélanger les données.
CREATE TABLE objets_creme (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  pub TEXT,
  par INTEGER NOT NULL,
  recu INTEGER NOT NULL
);
-- Boutiques où un vendeur peut entrer : 'tbk', 'creme' ou 'tbk,creme'. Patron et développeur : toutes.
ALTER TABLE users ADD COLUMN acces TEXT NOT NULL DEFAULT 'tbk';
