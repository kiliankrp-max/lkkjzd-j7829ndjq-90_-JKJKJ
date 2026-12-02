'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { USERS_FILE } = require('./tenant');

const SECRET = process.env.APP_SECRET || (() => {
  const f = path.join(path.dirname(USERS_FILE), '.secret');
  try { return fs.readFileSync(f, 'utf8'); }
  catch { const s = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(f, s, { mode: 0o600 }); return s; }
})();

const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 7);
const sessions = new Map();

function loadUsers() {
  try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); }
  catch { return { users: [] }; }
}
function saveUsers(data) {
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}

function findByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  return loadUsers().users.find(u => u.email === e) || null;
}
function findById(id) {
  if (!id) return null;
  return loadUsers().users.find(u => u.id === id) || null;
}

function hashPwd(pwd, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pwd, s, 64).toString('hex');
  return { salt: s, hash: h };
}
function checkPwd(pwd, salt, hash) {
  const h = crypto.scryptSync(pwd, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash));
}
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

function createUser(email, password) {
  if (!validEmail(email)) throw Object.assign(new Error('email invalide'), { status: 400 });
  if (!password || password.length < 8) throw Object.assign(new Error('mot de passe trop court (min 8)'), { status: 400 });
  const e = email.trim().toLowerCase();
  if (findByEmail(e)) throw Object.assign(new Error('email deja utilise'), { status: 409 });
  const data = loadUsers();
  const { salt, hash } = hashPwd(password);
  const user = {
    id: crypto.randomBytes(12).toString('hex'),
    email: e,
    salt, hash,
    createdAt: Date.now(),
    role: data.users.length === 0 ? 'admin' : 'user',
    trialEndsAt: Date.now() + TRIAL_DAYS * 86400000,
    stripeCustomerId: null,
    subscriptionStatus: 'trialing',
    subscriptionEndsAt: null,
  };
  data.users.push(user);
  saveUsers(data);
  return user;
}

function updateUser(id, patch) {
  const data = loadUsers();
  const i = data.users.findIndex(u => u.id === id);
  if (i < 0) return null;
  data.users[i] = { ...data.users[i], ...patch };
  saveUsers(data);
  return data.users[i];
}

function createSession(uid) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { uid, createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL });
  return sid;
}
function destroySession(sid) { sessions.delete(sid); }
function readSession(sid) {
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() > s.expiresAt) { sessions.delete(sid); return null; }
  return s;
}

function sign(value) {
  return value + '.' + crypto.createHmac('sha256', SECRET).update(value).digest('hex');
}
function unsign(signed) {
  const i = (signed || '').lastIndexOf('.');
  if (i < 0) return null;
  const val = signed.slice(0, i), sig = signed.slice(i + 1);
  const exp = crypto.createHmac('sha256', SECRET).update(val).digest('hex');
  try { if (crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return val; } catch {}
  return null;
}

function setCookie(res, name, value, opts = {}) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.maxAge != null) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.secure) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : [prev]), parts.join('; ')]);
}
function clearCookie(res, name) { setCookie(res, name, '', { maxAge: 0 }); }

function readCookie(req, name) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function authFromReq(req) {
  const raw = readCookie(req, 'sid');
  if (!raw) return null;
  const sid = unsign(raw);
  if (!sid) return null;
  const sess = readSession(sid);
  if (!sess) return null;
  const user = findById(sess.uid);
  if (!user) return null;
  return { sid, user };
}

function issueSession(res, uid, secure, maxAge) {
  const sid = createSession(uid);
  const age = maxAge !== undefined ? maxAge : SESSION_TTL / 1000;
  setCookie(res, 'sid', sign(sid), { maxAge: age, secure });
  return sid;
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, email: u.email, role: u.role,
    createdAt: u.createdAt,
    trialEndsAt: u.trialEndsAt,
    subscriptionStatus: u.subscriptionStatus,
    subscriptionEndsAt: u.subscriptionEndsAt,
    hasAccess: hasAccess(u),
  };
}

function hasAccess(u) {
  if (!u) return false;
  if (u.role === 'admin') return true;
  if (u.subscriptionStatus === 'active') return true;
  if (u.subscriptionStatus === 'trialing' && u.trialEndsAt > Date.now()) return true;
  if (u.subscriptionEndsAt && u.subscriptionEndsAt > Date.now()) return true;
  return false;
}

module.exports = {
  SECRET, TRIAL_DAYS,
  loadUsers, saveUsers, findByEmail, findById,
  createUser, updateUser, checkPwd,
  createSession, destroySession, readSession,
  setCookie, clearCookie, readCookie,
  sign, unsign, authFromReq, issueSession,
  publicUser, hasAccess,
};
