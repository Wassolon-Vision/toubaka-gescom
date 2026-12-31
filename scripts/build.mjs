// Copie public/ vers dist/ et inscrit dans sw.js la liste des fichiers et un numéro de version.
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
rmSync('dist', { recursive: true, force: true });
cpSync('public', 'dist', { recursive: true });
const fichiers = readdirSync('dist', { recursive: true }).map(f => f.replaceAll('\\', '/'))
  .filter(f => statSync('dist/' + f).isFile() && !['sw.js', '_headers'].includes(f)).sort();
const h = createHash('sha256');
for (const f of [...fichiers, 'sw.js']) h.update(f).update(readFileSync('dist/' + f));
const liste = Object.fromEntries(fichiers.map(f => [f === 'index.html' ? '/' : '/' + f, createHash('sha256').update(readFileSync('dist/' + f)).digest('hex').slice(0, 16)]));
writeFileSync('dist/sw.js', readFileSync('dist/sw.js', 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 12)).replace('__FICHIERS__', JSON.stringify(liste)));
