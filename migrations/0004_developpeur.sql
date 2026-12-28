-- Développeur : mêmes accès qu'un patron, mais affiché à part. Le patron peut bloquer ce compte.
ALTER TABLE users ADD COLUMN dev INTEGER NOT NULL DEFAULT 0;
