'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const USERS_DIR = path.join(ROOT, 'users');
const USERS_FILE = path.join(ROOT, 'users.json');

fs.mkdirSync(USERS_DIR, { recursive: true });

function userDir(uid) {
  const d = path.join(USERS_DIR, String(uid));
  fs.mkdirSync(path.join(d, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(d, 'photos'), { recursive: true });
  return d;
}

function paths(uid) {
  const d = userDir(uid);
  return {
    dir: d,
    db: path.join(d, 'db.json'),
    config: path.join(d, 'config.json'),
    backups: path.join(d, 'backups'),
    photos: path.join(d, 'photos'),
  };
}

module.exports = { ROOT, USERS_DIR, USERS_FILE, userDir, paths };
