'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) !== 22) {
  throw new Error('Windows x64 packaging requires x64 Node.js 22.');
}

// Check the exact runtime to be distributed, not just the Electron host.
const db = new DatabaseSync(':memory:');
try {
  db.exec("CREATE VIRTUAL TABLE smoke USING fts5(body); INSERT INTO smoke VALUES ('procurator');");
  if (db.prepare("SELECT count(*) AS n FROM smoke WHERE smoke MATCH 'procurator'").get().n !== 1) {
    throw new Error('Node SQLite FTS5 capability check failed.');
  }
} finally {
  db.close();
}
const source = path.dirname(process.execPath);
// Catch missing installer resources before the expensive packaging step.
const { nsis } = require('../electron-builder.json');
const installerInclude = path.resolve(__dirname, '..', nsis.include);
if (!fs.statSync(installerInclude, { throwIfNoEntry: false })?.isFile()) {
  throw new Error(`Missing Windows installer include: ${installerInclude}`);
}

const destination = path.resolve(__dirname, '../build/node-runtime');
fs.mkdirSync(destination, { recursive: true });
const license = ['LICENSE', 'LICENSE.txt'].map(name => path.join(source, name)).find(p => fs.existsSync(p));
if (!license) throw new Error('Node.js distribution LICENSE is missing; use the official Node 22 x64 distribution.');
fs.copyFileSync(process.execPath, path.join(destination, 'node.exe'));
fs.copyFileSync(license, path.join(destination, 'LICENSE'));
console.log('Prepared standalone Node ' + process.version + ' with verified SQLite FTS5 support.');
