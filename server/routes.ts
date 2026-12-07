import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import {
  ADMIN_PERMISSIONS,
  BACKUPS_DIR,
  DB_PATH,
  DEFAULT_PERMISSIONS,
  LOGO_UPLOAD_DIR,
  PRODUCTS_UPLOAD_DIR,
  RECEIPTS_UPLOAD_DIR,
  UPLOADS_DIR,
  getDb,
  getSetting,
  getTodayDateStr,
  openConfiguredDb,
  runMigrations,
  setSetting,
  writeAuditLog,
} from './db.ts';
import {
  type AuthSession,
  createSession,
  getSession,
  hashPassword,
  refreshSessionFromDb,
  revokeSession,
  revokeUserSessions,
  verifyPassword,
} from './auth.ts';
import { syncSystemNotifications } from './alerts.ts';
import {
  createPurchaseInvoiceTx,
  createSalesInvoiceTx,
  generateNextWithdrawalVoucher,
  getCashboxBalances,
  getEffectiveExchangeRate,
  recordCashTransaction,
  recordDebtPaymentTx,
  toSypMinor,
  voidPurchaseInvoiceTx,
  voidSalesInvoiceTx,
} from './accounting.ts';
import {
  createFullBackup,
  createRawSqliteSnapshot,
  restoreFromBackupBuffer,
  runAutoBackupIfDue,
  validateBackupFolder,
  wipeOperationalDataKeepLogins,
} from './backup.ts';
import { printWifiEscPosReceipt, testWifiPrinter } from './printers.ts';

declare global {
  namespace Express {
    interface Request {
      session?: AuthSession;
    }
  }
}

const memUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 35 * 1024 * 1024 }, // 35MB max for DB/Excel/images
});

function saveSafeUpload(baseDir: string, subdirUrlPrefix: string, originalName: string, buf: Buffer): string {
  const ext = path.extname(originalName).toLowerCase();
  const allowed = ['.webp', '.png', '.jpg', '.jpeg'];
  const safeExt = allowed.includes(ext) ? ext : '.webp';
  const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`;
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('مسار ملف غير صالح.');
  }
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(resolved, buf);
  return `/api/media/${subdirUrlPrefix}/${filename}`;
}

function getBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim();
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = getBearerToken(req);
  const db = getDb();
  const session = token ? refreshSessionFromDb(db, token) : null;
  if (!session) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }
  req.session = session;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.session || req.session.roleName !== 'admin') {
    res.status(403).json({ error: 'هذا الإجراء متاح للمدير العام فقط.' });
    return;
  }
  next();
}

function requirePerm(perm: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.session) {
      res.status(401).json({ error: 'غير مصرح.' });
      return;
    }
    if (req.session.roleName === 'admin' || req.session.permissions[perm]) {
      next();
      return;
    }
    res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء.' });
  };
}

export function createApiRouter() {
  const router = express.Router();

  // Serve local uploaded media safely with path confinement
  router.get('/media/:folder/:filename', (req, res) => {
    const folder = req.params.folder;
    const filename = path.basename(req.params.filename);
    const allowedFolders: Record<string, string> = {
      products: PRODUCTS_UPLOAD_DIR,
      receipts: RECEIPTS_UPLOAD_DIR,
      logo: LOGO_UPLOAD_DIR,
    };
    const baseDir = allowedFolders[folder];
    if (!baseDir) {
      res.status(404).end();
      return;
    }
    const target = path.resolve(baseDir, filename);
    if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target);
  });

  // ---------------------------------------------------------------------------
  // 1. AUTHENTICATION & FIRST-RUN SETUP
  // ---------------------------------------------------------------------------
  router.get('/auth/status', (_req, res) => {
    const db = getDb();
    const accounts = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.job_title, u.is_primary_admin, r.name as role_name
         FROM users u
         JOIN roles r ON u.role_id = r.id
         WHERE u.is_active = 1
         ORDER BY u.is_primary_admin DESC, u.id ASC`
      )
      .all() as Array<{
      id: number;
      username: string;
      full_name: string;
      job_title: string;
      is_primary_admin: number;
      role_name: string;
    }>;

    res.json({
      needsInitialSetup: accounts.length === 0,
      accounts: accounts.map((a) => ({
        id: a.id,
        username: a.username,
        fullName: a.full_name,
        jobTitle: a.job_title,
        isPrimaryAdmin: a.is_primary_admin === 1,
        roleName: a.role_name,
      })),
      storeName: getSetting(db, 'store_name', 'MAMO HARDWARE'),
      storeNameAr: getSetting(db, 'store_name_ar', 'متجر خردوات المامو'),
      managerName: getSetting(db, 'manager_name', 'أحمد نوار المامو'),
      storeLogoPath: getSetting(db, 'store_logo_path', ''),
      themeMode: getSetting(db, 'theme_mode', 'dark'),
    });
  });

  router.post('/auth/setup-admin', (req, res) => {
    const db = getDb();
    const existing = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    if (existing.cnt > 0) {
      res.status(400).json({ error: 'تم إعداد حساب المدير مسبقاً.' });
      return;
    }

    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const fullName = String(req.body.fullName || 'أحمد نوار المامو').trim();

    if (username.length < 3 || password.length < 4) {
      res.status(400).json({ error: 'اسم المستخدم (3 أحرف على الأقل) وكلمة المرور (4 أحرف على الأقل) مطلوبان.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const nowIso = new Date().toISOString();

    const info = db
      .prepare(
        `INSERT INTO users (username, full_name, job_title, role_id, password_hash, password_salt, permissions_json, is_active, is_primary_admin, created_at, last_login_at)
         VALUES (?, ?, 'مدير النظام', 1, ?, ?, ?, 1, 1, ?, ?)`
      )
      .run(username, fullName, hash, salt, JSON.stringify(ADMIN_PERMISSIONS), nowIso, nowIso);

    setSetting(db, 'manager_name', fullName);
    syncSystemNotifications(db);

    const userId = Number(info.lastInsertRowid);
    writeAuditLog(db, userId, fullName, 'setup_primary_admin', 'user', userId, 'تأسيس حساب المدير الرئيسي لأول مرة');

    const session = createSession({
      id: userId,
      username,
      full_name: fullName,
      job_title: 'مدير النظام',
      role_name: 'admin',
      permissions_json: JSON.stringify(ADMIN_PERMISSIONS),
    });

    res.json({ token: session.token, user: session });
  });

  router.post('/auth/login', (req, res) => {
    const db = getDb();
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    const user = db
      .prepare(
        `SELECT u.*, r.name as role_name
         FROM users u JOIN roles r ON u.role_id = r.id
         WHERE u.username = ? AND u.is_active = 1`
      )
      .get(username) as
      | {
          id: number;
          username: string;
          full_name: string;
          job_title: string;
          password_hash: string;
          password_salt: string;
          permissions_json: string;
          role_name: 'admin' | 'employee';
        }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash, user.password_salt)) {
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
      return;
    }

    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);
    syncSystemNotifications(db);

    const session = createSession(user);
    writeAuditLog(db, user.id, user.full_name, 'login', 'user', user.id, `تسجيل دخول (${user.job_title})`);
    res.json({ token: session.token, user: session });
  });

  router.post('/auth/logout', (req, res) => {
    const token = getBearerToken(req);
    const session = getSession(token);
    if (session) {
      const db = getDb();
      writeAuditLog(db, session.userId, session.fullName, 'logout', 'user', session.userId, 'تسجيل خروج / قفل الجلسة');
    }
    revokeSession(token);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    const db = getDb();
    syncSystemNotifications(db);
    const isAdmin = req.session!.roleName === 'admin';
    const today = getTodayDateStr();
    const rateInfo = isAdmin ? getEffectiveExchangeRate(db, today) : { rate: 0, isTodayUpdated: true };
    const unreadNotifs = (
      isAdmin
        ? db.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE is_read = 0').get()
        : db.prepare("SELECT COUNT(*) as cnt FROM notifications WHERE is_read = 0 AND type != 'exchange_rate'").get()
    ) as { cnt: number };

    res.json({
      user: req.session,
      todayRate: isAdmin ? rateInfo.rate : null,
      isTodayRateUpdated: isAdmin ? rateInfo.isTodayUpdated : true,
      unreadNotifications: unreadNotifs.cnt,
      standbySplashMinutes: Math.max(1, Number(getSetting(db, 'standby_splash_minutes', '5')) || 5),
      standbyRequirePassword: getSetting(db, 'standby_require_password', '1') === '1',
      autoLockMinutes: Math.max(1, Number(getSetting(db, 'auto_lock_minutes', '15')) || 15),
    });
  });

  router.post('/auth/unlock', requireAuth, (req, res) => {
    const db = getDb();
    const password = String(req.body.password || '');
    const userRow = db
      .prepare('SELECT password_hash, password_salt FROM users WHERE id = ? AND is_active = 1')
      .get(req.session!.userId) as { password_hash: string; password_salt: string } | undefined;

    if (!userRow || !verifyPassword(password, userRow.password_hash, userRow.password_salt)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة لإلغاء شاشة الوقوف.' });
      return;
    }

    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'standby_unlock', 'user', req.session!.userId, 'إلغاء قفل شاشة الوقوف والعودة للنظام');
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // 2. USERS & PERMISSIONS (MANAGER ONLY)
  // ---------------------------------------------------------------------------
  router.get('/users', requireAuth, requirePerm('users'), (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.job_title, u.permissions_json, u.is_active, u.is_primary_admin, u.created_at, u.last_login_at, r.name as role_name, r.label_ar as role_label
         FROM users u JOIN roles r ON u.role_id = r.id
         ORDER BY u.is_primary_admin DESC, u.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        ...r,
        permissions: JSON.parse(String(r.permissions_json || '{}')),
      }))
    );
  });

  router.post('/users', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const username = String(req.body.username || '').trim();
    const fullName = String(req.body.fullName || '').trim();
    const jobTitle = String(req.body.jobTitle || 'موظف مبيعات').trim();
    const password = String(req.body.password || '');
    const roleName = req.body.roleName === 'admin' ? 'admin' : 'employee';
    const permissions = roleName === 'admin' ? ADMIN_PERMISSIONS : { ...DEFAULT_PERMISSIONS, ...(req.body.permissions || {}) };

    if (username.length < 3 || fullName.length < 2 || password.length < 4) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم والاسم الكامل وكلمة مرور (4 أحرف على الأقل).' });
      return;
    }

    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) {
      res.status(400).json({ error: 'اسم المستخدم مسجل مسبقاً.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const roleId = roleName === 'admin' ? 1 : 2;
    const nowIso = new Date().toISOString();

    const info = db
      .prepare(
        `INSERT INTO users (username, full_name, job_title, role_id, password_hash, password_salt, permissions_json, is_active, is_primary_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
      )
      .run(username, fullName, jobTitle, roleId, hash, salt, JSON.stringify(permissions), nowIso);

    writeAuditLog(
      db,
      req.session!.userId,
      req.session!.fullName,
      'create_user',
      'user',
      Number(info.lastInsertRowid),
      `إضافة مستخدم جديد: ${fullName} (${jobTitle})`
    );
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/users/:id', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const userId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | { id: number; is_primary_admin: number; username: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }

    const fullName = String(req.body.fullName || '').trim();
    const jobTitle = String(req.body.jobTitle || '').trim();
    const isActive = existing.is_primary_admin === 1 ? 1 : req.body.isActive ? 1 : 0;
    const roleId = existing.is_primary_admin === 1 ? 1 : req.body.roleName === 'admin' ? 1 : 2;
    const permissions =
      existing.is_primary_admin === 1 || roleId === 1
        ? ADMIN_PERMISSIONS
        : { ...DEFAULT_PERMISSIONS, ...(req.body.permissions || {}) };

    db.prepare(
      `UPDATE users SET full_name = ?, job_title = ?, role_id = ?, permissions_json = ?, is_active = ? WHERE id = ?`
    ).run(fullName, jobTitle, roleId, JSON.stringify(permissions), isActive, userId);

    if (req.body.password && String(req.body.password).length >= 4) {
      const { hash, salt } = hashPassword(String(req.body.password));
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, userId);
    }

    if (isActive === 0) {
      revokeUserSessions(userId);
    }

    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'update_user', 'user', userId, `تحديث بيانات وصلاحيات ${fullName}`);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // 3. SETTINGS, CUSTOM LOGO & NOTIFICATIONS
  // ---------------------------------------------------------------------------
  router.get('/settings', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) {
      if (r.key === 'auto_backup_password') {
        map.has_auto_backup_password = r.value ? '1' : '0';
      } else {
        map[r.key] = r.value;
      }
    }
    res.json(map);
  });

  router.put('/settings', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const updates = req.body as Record<string, string | number | boolean>;
    const tx = db.transaction(() => {
      for (const [k, v] of Object.entries(updates)) {
        if (
          typeof k === 'string' &&
          k.length > 0 &&
          k !== 'store_logo_path' &&
          k !== 'auto_backup_password' &&
          k !== 'has_auto_backup_password'
        ) {
          setSetting(db, k, String(v));
        }
      }
      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'update_settings', 'settings', null, 'تحديث إعدادات النظام');
      syncSystemNotifications(db);
    });
    tx();
    res.json({ ok: true });
  });

  router.post('/settings/logo', requireAuth, requireAdmin, memUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'لم يتم إرفاق ملف الشعار.' });
      return;
    }
    const db = getDb();
    const urlPath = saveSafeUpload(LOGO_UPLOAD_DIR, 'logo', req.file.originalname, req.file.buffer);
    setSetting(db, 'store_logo_path', urlPath);
    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'update_logo', 'settings', null, 'تحديث شعار المتجر المخصص');
    res.json({ store_logo_path: urlPath });
  });

  router.delete('/settings/logo', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    setSetting(db, 'store_logo_path', '');
    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'remove_logo', 'settings', null, 'إزالة الشعار المخصص واستعادة شعار MAMO');
    res.json({ ok: true });
  });

  router.get('/notifications', requireAuth, (req, res) => {
    const db = getDb();
    syncSystemNotifications(db);
    const isAdmin = req.session!.roleName === 'admin';
    const items = isAdmin
      ? db.prepare('SELECT * FROM notifications ORDER BY is_read ASC, severity ASC, updated_at DESC LIMIT 100').all()
      : db
          .prepare("SELECT * FROM notifications WHERE type != 'exchange_rate' ORDER BY is_read ASC, severity ASC, updated_at DESC LIMIT 100")
          .all();
    res.json(items);
  });

  router.post('/notifications/:id/read', requireAuth, (req, res) => {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (_req, res) => {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1').run();
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // 4. EXCHANGE RATES & CATEGORIES + EXCEL/CSV TEMPLATES
  // ---------------------------------------------------------------------------
  router.get('/exchange-rates', requireAuth, requireAdmin, (_req, res) => {
    const db = getDb();
    const today = getTodayDateStr();
    const effective = getEffectiveExchangeRate(db, today);
    const rawHistory = db
      .prepare('SELECT * FROM exchange_rates ORDER BY rate_date DESC LIMIT 120')
      .all() as Array<{ id: number; rate_date: string; usd_to_syp: number; notes: string; updated_by: string; created_at: string }>;

    const history = rawHistory.map((row, idx) => {
      const prev = rawHistory[idx + 1];
      let diffFromPrev = 0;
      let daysSincePrev = 0;
      if (prev) {
        diffFromPrev = row.usd_to_syp - prev.usd_to_syp;
        const d1 = new Date(`${row.rate_date}T00:00:00`).getTime();
        const d2 = new Date(`${prev.rate_date}T00:00:00`).getTime();
        daysSincePrev = Math.max(1, Math.round((d1 - d2) / (1000 * 60 * 60 * 24)));
      }
      return {
        ...row,
        prev_rate: prev ? prev.usd_to_syp : null,
        prev_date: prev ? prev.rate_date : null,
        diff_from_prev: diffFromPrev,
        days_since_prev: daysSincePrev,
      };
    });

    const logs = db
      .prepare('SELECT * FROM exchange_rate_logs ORDER BY id DESC LIMIT 150')
      .all();

    res.json({
      today,
      effectiveRate: effective.rate,
      isTodayUpdated: effective.isTodayUpdated,
      history,
      logs,
    });
  });

  router.post('/exchange-rates', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const rateDate = String(req.body.rateDate || getTodayDateStr()).slice(0, 10);
    const usdToSyp = Math.round(Number(req.body.usdToSyp));
    const notes = String(req.body.notes || '');

    if (!Number.isFinite(usdToSyp) || usdToSyp <= 0) {
      res.status(400).json({ error: 'يرجى إدخال سعر صرف صحيح أكبر من صفر.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = db
      .prepare('SELECT usd_to_syp FROM exchange_rates WHERE rate_date = ?')
      .get(rateDate) as { usd_to_syp: number } | undefined;
    const prevPrior = db
      .prepare('SELECT usd_to_syp FROM exchange_rates WHERE rate_date < ? ORDER BY rate_date DESC LIMIT 1')
      .get(rateDate) as { usd_to_syp: number } | undefined;
    const oldRate = existing ? existing.usd_to_syp : (prevPrior?.usd_to_syp ?? null);

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO exchange_rates (rate_date, usd_to_syp, notes, updated_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(rate_date) DO UPDATE SET usd_to_syp = excluded.usd_to_syp, notes = excluded.notes, updated_by = excluded.updated_by`
      ).run(rateDate, usdToSyp, notes, req.session!.fullName, nowIso);

      db.prepare(
        `INSERT INTO exchange_rate_logs (rate_date, old_rate, new_rate, notes, updated_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        rateDate,
        oldRate,
        usdToSyp,
        notes || (existing ? 'تعديل سعر الصرف في نفس اليوم' : 'اعتماد سعر صرف جديد'),
        req.session!.fullName,
        nowIso
      );

      writeAuditLog(
        db,
        req.session!.userId,
        req.session!.fullName,
        existing ? 'update_exchange_rate' : 'set_exchange_rate',
        'exchange_rate',
        null,
        `تثبيت سعر صرف الدولار بتاريخ ${rateDate}: ${usdToSyp} ل.س${oldRate ? ` (السابق: ${oldRate})` : ''}`
      );
      syncSystemNotifications(db);
    });

    tx();
    res.json({ ok: true, rateDate, usdToSyp, oldRate });
  });

  router.get('/categories', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT c.*, COUNT(CASE WHEN p.is_deleted = 0 THEN 1 END) as product_count
         FROM categories c
         LEFT JOIN products p ON p.category_id = c.id
         WHERE c.is_deleted = 0
         GROUP BY c.id
         ORDER BY c.name ASC`
      )
      .all();
    res.json(rows);
  });

  router.post('/categories', requireAuth, requirePerm('categories'), (req, res) => {
    const db = getDb();
    const name = String(req.body.name || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const defaultPriceMinor = Math.round(Number(req.body.defaultPrice || 0) * 100);
    const currency = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const description = String(req.body.description || '');

    if (!name) {
      res.status(400).json({ error: 'اسم التصنيف مطلوب.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO categories (name, barcode, default_price_minor, currency, description, is_deleted, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(name) DO UPDATE SET barcode = excluded.barcode, default_price_minor = excluded.default_price_minor, currency = excluded.currency, description = excluded.description, is_deleted = 0`
      )
      .run(name, barcode, defaultPriceMinor, currency, description, new Date().toISOString());

    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/categories/:id', requireAuth, requirePerm('categories'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const name = String(req.body.name || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const defaultPriceMinor = Math.round(Number(req.body.defaultPrice || 0) * 100);
    const currency = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const description = String(req.body.description || '');

    if (!name) {
      res.status(400).json({ error: 'اسم التصنيف مطلوب.' });
      return;
    }
    db.prepare(`UPDATE categories SET name = ?, barcode = ?, default_price_minor = ?, currency = ?, description = ? WHERE id = ?`).run(
      name,
      barcode,
      defaultPriceMinor,
      currency,
      description,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/categories/:id', requireAuth, requirePerm('categories'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('UPDATE categories SET is_deleted = 1 WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Download Excel / CSV Import Template for Categories & Products
  router.get('/templates/categories-products', requireAuth, (req, res) => {
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const headers = [
      'اسم التصنيف',
      'باركود التصنيف',
      'سعر التصنيف الافتراضي',
      'العملة',
      'اسم الصنف',
      'كود الصنف',
      'الباركود',
      'الوحدة',
      'سعر الشراء',
      'سعر البيع',
      'الكمية',
      'حد الإنذار',
      'الشركة المصنعة',
      'الوصف',
    ];
    const sampleRows = [
      ['أدوات يدوية', 'CAT-HW-01', 25, 'USD', 'مطرقة حدادة 500 جم', 'HW-001', '621000000001', 'قطعة', 6.5, 9.0, 20, 3, 'Stanley', 'مطرقة فولاذية بمقبض مريح'],
      ['كهرباء', 'CAT-EL-02', 150000, 'SYP', 'شريط عازل كهربائي', 'EL-002', '621000000002', 'لفة', 12000, 18000, 50, 5, '3M', 'عازل حرارة وجودة عالية'],
    ];

    const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'قالب_الاستيراد');

    if (format === 'csv') {
      const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="mamo-import-template.csv"');
      res.send(csv);
    } else {
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="mamo-import-template.xlsx"');
      res.send(buf);
    }
  });

  // Batch Import Categories & Products from Excel/CSV
  router.post('/import/categories-products', requireAuth, requirePerm('products'), memUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'يرجى اختيار ملف Excel أو CSV للاستيراد.' });
      return;
    }

    const db = getDb();
    let rows: Array<Record<string, unknown>> = [];
    try {
      const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
    } catch {
      res.status(400).json({ error: 'تعذر قراءة الملف؛ يرجى استخدام قالب Excel أو CSV الصحيح.' });
      return;
    }

    if (rows.length === 0) {
      res.status(400).json({ error: 'الملف فارغ ولا يحتوي على بيانات.' });
      return;
    }

    const today = getTodayDateStr();
    const { rate: usdToSyp } = getEffectiveExchangeRate(db, today);
    const nowIso = new Date().toISOString();

    let importedCategories = 0;
    let importedProducts = 0;

    const batchTx = db.transaction(() => {
      const findCat = db.prepare('SELECT id FROM categories WHERE name = ?');
      const insCat = db.prepare(
        `INSERT INTO categories (name, barcode, default_price_minor, currency, description, is_deleted, created_at)
         VALUES (?, ?, ?, ?, '', 0, ?)`
      );
      const updCat = db.prepare(
        `UPDATE categories SET barcode = CASE WHEN ? != '' THEN ? ELSE barcode END, default_price_minor = ?, currency = ?, is_deleted = 0 WHERE id = ?`
      );
      const upsertProd = db.prepare(
        `INSERT INTO products (
          name, code, barcode, category_id, unit, stock_qty, min_stock_alert,
          currency, buy_price_minor, sell_price_minor, cost_avg_minor, cost_avg_syp_minor,
          description, manufacturer, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(code) DO UPDATE SET
          name = excluded.name,
          barcode = excluded.barcode,
          category_id = excluded.category_id,
          unit = excluded.unit,
          stock_qty = excluded.stock_qty,
          min_stock_alert = excluded.min_stock_alert,
          currency = excluded.currency,
          buy_price_minor = excluded.buy_price_minor,
          sell_price_minor = excluded.sell_price_minor,
          cost_avg_minor = excluded.cost_avg_minor,
          cost_avg_syp_minor = excluded.cost_avg_syp_minor,
          description = excluded.description,
          manufacturer = excluded.manufacturer,
          is_deleted = 0,
          updated_at = excluded.updated_at`
      );

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const catName = String(r['اسم التصنيف'] || r['category'] || '').trim();
        const catBarcode = String(r['باركود التصنيف'] || r['category_barcode'] || '').trim();
        const catPrice = Number(r['سعر التصنيف الافتراضي'] || r['default_price'] || 0) || 0;
        const rawCurrency = String(r['العملة'] || r['currency'] || 'SYP').trim().toUpperCase();
        const currency: 'SYP' | 'USD' = rawCurrency === 'USD' || rawCurrency.includes('$') ? 'USD' : 'SYP';

        let categoryId: number | null = null;
        if (catName) {
          const existingCat = findCat.get(catName) as { id: number } | undefined;
          if (existingCat) {
            updCat.run(catBarcode, catBarcode, Math.round(catPrice * 100), currency, existingCat.id);
            categoryId = existingCat.id;
          } else {
            const cRes = insCat.run(catName, catBarcode, Math.round(catPrice * 100), currency, nowIso);
            categoryId = Number(cRes.lastInsertRowid);
            importedCategories++;
          }
        }

        const prodName = String(r['اسم الصنف'] || r['product_name'] || '').trim();
        if (!prodName) continue;

        const prodCode = String(r['كود الصنف'] || r['code'] || `MAMO-${Date.now()}-${i}`).trim();
        const barcode = String(r['الباركود'] || r['barcode'] || '').trim();
        const unit = String(r['الوحدة'] || r['unit'] || 'قطعة').trim();
        const buyPrice = Math.max(0, Number(r['سعر الشراء'] || r['buy_price'] || 0) || 0);
        const sellPrice = Math.max(0, Number(r['سعر البيع'] || r['sell_price'] || catPrice || 0) || 0);
        const qty = Math.max(0, Number(r['الكمية'] || r['qty'] || 0) || 0);
        const minAlert = Math.max(0, Number(r['حد الإنذار'] || r['min_alert'] || 2) || 2);
        const manufacturer = String(r['الشركة المصنعة'] || r['manufacturer'] || '').trim();
        const description = String(r['الوصف'] || r['description'] || '').trim();

        const buyMinor = Math.round(buyPrice * 100);
        const sellMinor = Math.round(sellPrice * 100);
        const costSypMinor = toSypMinor(buyMinor, currency, usdToSyp);

        upsertProd.run(
          prodName,
          prodCode,
          barcode,
          categoryId,
          unit,
          qty,
          minAlert,
          currency,
          buyMinor,
          sellMinor,
          buyMinor,
          costSypMinor,
          description,
          manufacturer,
          nowIso,
          nowIso
        );
        importedProducts++;
      }

      writeAuditLog(
        db,
        req.session!.userId,
        req.session!.fullName,
        'batch_import',
        'products',
        null,
        `استيراد دفعي من ملف (${importedCategories} تصنيف جديد، ${importedProducts} صنف)`
      );
      syncSystemNotifications(db);
    });

    batchTx();
    res.json({ importedCategories, importedProducts });
  });

  router.get('/barcode/lookup', requireAuth, (req, res) => {
    const db = getDb();
    const code = String(req.query.code || '').trim();
    if (!code) {
      res.json({ matchType: 'none' });
      return;
    }

    const { rate: todayUsdRate } = getEffectiveExchangeRate(db, getTodayDateStr());
    const enrichProduct = (p: Record<string, unknown>) => ({
      ...p,
      sell_price_syp_minor: toSypMinor(
        Number(p.sell_price_minor || 0),
        p.currency === 'USD' ? 'USD' : 'SYP',
        todayUsdRate
      ),
      buy_price_syp_minor: toSypMinor(
        Number(p.buy_price_minor || 0),
        p.currency === 'USD' ? 'USD' : 'SYP',
        todayUsdRate
      ),
    });

    const product = db
      .prepare(
        `SELECT p.*, COALESCE(c.name, 'عام') as category_name
         FROM products p
         LEFT JOIN categories c ON p.category_id = c.id
         WHERE p.is_deleted = 0 AND (p.barcode = ? OR p.code = ?)
         LIMIT 1`
      )
      .get(code, code) as Record<string, unknown> | undefined;
    if (product) {
      res.json({ matchType: 'product', product: enrichProduct(product) });
      return;
    }

    const category = db
      .prepare(`SELECT * FROM categories WHERE is_deleted = 0 AND barcode = ? LIMIT 1`)
      .get(code) as { id: number; name: string } | undefined;
    if (category) {
      const productsInCategory = db
        .prepare(
          `SELECT p.*, COALESCE(c.name, 'عام') as category_name
           FROM products p
           LEFT JOIN categories c ON p.category_id = c.id
           WHERE p.is_deleted = 0 AND p.category_id = ?
           ORDER BY p.name ASC
           LIMIT 50`
        )
        .all(category.id) as Array<Record<string, unknown>>;
      res.json({
        matchType: 'category',
        category,
        productsInCategory: productsInCategory.map(enrichProduct),
      });
      return;
    }

    res.json({ matchType: 'none' });
  });

  // ---------------------------------------------------------------------------
  // 5. PRODUCTS & INVENTORY (PROGRESSIVE PAGINATION + IMAGES + STOCKTAKE)
  // ---------------------------------------------------------------------------
  router.get('/products', requireAuth, (req, res) => {
    const db = getDb();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const lowStockOnly = req.query.lowStockOnly === '1';

    const whereClauses = ['p.is_deleted = 0'];
    const params: unknown[] = [];

    if (search) {
      whereClauses.push('(p.name LIKE ? OR p.code LIKE ? OR p.barcode LIKE ? OR p.manufacturer LIKE ? OR c.barcode LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (categoryId) {
      whereClauses.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (lowStockOnly) {
      whereClauses.push('p.stock_qty <= p.min_stock_alert');
    }

    const whereSql = whereClauses.join(' AND ');
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as total FROM products p LEFT JOIN categories c ON p.category_id = c.id WHERE ${whereSql}`
      )
      .get(...params) as { total: number };

    const rawItems = db
      .prepare(
        `SELECT p.*, COALESCE(c.name, 'عام') as category_name
         FROM products p
         LEFT JOIN categories c ON p.category_id = c.id
         WHERE ${whereSql}
         ORDER BY p.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    const { rate: todayUsdRate } = getEffectiveExchangeRate(db, getTodayDateStr());
    const items = rawItems.map((p) => ({
      ...p,
      sell_price_syp_minor: toSypMinor(
        Number(p.sell_price_minor || 0),
        p.currency === 'USD' ? 'USD' : 'SYP',
        todayUsdRate
      ),
      buy_price_syp_minor: toSypMinor(
        Number(p.buy_price_minor || 0),
        p.currency === 'USD' ? 'USD' : 'SYP',
        todayUsdRate
      ),
    }));

    res.json({
      items,
      total: countRow.total,
      page,
      limit,
      hasMore: offset + rawItems.length < countRow.total,
    });
  });

  router.post('/products', requireAuth, requirePerm('products'), (req, res) => {
    const db = getDb();
    const name = String(req.body.name || '').trim();
    const code = String(req.body.code || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    const unit = String(req.body.unit || 'قطعة').trim();
    const stockQty = Math.max(0, Number(req.body.stockQty || 0));
    const minStockAlert = Math.max(0, Number(req.body.minStockAlert ?? 2));
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const buyPriceMinor = Math.max(0, Math.round(Number(req.body.buyPrice || 0) * 100));
    const sellPriceMinor = Math.max(0, Math.round(Number(req.body.sellPrice || 0) * 100));
    const manufacturer = String(req.body.manufacturer || '').trim();
    const description = String(req.body.description || '').trim();

    if (!name || !code) {
      res.status(400).json({ error: 'اسم الصنف وكود الصنف مطلوبان.' });
      return;
    }

    const dup = db.prepare('SELECT id FROM products WHERE code = ?').get(code);
    if (dup) {
      res.status(400).json({ error: 'كود الصنف مستخدم لصنف آخر.' });
      return;
    }

    const { rate: usdToSyp } = getEffectiveExchangeRate(db, getTodayDateStr());
    const costAvgSypMinor = toSypMinor(buyPriceMinor, currency, usdToSyp);
    const nowIso = new Date().toISOString();

    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO products (
            name, code, barcode, category_id, unit, stock_qty, min_stock_alert,
            currency, buy_price_minor, sell_price_minor, cost_avg_minor, cost_avg_syp_minor,
            description, manufacturer, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          name,
          code,
          barcode,
          categoryId,
          unit,
          stockQty,
          minStockAlert,
          currency,
          buyPriceMinor,
          sellPriceMinor,
          buyPriceMinor,
          costAvgSypMinor,
          description,
          manufacturer,
          nowIso,
          nowIso
        );
      const productId = Number(info.lastInsertRowid);

      if (stockQty > 0) {
        db.prepare(
          `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, 'initial', ?, ?, ?, 'product', ?, 'رصيد افتتاحي', ?, ?)`
        ).run(productId, stockQty, stockQty, costAvgSypMinor, productId, req.session!.userId, nowIso);
      }

      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'create_product', 'product', productId, `إضافة صنف: ${name}`);
      syncSystemNotifications(db);
      return productId;
    });

    const id = tx();
    res.json({ id });
  });

  router.put('/products/:id', requireAuth, requirePerm('products'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0').get(id) as
      | { id: number; stock_qty: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'الصنف غير موجود.' });
      return;
    }

    const name = String(req.body.name || '').trim();
    const code = String(req.body.code || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    const unit = String(req.body.unit || 'قطعة').trim();
    const minStockAlert = Math.max(0, Number(req.body.minStockAlert ?? 2));
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const buyPriceMinor = Math.max(0, Math.round(Number(req.body.buyPrice || 0) * 100));
    const sellPriceMinor = Math.max(0, Math.round(Number(req.body.sellPrice || 0) * 100));
    const manufacturer = String(req.body.manufacturer || '').trim();
    const description = String(req.body.description || '').trim();

    const { rate: usdToSyp } = getEffectiveExchangeRate(db, getTodayDateStr());
    const costAvgSypMinor = toSypMinor(buyPriceMinor, currency, usdToSyp);
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE products SET
        name = ?, code = ?, barcode = ?, category_id = ?, unit = ?,
        min_stock_alert = ?, currency = ?, buy_price_minor = ?, sell_price_minor = ?,
        cost_avg_minor = CASE WHEN cost_avg_minor = 0 THEN ? ELSE cost_avg_minor END,
        cost_avg_syp_minor = CASE WHEN cost_avg_syp_minor = 0 THEN ? ELSE cost_avg_syp_minor END,
        description = ?, manufacturer = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      code,
      barcode,
      categoryId,
      unit,
      minStockAlert,
      currency,
      buyPriceMinor,
      sellPriceMinor,
      buyPriceMinor,
      costAvgSypMinor,
      description,
      manufacturer,
      nowIso,
      id
    );

    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'update_product', 'product', id, `تعديل الصنف: ${name}`);
    syncSystemNotifications(db);
    res.json({ ok: true });
  });

  router.delete('/products/:id', requireAuth, requirePerm('products'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    // Soft delete preserves all historical invoice references cleanly
    db.prepare('UPDATE products SET is_deleted = 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'soft_delete_product', 'product', id, 'أرشفة/حذف منطقي لصنف');
    syncSystemNotifications(db);
    res.json({ ok: true });
  });

  router.post('/products/:id/image', requireAuth, requirePerm('products'), memUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'لم يتم إرفاق صورة.' });
      return;
    }
    const db = getDb();
    const id = Number(req.params.id);
    const urlPath = saveSafeUpload(PRODUCTS_UPLOAD_DIR, 'products', req.file.originalname, req.file.buffer);
    db.prepare('UPDATE products SET image_path = ?, thumb_path = ?, updated_at = ? WHERE id = ?').run(
      urlPath,
      urlPath,
      new Date().toISOString(),
      id
    );
    res.json({ image_path: urlPath });
  });

  router.delete('/products/:id/image', requireAuth, requirePerm('products'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare("UPDATE products SET image_path = '', thumb_path = '', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      id
    );
    res.json({ ok: true });
  });

  router.get('/products/:id/movements', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const rows = db
      .prepare('SELECT * FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 100')
      .all(id);
    res.json(rows);
  });

  router.post('/stocktakes', requireAuth, requirePerm('products'), (req, res) => {
    const db = getDb();
    const productId = Number(req.body.productId);
    const countedQty = Math.max(0, Number(req.body.countedQty));
    const notes = String(req.body.notes || 'جرد مخزني');

    const tx = db.transaction(() => {
      const prod = db.prepare('SELECT id, name, stock_qty, cost_avg_syp_minor FROM products WHERE id = ? AND is_deleted = 0').get(productId) as
        | { id: number; name: string; stock_qty: number; cost_avg_syp_minor: number }
        | undefined;
      if (!prod) throw new Error('الصنف غير موجود.');

      const diffQty = countedQty - prod.stock_qty;
      const nowIso = new Date().toISOString();
      const today = getTodayDateStr();

      db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?').run(countedQty, nowIso, productId);
      db.prepare(
        `INSERT INTO stocktakes (stocktake_date, product_id, system_qty, counted_qty, diff_qty, notes, user_id, user_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(today, productId, prod.stock_qty, countedQty, diffQty, notes, req.session!.userId, req.session!.fullName, nowIso);

      if (diffQty !== 0) {
        db.prepare(
          `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, 'stocktake', ?, ?, ?, 'stocktake', ?, ?, ?, ?)`
        ).run(productId, diffQty, countedQty, prod.cost_avg_syp_minor, productId, notes, req.session!.userId, nowIso);
      }

      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'stocktake', 'product', productId, `جرد ${prod.name}: من ${prod.stock_qty} إلى ${countedQty}`);
      syncSystemNotifications(db);
    });

    tx();
    res.json({ ok: true });
  });

  router.get('/export/products', requireAuth, (req, res) => {
    const db = getDb();
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const items = db
      .prepare(
        `SELECT p.code as "كود الصنف", p.name as "اسم الصنف", COALESCE(c.name, 'عام') as "التصنيف",
                p.unit as "الوحدة", p.stock_qty as "الكمية الحالية", p.min_stock_alert as "حد الإنذار",
                p.currency as "العملة", (p.buy_price_minor / 100.0) as "سعر الشراء",
                (p.sell_price_minor / 100.0) as "سعر البيع", p.manufacturer as "الشركة المصنعة"
         FROM products p LEFT JOIN categories c ON p.category_id = c.id
         WHERE p.is_deleted = 0
         ORDER BY p.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const ws = XLSX.utils.json_to_sheet(items);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'المنتجات');

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="mamo-products.csv"');
      res.send('\uFEFF' + XLSX.utils.sheet_to_csv(ws));
    } else {
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="mamo-products.xlsx"');
      res.send(buf);
    }
  });

  // ---------------------------------------------------------------------------
  // 6. CUSTOMERS & SUPPLIERS & DEBTS
  // ---------------------------------------------------------------------------
  router.get('/customers', requireAuth, (req, res) => {
    const db = getDb();
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;

    const where = ['c.is_archived = 0'];
    const params: unknown[] = [];
    if (search) {
      where.push('(c.name LIKE ? OR c.phone LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }

    const total = (db.prepare(`SELECT COUNT(*) as cnt FROM customers c WHERE ${where.join(' AND ')}`).get(...params) as { cnt: number }).cnt;
    const rows = db
      .prepare(
        `SELECT c.*,
                COALESCE((SELECT SUM(total_syp_minor) FROM sales_invoices s WHERE s.customer_id = c.id AND s.is_voided = 0), 0) as total_purchases_syp_minor,
                COALESCE((SELECT SUM(paid_syp_minor) FROM sales_invoices s WHERE s.customer_id = c.id AND s.is_voided = 0), 0) as total_paid_syp_minor,
                COALESCE((SELECT SUM(remaining_syp_minor) FROM debts d WHERE d.party_type = 'customer' AND d.party_id = c.id AND d.status IN ('open','partial')), 0) as remaining_debt_syp_minor
         FROM customers c
         WHERE ${where.join(' AND ')}
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({ items: rows, total, page, limit, hasMore: offset + rows.length < total });
  });

  router.post('/customers', requireAuth, (req, res) => {
    const db = getDb();
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const address = String(req.body.address || '').trim();
    const notes = String(req.body.notes || '').trim();
    if (!name) {
      res.status(400).json({ error: 'اسم العميل مطلوب.' });
      return;
    }
    const info = db
      .prepare('INSERT INTO customers (name, phone, address, notes, is_archived, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(name, phone, address, notes, new Date().toISOString());
    res.json({ id: Number(info.lastInsertRowid), name, phone, address });
  });

  router.put('/customers/:id', requireAuth, requirePerm('customers'), (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('UPDATE customers SET name = ?, phone = ?, address = ?, notes = ? WHERE id = ?').run(
      String(req.body.name || '').trim(),
      String(req.body.phone || '').trim(),
      String(req.body.address || '').trim(),
      String(req.body.notes || '').trim(),
      id
    );
    res.json({ ok: true });
  });

  router.delete('/customers/:id', requireAuth, requirePerm('customers'), (req, res) => {
    const db = getDb();
    db.prepare('UPDATE customers SET is_archived = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/customers/:id/statement', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    const invoices = db
      .prepare('SELECT * FROM sales_invoices WHERE customer_id = ? AND is_voided = 0 ORDER BY invoice_date DESC, id DESC')
      .all(id);
    const payments = db
      .prepare("SELECT * FROM payments WHERE party_type = 'customer' AND party_id = ? AND is_voided = 0 ORDER BY payment_date DESC, id DESC")
      .all(id);
    res.json({ customer, invoices, payments });
  });

  router.get('/suppliers', requireAuth, (req, res) => {
    const db = getDb();
    const search = String(req.query.search || '').trim();
    const today = getTodayDateStr();

    const where = ['s.is_archived = 0'];
    const params: unknown[] = [];
    if (search) {
      where.push('(s.name LIKE ? OR s.phone LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }

    const items = db
      .prepare(
        `SELECT s.*,
                COALESCE((SELECT SUM(total_syp_minor) FROM purchase_invoices p WHERE p.supplier_id = s.id AND p.is_voided = 0), 0) as total_purchases_syp_minor,
                COALESCE((SELECT SUM(paid_syp_minor) FROM purchase_invoices p WHERE p.supplier_id = s.id AND p.is_voided = 0), 0) as total_paid_syp_minor,
                COALESCE((SELECT SUM(remaining_syp_minor) FROM debts d WHERE d.party_type = 'supplier' AND d.party_id = s.id AND d.status IN ('open','partial')), 0) as remaining_syp_minor,
                COALESCE((SELECT MAX(CAST(julianday(?) - julianday(d.due_date) AS INTEGER)) FROM debts d WHERE d.party_type = 'supplier' AND d.party_id = s.id AND d.status IN ('open','partial') AND d.due_date < ?), 0) as delay_days
         FROM suppliers s
         WHERE ${where.join(' AND ')}
         ORDER BY remaining_syp_minor DESC, s.id DESC`
      )
      .all(today, today, ...params) as Array<{
      id: number;
      total_purchases_syp_minor: number;
      total_paid_syp_minor: number;
      remaining_syp_minor: number;
      delay_days: number;
    }>;

    let totalPurchases = 0;
    let totalPaid = 0;
    let totalRemaining = 0;
    let overdueCount = 0;
    let overdueTotal = 0;

    for (const s of items) {
      totalPurchases += s.total_purchases_syp_minor;
      totalPaid += s.total_paid_syp_minor;
      totalRemaining += s.remaining_syp_minor;
      if (s.delay_days > 0 && s.remaining_syp_minor > 0) {
        overdueCount++;
        overdueTotal += s.remaining_syp_minor;
      }
    }

    res.json({
      items,
      summary: { totalPurchases, totalPaid, totalRemaining, overdueCount, overdueTotal },
    });
  });

  router.post('/suppliers', requireAuth, requirePerm('suppliers'), (req, res) => {
    const db = getDb();
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const address = String(req.body.address || '').trim();
    const notes = String(req.body.notes || '').trim();
    if (!name) {
      res.status(400).json({ error: 'اسم المورد مطلوب.' });
      return;
    }
    const info = db
      .prepare('INSERT INTO suppliers (name, phone, address, notes, is_archived, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(name, phone, address, notes, new Date().toISOString());
    res.json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/suppliers/:id', requireAuth, requirePerm('suppliers'), (req, res) => {
    const db = getDb();
    db.prepare('UPDATE suppliers SET name = ?, phone = ?, address = ?, notes = ? WHERE id = ?').run(
      String(req.body.name || '').trim(),
      String(req.body.phone || '').trim(),
      String(req.body.address || '').trim(),
      String(req.body.notes || '').trim(),
      Number(req.params.id)
    );
    res.json({ ok: true });
  });

  router.delete('/suppliers/:id', requireAuth, requirePerm('suppliers'), (req, res) => {
    const db = getDb();
    db.prepare('UPDATE suppliers SET is_archived = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/suppliers/:id/statement', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const startDate = String(req.query.startDate || '2000-01-01');
    const endDate = String(req.query.endDate || '2099-12-31');

    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    if (!supplier) {
      res.status(404).json({ error: 'المورد غير موجود.' });
      return;
    }

    const purchases = db
      .prepare(
        `SELECT id, invoice_number, invoice_date, total_syp_minor, paid_syp_minor, remaining_syp_minor, is_voided, notes
         FROM purchase_invoices
         WHERE supplier_id = ? AND invoice_date BETWEEN ? AND ?
         ORDER BY invoice_date ASC, id ASC`
      )
      .all(id, startDate, endDate) as Array<{
      id: number;
      invoice_number: string;
      invoice_date: string;
      total_syp_minor: number;
      paid_syp_minor: number;
      remaining_syp_minor: number;
      is_voided: number;
      notes: string;
    }>;

    const payments = db
      .prepare(
        `SELECT id, payment_date, amount_syp_minor, payment_method, notes
         FROM payments
         WHERE party_type = 'supplier' AND party_id = ? AND is_voided = 0 AND payment_date BETWEEN ? AND ?
         ORDER BY payment_date ASC, id ASC`
      )
      .all(id, startDate, endDate) as Array<{
      id: number;
      payment_date: string;
      amount_syp_minor: number;
      payment_method: string;
      notes: string;
    }>;

    type LedgerEntry = {
      date: string;
      type: 'purchase' | 'payment' | 'void';
      typeLabel: string;
      description: string;
      debitSypMinor: number;
      creditSypMinor: number;
      balanceSypMinor: number;
      notes: string;
    };

    const rawEntries: Array<Omit<LedgerEntry, 'balanceSypMinor'>> = [];
    let totalPurchases = 0;
    let totalPaid = 0;
    let totalReturned = 0;

    for (const p of purchases) {
      if (p.is_voided === 1) {
        totalReturned += p.total_syp_minor;
        rawEntries.push({
          date: p.invoice_date,
          type: 'void',
          typeLabel: 'مرتجع / ملغاة',
          description: `فاتورة رقم ${p.invoice_number} (ملغاة)`,
          debitSypMinor: 0,
          creditSypMinor: 0,
          notes: p.notes || '',
        });
      } else {
        totalPurchases += p.total_syp_minor;
        rawEntries.push({
          date: p.invoice_date,
          type: 'purchase',
          typeLabel: 'مشتريات',
          description: `فاتورة مشتريات رقم ${p.invoice_number}`,
          debitSypMinor: p.total_syp_minor,
          creditSypMinor: 0,
          notes: p.notes || '',
        });
        if (p.paid_syp_minor > 0) {
          totalPaid += p.paid_syp_minor;
          rawEntries.push({
            date: p.invoice_date,
            type: 'payment',
            typeLabel: 'مدفوعات',
            description: `دفعة عند الشراء — ${p.invoice_number}`,
            debitSypMinor: 0,
            creditSypMinor: p.paid_syp_minor,
            notes: '',
          });
        }
      }
    }

    for (const pay of payments) {
      totalPaid += pay.amount_syp_minor;
      rawEntries.push({
        date: pay.payment_date,
        type: 'payment',
        typeLabel: 'مدفوعات',
        description: pay.payment_method === 'bank' ? 'تحويل بنكي للمورد' : 'دفعة نقدية للمورد',
        debitSypMinor: 0,
        creditSypMinor: pay.amount_syp_minor,
        notes: pay.notes || '',
      });
    }

    rawEntries.sort((a, b) => a.date.localeCompare(b.date));
    let runningBalance = 0;
    const ledger: LedgerEntry[] = rawEntries.map((e) => {
      runningBalance += e.debitSypMinor - e.creditSypMinor;
      return { ...e, balanceSypMinor: runningBalance };
    });

    res.json({
      supplier,
      summary: {
        totalPurchasesSypMinor: totalPurchases,
        totalPaidSypMinor: totalPaid,
        totalReturnedSypMinor: totalReturned,
        balanceSypMinor: Math.max(0, totalPurchases - totalPaid),
      },
      ledger: ledger.reverse(),
    });
  });

  router.get('/debts', requireAuth, (req, res) => {
    const db = getDb();
    const partyType = req.query.partyType === 'supplier' ? 'supplier' : 'customer';
    const today = getTodayDateStr();
    const alertDays = Math.max(1, Number(getSetting(db, 'debt_alert_days', '10')) || 10);

    const rows = db
      .prepare(
        `SELECT d.*,
                CASE WHEN d.party_type = 'customer' THEN (SELECT name FROM customers c WHERE c.id = d.party_id)
                     ELSE (SELECT name FROM suppliers s WHERE s.id = d.party_id) END as party_name,
                CASE WHEN d.party_type = 'customer' THEN (SELECT phone FROM customers c WHERE c.id = d.party_id)
                     ELSE (SELECT phone FROM suppliers s WHERE s.id = d.party_id) END as party_phone,
                CAST(julianday(?) - julianday(substr(d.created_at, 1, 10)) AS INTEGER) as age_days
         FROM debts d
         WHERE d.party_type = ? AND d.status IN ('open', 'partial')
         ORDER BY d.id DESC`
      )
      .all(today, partyType) as Array<Record<string, unknown>>;

    res.json({
      alertDays,
      items: rows.map((r) => ({
        ...r,
        isOverdue: Number(r.age_days) >= alertDays,
      })),
    });
  });

  router.post('/payments', requireAuth, requirePerm('debts'), (req, res) => {
    const db = getDb();
    const partyType = req.body.partyType === 'supplier' ? 'supplier' : 'customer';
    const partyId = Number(req.body.partyId);
    const debtId = req.body.debtId ? Number(req.body.debtId) : null;
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const amountOrigMinor = Math.round(Number(req.body.amount || 0) * 100);
    const paymentDate = String(req.body.paymentDate || getTodayDateStr());
    const { rate } = getEffectiveExchangeRate(db, paymentDate);
    const amountSypMinor = toSypMinor(amountOrigMinor, currency, rate);

    try {
      const result = recordDebtPaymentTx(db, {
        partyType,
        partyId,
        debtId,
        amountSypMinor,
        currency,
        amountOrigMinor,
        paymentDate,
        paymentMethod: req.body.paymentMethod === 'bank' ? 'bank' : 'cash',
        notes: String(req.body.notes || ''),
        userId: req.session!.userId,
        userName: req.session!.fullName,
        allowNegativeCashbox: req.session!.roleName === 'admin' && Boolean(req.body.allowNegativeCashbox),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل تسجيل الدفعة.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 7. SALES & PURCHASES INVOICES (PROGRESSIVE PAGINATION + ATOMIC TXNS)
  // ---------------------------------------------------------------------------
  router.get('/sales', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '');
    const startDate = String(req.query.startDate || '');
    const endDate = String(req.query.endDate || '');

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (search) {
      where.push('(invoice_number LIKE ? OR customer_name LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (status) {
      where.push('payment_status = ?');
      params.push(status);
    }
    if (startDate && endDate) {
      where.push('invoice_date BETWEEN ? AND ?');
      params.push(startDate, endDate);
    }

    const whereSql = where.join(' AND ');
    const total = (db.prepare(`SELECT COUNT(*) as cnt FROM sales_invoices WHERE ${whereSql}`).get(...params) as { cnt: number }).cnt;
    const rawItems = db
      .prepare(`SELECT * FROM sales_invoices WHERE ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    const items = isAdmin
      ? rawItems
      : rawItems.map(({ exchange_rate_used: _r, total_cost_syp_minor: _c, total_profit_syp_minor: _p, realized_profit_syp_minor: _rp, ...rest }) => rest);

    res.json({ items, total, page, limit, hasMore: offset + rawItems.length < total });
  });

  router.get('/sales/:id', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const id = Number(req.params.id);
    const invoice = db
      .prepare(
        `SELECT s.*, c.phone as customer_phone, c.address as customer_address
         FROM sales_invoices s
         LEFT JOIN customers c ON s.customer_id = c.id
         WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!invoice) {
      res.status(404).json({ error: 'الفاتورة غير موجودة.' });
      return;
    }
    const rawItems = db.prepare('SELECT * FROM sales_invoice_items WHERE invoice_id = ? ORDER BY id ASC').all(id) as Array<Record<string, unknown>>;

    if (isAdmin) {
      res.json({ invoice, items: rawItems });
    } else {
      const { exchange_rate_used: _r, total_cost_syp_minor: _c, total_profit_syp_minor: _p, realized_profit_syp_minor: _rp, ...safeInv } = invoice;
      const safeItems = rawItems.map(({ cost_unit_syp_minor: _cu, line_profit_syp_minor: _lp, ...rest }) => rest);
      res.json({ invoice: safeInv, items: safeItems });
    }
  });

  router.post('/sales', requireAuth, requirePerm('sales'), (req, res) => {
    const db = getDb();
    try {
      const result = createSalesInvoiceTx(db, {
        customerId: req.body.customerId ? Number(req.body.customerId) : null,
        items: req.body.items || [],
        discountSypMinor: Math.round(Number(req.body.discountSyp || 0) * 100),
        taxSypMinor: Math.round(Number(req.body.taxSyp || 0) * 100),
        paidSypMinor: Math.round(Number(req.body.paidSyp || 0) * 100),
        paymentMethod: req.body.paymentMethod || 'cash',
        invoiceDate: req.body.invoiceDate || getTodayDateStr(),
        notes: String(req.body.notes || ''),
        userId: req.session!.userId,
        userName: req.session!.fullName,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل حفظ فاتورة المبيعات.';
      res.status(400).json({ error: msg, code: msg === 'CUSTOMER_REQUIRED_FOR_CREDIT' ? 'CUSTOMER_REQUIRED_FOR_CREDIT' : undefined });
    }
  });

  router.post('/sales/:id/void', requireAuth, requirePerm('void_invoices'), (req, res) => {
    const db = getDb();
    try {
      voidSalesInvoiceTx(
        db,
        Number(req.params.id),
        String(req.body.reason || 'إلغاء فاتورة'),
        req.session!.userId,
        req.session!.fullName
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل إلغاء الفاتورة.' });
    }
  });

  router.get('/purchases', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();

    const where: string[] = ['1=1'];
    const params: unknown[] = [];
    if (search) {
      where.push('(invoice_number LIKE ? OR supplier_name LIKE ? OR supplier_invoice_no LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const whereSql = where.join(' AND ');
    const total = (db.prepare(`SELECT COUNT(*) as cnt FROM purchase_invoices WHERE ${whereSql}`).get(...params) as { cnt: number }).cnt;
    const rawItems = db
      .prepare(`SELECT * FROM purchase_invoices WHERE ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    const items = isAdmin ? rawItems : rawItems.map(({ exchange_rate_used: _r, ...rest }) => rest);
    res.json({ items, total, page, limit, hasMore: offset + rawItems.length < total });
  });

  router.get('/purchases/:id', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const id = Number(req.params.id);
    const invoice = db
      .prepare(
        `SELECT p.*, s.phone as supplier_phone, s.address as supplier_address
         FROM purchase_invoices p
         LEFT JOIN suppliers s ON p.supplier_id = s.id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!invoice) {
      res.status(404).json({ error: 'فاتورة المشتريات غير موجودة.' });
      return;
    }
    const items = db.prepare('SELECT * FROM purchase_invoice_items WHERE invoice_id = ? ORDER BY id ASC').all(id);
    if (isAdmin) {
      res.json({ invoice, items });
    } else {
      const { exchange_rate_used: _r, ...safeInv } = invoice;
      res.json({ invoice: safeInv, items });
    }
  });

  router.post('/purchases', requireAuth, requirePerm('purchases'), (req, res) => {
    const db = getDb();
    try {
      const result = createPurchaseInvoiceTx(db, {
        supplierId: Number(req.body.supplierId),
        supplierInvoiceNo: String(req.body.supplierInvoiceNo || ''),
        items: req.body.items || [],
        discountSypMinor: Math.round(Number(req.body.discountSyp || 0) * 100),
        taxSypMinor: Math.round(Number(req.body.taxSyp || 0) * 100),
        paidSypMinor: Math.round(Number(req.body.paidSyp || 0) * 100),
        paymentMethod: req.body.paymentMethod || 'cash',
        invoiceDate: req.body.invoiceDate || getTodayDateStr(),
        dueDays: Number(req.body.dueDays || 14),
        notes: String(req.body.notes || ''),
        userId: req.session!.userId,
        userName: req.session!.fullName,
        allowNegativeCashbox: req.session!.roleName === 'admin' && Boolean(req.body.allowNegativeCashbox),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل حفظ فاتورة المشتريات.' });
    }
  });

  router.post('/purchases/:id/void', requireAuth, requirePerm('void_invoices'), (req, res) => {
    const db = getDb();
    try {
      voidPurchaseInvoiceTx(
        db,
        Number(req.params.id),
        String(req.body.reason || 'إلغاء فاتورة مشتريات'),
        req.session!.userId,
        req.session!.fullName
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل إلغاء الفاتورة.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. EXPENSES, OWNER WITHDRAWALS & CASHBOX
  // ---------------------------------------------------------------------------
  router.get('/expense-categories', requireAuth, (_req, res) => {
    const db = getDb();
    res.json(db.prepare('SELECT * FROM expense_categories ORDER BY id ASC').all());
  });

  router.post('/expense-categories', requireAuth, requirePerm('expenses'), (req, res) => {
    const db = getDb();
    const name = String(req.body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'اسم التصنيف مطلوب.' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO expense_categories (name, is_system) VALUES (?, 0)').run(name);
    res.json({ ok: true });
  });

  router.get('/expenses', requireAuth, (req, res) => {
    const db = getDb();
    const today = getTodayDateStr();
    const monthPrefix = today.slice(0, 7);
    const category = String(req.query.category || '');
    const search = String(req.query.search || '').trim();
    const startDate = String(req.query.startDate || '');
    const endDate = String(req.query.endDate || '');

    const todayTotal = (
      db
        .prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0 AND expense_date = ?')
        .get(today) as { s: number }
    ).s;
    const monthTotal = (
      db
        .prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0 AND expense_date LIKE ?')
        .get(`${monthPrefix}%`) as { s: number }
    ).s;

    const where = ['is_voided = 0'];
    const params: unknown[] = [];
    if (category) {
      where.push('category_name = ?');
      params.push(category);
    }
    if (search) {
      where.push('(title LIKE ? OR notes LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (startDate && endDate) {
      where.push('expense_date BETWEEN ? AND ?');
      params.push(startDate, endDate);
    }

    const items = db
      .prepare(`SELECT * FROM expenses WHERE ${where.join(' AND ')} ORDER BY expense_date DESC, id DESC LIMIT 200`)
      .all(...params);

    res.json({ todayTotalSypMinor: todayTotal, monthTotalSypMinor: monthTotal, items });
  });

  router.post('/expenses', requireAuth, requirePerm('expenses'), memUpload.single('receipt'), (req, res) => {
    const db = getDb();
    const title = String(req.body.title || '').trim();
    const categoryName = String(req.body.categoryName || 'مصاريف أخرى').trim();
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const amountOrigMinor = Math.round(Number(req.body.amount || 0) * 100);
    const expenseDate = String(req.body.expenseDate || getTodayDateStr());
    const paymentMethod: 'cash' | 'bank' = req.body.paymentMethod === 'bank' ? 'bank' : 'cash';
    const notes = String(req.body.notes || '');

    if (!title || amountOrigMinor <= 0) {
      res.status(400).json({ error: 'وصف المصروف والمبلغ الصحيح مطلوبان.' });
      return;
    }

    const { rate } = getEffectiveExchangeRate(db, expenseDate);
    const amountSypMinor = toSypMinor(amountOrigMinor, currency, rate);
    const receiptPath = req.file
      ? saveSafeUpload(RECEIPTS_UPLOAD_DIR, 'receipts', req.file.originalname, req.file.buffer)
      : '';

    try {
      const tx = db.transaction(() => {
        const info = db
          .prepare(
            `INSERT INTO expenses (title, category_name, amount_syp_minor, currency, amount_orig_minor, exchange_rate_used, expense_date, payment_method, receipt_path, notes, user_id, user_name, is_voided, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            title,
            categoryName,
            amountSypMinor,
            currency,
            amountOrigMinor,
            rate,
            expenseDate,
            paymentMethod,
            receiptPath,
            notes,
            req.session!.userId,
            req.session!.fullName,
            new Date().toISOString()
          );

        const expenseId = Number(info.lastInsertRowid);
        recordCashTransaction(db, {
          txDate: expenseDate,
          txType: 'expense_out',
          paymentMethod,
          amountSypMinor,
          direction: 'out',
          referenceType: 'expense',
          referenceId: expenseId,
          description: `مصروف (${categoryName}): ${title}`,
          userId: req.session!.userId,
          userName: req.session!.fullName,
          allowNegative: req.session!.roleName === 'admin' && req.body.allowNegativeCashbox === 'true',
        });

        writeAuditLog(db, req.session!.userId, req.session!.fullName, 'create_expense', 'expense', expenseId, `تسجيل مصروف: ${title}`);
        return expenseId;
      });
      const id = tx();
      res.json({ id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل تسجيل المصروف.' });
    }
  });

  router.post('/expenses/:id/void', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const exp = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as
      | { id: number; title: string; amount_syp_minor: number; payment_method: 'cash' | 'bank'; is_voided: number }
      | undefined;
    if (!exp || exp.is_voided === 1) {
      res.status(404).json({ error: 'المصروف غير موجود أو ملغى مسبقاً.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('UPDATE expenses SET is_voided = 1, void_reason = ? WHERE id = ?').run(
        String(req.body.reason || 'إلغاء مصروف'),
        id
      );
      recordCashTransaction(db, {
        txDate: getTodayDateStr(),
        txType: 'reversal',
        paymentMethod: exp.payment_method,
        amountSypMinor: exp.amount_syp_minor,
        direction: 'in',
        referenceType: 'expense_void',
        referenceId: id,
        description: `قيد عكسي لإلغاء مصروف: ${exp.title}`,
        userId: req.session!.userId,
        userName: req.session!.fullName,
        allowNegative: true,
      });
      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'void_expense', 'expense', id, `إلغاء مصروف: ${exp.title}`);
    });
    tx();
    res.json({ ok: true });
  });

  router.get('/withdrawals', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const today = getTodayDateStr();
    const monthPrefix = today.slice(0, 7);
    const typeFilter = req.query.type === 'owner' || req.query.type === 'employee' ? req.query.type : null;

    const monthTotal = (
      db
        .prepare("SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_date LIKE ?")
        .get(`${monthPrefix}%`) as { s: number }
    ).s;
    const ownerMonthTotal = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_type = 'owner' AND withdrawal_date LIKE ?"
        )
        .get(`${monthPrefix}%`) as { s: number }
    ).s;
    const employeeMonthTotal = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_type = 'employee' AND withdrawal_date LIKE ?"
        )
        .get(`${monthPrefix}%`) as { s: number }
    ).s;
    const todayTotal = (
      db
        .prepare("SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_date = ?")
        .get(today) as { s: number }
    ).s;
    const yearTotal = (
      db
        .prepare("SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_date LIKE ?")
        .get(`${today.slice(0, 4)}%`) as { s: number }
    ).s;

    const balances = getCashboxBalances(db);
    const totalInflow = (
      db.prepare("SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM cash_transactions WHERE is_voided = 0 AND direction = 'in'").get() as {
        s: number;
      }
    ).s;
    const totalOutflow = (
      db.prepare("SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM cash_transactions WHERE is_voided = 0 AND direction = 'out'").get() as {
        s: number;
      }
    ).s;

    const rawItems = (
      typeFilter
        ? db
            .prepare('SELECT * FROM owner_withdrawals WHERE withdrawal_type = ? ORDER BY withdrawal_date DESC, id DESC LIMIT 200')
            .all(typeFilter)
        : db.prepare('SELECT * FROM owner_withdrawals ORDER BY withdrawal_date DESC, id DESC LIMIT 200').all()
    ) as Array<Record<string, unknown>>;

    const items = isAdmin ? rawItems : rawItems.map(({ exchange_rate_used: _r, ...rest }) => rest);

    const employees = db
      .prepare('SELECT id, full_name, job_title FROM users WHERE is_active = 1 ORDER BY is_primary_admin DESC, id ASC')
      .all();

    res.json({
      ownerName: getSetting(db, 'manager_name', 'أحمد نوار المامو'),
      monthTotalSypMinor: monthTotal,
      ownerMonthTotalSypMinor: ownerMonthTotal,
      employeeMonthTotalSypMinor: employeeMonthTotal,
      todayTotalSypMinor: todayTotal,
      yearTotalSypMinor: yearTotal,
      cashbox: {
        currentBalanceSypMinor: balances.totalSypMinor,
        cashSypMinor: balances.cashSypMinor,
        bankSypMinor: balances.bankSypMinor,
        totalInflowSypMinor: totalInflow,
        totalOutflowSypMinor: totalOutflow,
      },
      employees,
      items,
    });
  });

  router.post('/withdrawals', requireAuth, requirePerm('withdrawals'), (req, res) => {
    const db = getDb();
    const withdrawalType = req.body.withdrawalType === 'employee' ? 'employee' : 'owner';
    const ownerName = String(req.body.ownerName || getSetting(db, 'manager_name', 'أحمد نوار المامو')).trim();
    const employeeId = req.body.employeeId ? Number(req.body.employeeId) : null;
    let employeeName = String(req.body.employeeName || '').trim();

    if (withdrawalType === 'employee') {
      if (employeeId) {
        const emp = db.prepare('SELECT full_name FROM users WHERE id = ?').get(employeeId) as { full_name: string } | undefined;
        if (emp) employeeName = emp.full_name;
      }
      if (!employeeName) {
        res.status(400).json({ error: 'يرجى تحديد أو كتابة اسم الموظف الذي سحب المبلغ.' });
        return;
      }
    }

    const reason = String(req.body.reason || (withdrawalType === 'employee' ? 'سلفة / سحب موظف' : 'سحب مالك')).trim();
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const amountOrigMinor = Math.round(Number(req.body.amount || 0) * 100);
    const withdrawalDate = String(req.body.withdrawalDate || getTodayDateStr());
    const paymentMethod: 'cash' | 'bank' = req.body.paymentMethod === 'bank' ? 'bank' : 'cash';
    const notes = String(req.body.notes || '');

    if (amountOrigMinor <= 0) {
      res.status(400).json({ error: 'مبلغ السحب يجب أن يكون أكبر من صفر.' });
      return;
    }

    const { rate } = getEffectiveExchangeRate(db, withdrawalDate);
    const amountSypMinor = toSypMinor(amountOrigMinor, currency, rate);

    try {
      const tx = db.transaction(() => {
        const voucherNumber = generateNextWithdrawalVoucher(db);
        const info = db
          .prepare(
            `INSERT INTO owner_withdrawals (
              voucher_number, withdrawal_type, owner_name, employee_id, employee_name,
              amount_syp_minor, currency, amount_orig_minor, exchange_rate_used,
              withdrawal_date, payment_method, reason, notes, status, approved_by, user_id, is_voided, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, 0, ?)`
          )
          .run(
            voucherNumber,
            withdrawalType,
            ownerName,
            withdrawalType === 'employee' ? employeeId : null,
            withdrawalType === 'employee' ? employeeName : ownerName,
            amountSypMinor,
            currency,
            amountOrigMinor,
            rate,
            withdrawalDate,
            paymentMethod,
            reason,
            notes,
            req.session!.fullName,
            req.session!.userId,
            new Date().toISOString()
          );

        const wid = Number(info.lastInsertRowid);
        const labelWho = withdrawalType === 'employee' ? `سحب موظف (${employeeName})` : `سحب صاحب المتجر (${ownerName})`;
        recordCashTransaction(db, {
          txDate: withdrawalDate,
          txType: 'withdrawal_out',
          paymentMethod,
          amountSypMinor,
          direction: 'out',
          referenceType: 'owner_withdrawal',
          referenceId: wid,
          description: `${labelWho} — إيصال ${voucherNumber}: ${reason}`,
          userId: req.session!.userId,
          userName: req.session!.fullName,
          allowNegative: req.session!.roleName === 'admin' && Boolean(req.body.allowNegativeCashbox),
        });

        writeAuditLog(db, req.session!.userId, req.session!.fullName, 'create_withdrawal', 'owner_withdrawal', wid, `${labelWho} (${voucherNumber}): ${reason}`);
        const created = db.prepare('SELECT * FROM owner_withdrawals WHERE id = ?').get(wid);
        return { id: wid, voucherNumber, withdrawal: created };
      });
      const result = tx();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل تسجيل السحب.' });
    }
  });

  router.post('/withdrawals/:id/void', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const w = db.prepare('SELECT * FROM owner_withdrawals WHERE id = ?').get(id) as
      | { id: number; reason: string; amount_syp_minor: number; payment_method: 'cash' | 'bank'; is_voided: number }
      | undefined;
    if (!w || w.is_voided === 1) {
      res.status(404).json({ error: 'السحب غير موجود أو ملغى مسبقاً.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare("UPDATE owner_withdrawals SET is_voided = 1, status = 'voided' WHERE id = ?").run(id);
      recordCashTransaction(db, {
        txDate: getTodayDateStr(),
        txType: 'reversal',
        paymentMethod: w.payment_method,
        amountSypMinor: w.amount_syp_minor,
        direction: 'in',
        referenceType: 'owner_withdrawal_void',
        referenceId: id,
        description: `قيد عكسي لإلغاء سحب مالك: ${w.reason}`,
        userId: req.session!.userId,
        userName: req.session!.fullName,
        allowNegative: true,
      });
      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'void_withdrawal', 'owner_withdrawal', id, `إلغاء سحب مالك: ${w.reason}`);
    });
    tx();
    res.json({ ok: true });
  });

  router.get('/cashbox', requireAuth, (req, res) => {
    const db = getDb();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = 50;
    const offset = (page - 1) * limit;

    const balances = getCashboxBalances(db);
    const total = (db.prepare('SELECT COUNT(*) as cnt FROM cash_transactions WHERE is_voided = 0').get() as { cnt: number }).cnt;
    const transactions = db
      .prepare('SELECT * FROM cash_transactions WHERE is_voided = 0 ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(limit, offset);
    const closings = db.prepare('SELECT * FROM cash_closings ORDER BY id DESC LIMIT 30').all();

    res.json({ balances, transactions, closings, total, hasMore: offset + transactions.length < total });
  });

  router.post('/cashbox/manual', requireAuth, requirePerm('cashbox'), (req, res) => {
    const db = getDb();
    const direction = req.body.direction === 'out' ? 'out' : 'in';
    const paymentMethod = req.body.paymentMethod === 'bank' ? 'bank' : 'cash';
    const currency: 'SYP' | 'USD' = req.body.currency === 'USD' ? 'USD' : 'SYP';
    const amountOrigMinor = Math.round(Number(req.body.amount || 0) * 100);
    const description = String(req.body.description || 'تغذية / تسوية صندوق').trim();
    const txDate = String(req.body.txDate || getTodayDateStr());

    if (amountOrigMinor <= 0) {
      res.status(400).json({ error: 'المبلغ يجب أن يكون أكبر من صفر.' });
      return;
    }

    const { rate } = getEffectiveExchangeRate(db, txDate);
    const amountSypMinor = toSypMinor(amountOrigMinor, currency, rate);

    try {
      const tx = db.transaction(() => {
        recordCashTransaction(db, {
          txDate,
          txType: direction === 'in' ? 'manual_in' : 'manual_out',
          paymentMethod,
          amountSypMinor,
          direction,
          referenceType: 'manual',
          referenceId: null,
          description,
          userId: req.session!.userId,
          userName: req.session!.fullName,
          allowNegative: req.session!.roleName === 'admin' && Boolean(req.body.allowNegativeCashbox),
        });
        writeAuditLog(db, req.session!.userId, req.session!.fullName, 'manual_cash_tx', 'cashbox', null, description);
      });
      tx();
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل تسجيل الحركة النقدية.' });
    }
  });

  router.post('/cashbox/close', requireAuth, requirePerm('cashbox'), (req, res) => {
    const db = getDb();
    const actualCashSypMinor = Math.round(Number(req.body.actualCashSyp || 0) * 100);
    const notes = String(req.body.notes || '');
    const balances = getCashboxBalances(db);
    const diff = actualCashSypMinor - balances.cashSypMinor;

    db.prepare(
      `INSERT INTO cash_closings (closing_date, expected_cash_syp_minor, actual_cash_syp_minor, diff_syp_minor, expected_bank_syp_minor, notes, user_id, user_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      getTodayDateStr(),
      balances.cashSypMinor,
      actualCashSypMinor,
      diff,
      balances.bankSypMinor,
      notes,
      req.session!.userId,
      req.session!.fullName,
      new Date().toISOString()
    );
    writeAuditLog(db, req.session!.userId, req.session!.fullName, 'cash_closing', 'cashbox', null, 'إغلاق الصندوق اليومي');
    res.json({ ok: true, diffSypMinor: diff });
  });

  // ---------------------------------------------------------------------------
  // 9. DASHBOARD & FINANCIAL REPORTS
  // ---------------------------------------------------------------------------
  router.get('/dashboard', requireAuth, (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    syncSystemNotifications(db);

    const today = getTodayDateStr();
    const monthPrefix = today.slice(0, 7);

    const totalSalesSypMinor = (
      db.prepare('SELECT COALESCE(SUM(total_syp_minor), 0) as s FROM sales_invoices WHERE is_voided = 0').get() as { s: number }
    ).s;
    const totalPurchasesSypMinor = (
      db.prepare('SELECT COALESCE(SUM(total_syp_minor), 0) as s FROM purchase_invoices WHERE is_voided = 0').get() as { s: number }
    ).s;
    const realizedGrossProfitSypMinor = isAdmin
      ? (db.prepare('SELECT COALESCE(SUM(realized_profit_syp_minor), 0) as s FROM sales_invoices WHERE is_voided = 0').get() as { s: number }).s
      : 0;
    const totalExpensesSypMinor = (
      db.prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0').get() as { s: number }
    ).s;
    const netOperatingProfitSypMinor = isAdmin ? realizedGrossProfitSypMinor - totalExpensesSypMinor : 0;

    const stockStats = db
      .prepare(
        `SELECT COUNT(*) as item_count,
                COALESCE(SUM(stock_qty), 0) as total_units,
                COALESCE(SUM(stock_qty * cost_avg_syp_minor), 0) as inventory_value_syp_minor,
                SUM(CASE WHEN stock_qty <= min_stock_alert THEN 1 ELSE 0 END) as low_stock_count
         FROM products WHERE is_deleted = 0`
      )
      .get() as { item_count: number; total_units: number; inventory_value_syp_minor: number; low_stock_count: number };

    const customerDebtsSypMinor = (
      db.prepare("SELECT COALESCE(SUM(remaining_syp_minor), 0) as s FROM debts WHERE party_type = 'customer' AND status IN ('open','partial')").get() as {
        s: number;
      }
    ).s;
    const supplierDebtsSypMinor = (
      db.prepare("SELECT COALESCE(SUM(remaining_syp_minor), 0) as s FROM debts WHERE party_type = 'supplier' AND status IN ('open','partial')").get() as {
        s: number;
      }
    ).s;
    const supplierPaidSypMinor = (
      db.prepare('SELECT COALESCE(SUM(paid_syp_minor), 0) as s FROM purchase_invoices WHERE is_voided = 0').get() as { s: number }
    ).s;

    const todayExpensesSypMinor = (
      db.prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0 AND expense_date = ?').get(today) as {
        s: number;
      }
    ).s;
    const monthExpensesSypMinor = (
      db.prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0 AND expense_date LIKE ?').get(`${monthPrefix}%`) as {
        s: number;
      }
    ).s;
    const monthWithdrawalsSypMinor = (
      db.prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_date LIKE ?').get(
        `${monthPrefix}%`
      ) as { s: number }
    ).s;

    const balances = getCashboxBalances(db);

    const last7Days: Array<{ date: string; salesSyp: number; realizedProfitSyp?: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const row = db
        .prepare(
          `SELECT COALESCE(SUM(total_syp_minor), 0) as sales, COALESCE(SUM(realized_profit_syp_minor), 0) as profit
           FROM sales_invoices WHERE is_voided = 0 AND invoice_date = ?`
        )
        .get(dStr) as { sales: number; profit: number };
      last7Days.push(
        isAdmin
          ? { date: dStr.slice(5), salesSyp: Math.round(row.sales / 100), realizedProfitSyp: Math.round(row.profit / 100) }
          : { date: dStr.slice(5), salesSyp: Math.round(row.sales / 100) }
      );
    }

    const salesByCategory = db
      .prepare(
        `SELECT COALESCE(sii.category_name, 'عام') as name,
                COALESCE(SUM(sii.line_total_syp_minor), 0) as total_syp_minor
         FROM sales_invoice_items sii
         JOIN sales_invoices si ON sii.invoice_id = si.id
         WHERE si.is_voided = 0
         GROUP BY sii.category_name
         ORDER BY total_syp_minor DESC
         LIMIT 6`
      )
      .all() as Array<{ name: string; total_syp_minor: number }>;

    res.json({
      isAdmin,
      totalSalesSypMinor,
      totalPurchasesSypMinor,
      realizedGrossProfitSypMinor: isAdmin ? realizedGrossProfitSypMinor : null,
      netOperatingProfitSypMinor: isAdmin ? netOperatingProfitSypMinor : null,
      totalExpensesSypMinor,
      todayExpensesSypMinor,
      monthExpensesSypMinor,
      monthWithdrawalsSypMinor,
      customerDebtsSypMinor,
      supplierDebtsSypMinor,
      supplierPaidSypMinor,
      cashboxBalanceSypMinor: balances.totalSypMinor,
      stockStats,
      last7Days,
      salesByCategory: salesByCategory.map((c) => ({ name: c.name, value: Math.round(c.total_syp_minor / 100) })),
    });
  });

  router.get('/reports', requireAuth, requirePerm('reports'), (req, res) => {
    const db = getDb();
    const isAdmin = req.session!.roleName === 'admin';
    const today = getTodayDateStr();
    const period = String(req.query.period || 'monthly');
    let startDate = String(req.query.startDate || '');
    let endDate = String(req.query.endDate || today);

    if (!startDate) {
      if (period === 'daily') {
        startDate = today;
        endDate = today;
      } else if (period === 'weekly') {
        const d = new Date();
        d.setDate(d.getDate() - 6);
        startDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      } else if (period === 'yearly') {
        startDate = `${today.slice(0, 4)}-01-01`;
      } else {
        startDate = `${today.slice(0, 7)}-01`;
      }
    }

    const salesSummary = db
      .prepare(
        `SELECT COUNT(*) as invoice_count,
                COALESCE(SUM(total_syp_minor), 0) as total_sales_syp_minor,
                COALESCE(SUM(paid_syp_minor), 0) as total_collected_syp_minor,
                COALESCE(SUM(remaining_syp_minor), 0) as unpaid_debts_syp_minor,
                COALESCE(SUM(total_cost_syp_minor), 0) as total_cost_syp_minor,
                COALESCE(SUM(total_profit_syp_minor), 0) as accrual_profit_syp_minor,
                COALESCE(SUM(realized_profit_syp_minor), 0) as realized_profit_syp_minor
         FROM sales_invoices
         WHERE is_voided = 0 AND invoice_date BETWEEN ? AND ?`
      )
      .get(startDate, endDate) as Record<string, number>;

    const purchaseSummary = db
      .prepare(
        `SELECT COUNT(*) as invoice_count,
                COALESCE(SUM(total_syp_minor), 0) as total_purchases_syp_minor,
                COALESCE(SUM(paid_syp_minor), 0) as total_paid_syp_minor,
                COALESCE(SUM(remaining_syp_minor), 0) as remaining_syp_minor
         FROM purchase_invoices
         WHERE is_voided = 0 AND invoice_date BETWEEN ? AND ?`
      )
      .get(startDate, endDate) as Record<string, number>;

    const expensesTotal = (
      db
        .prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM expenses WHERE is_voided = 0 AND expense_date BETWEEN ? AND ?')
        .get(startDate, endDate) as { s: number }
    ).s;

    const withdrawalsTotal = (
      db
        .prepare('SELECT COALESCE(SUM(amount_syp_minor), 0) as s FROM owner_withdrawals WHERE is_voided = 0 AND withdrawal_date BETWEEN ? AND ?')
        .get(startDate, endDate) as { s: number }
    ).s;

    const rawSalesBreakdown = db
      .prepare(
        `SELECT si.id, si.invoice_number, si.invoice_date, si.customer_name, si.payment_status,
                si.total_syp_minor, si.paid_syp_minor, si.remaining_syp_minor,
                si.total_profit_syp_minor, si.realized_profit_syp_minor, si.exchange_rate_used
         FROM sales_invoices si
         WHERE si.is_voided = 0 AND si.invoice_date BETWEEN ? AND ?
         ORDER BY si.invoice_date DESC, si.id DESC
         LIMIT 200`
      )
      .all(startDate, endDate) as Array<Record<string, unknown>>;

    const salesProfitBreakdown = isAdmin
      ? rawSalesBreakdown
      : rawSalesBreakdown.map(({ exchange_rate_used: _r, total_profit_syp_minor: _tp, realized_profit_syp_minor: _rp, ...rest }) => rest);

    const rawProductPerf = db
      .prepare(
        `SELECT sii.product_id, sii.product_name, sii.product_code, sii.category_name,
                SUM(sii.qty) as qty_sold,
                SUM(sii.line_total_syp_minor) as revenue_syp_minor,
                SUM(sii.line_profit_syp_minor) as total_profit_syp_minor,
                SUM(CASE WHEN si.total_syp_minor > 0 THEN ROUND(sii.line_profit_syp_minor * 1.0 * si.paid_syp_minor / si.total_syp_minor) ELSE 0 END) as realized_profit_syp_minor
         FROM sales_invoice_items sii
         JOIN sales_invoices si ON sii.invoice_id = si.id
         WHERE si.is_voided = 0 AND si.invoice_date BETWEEN ? AND ?
         GROUP BY sii.product_id
         ORDER BY qty_sold DESC
         LIMIT 50`
      )
      .all(startDate, endDate) as Array<Record<string, unknown>>;

    const productPerformance = isAdmin
      ? rawProductPerf
      : rawProductPerf.map(({ total_profit_syp_minor: _tp, realized_profit_syp_minor: _rp, ...rest }) => rest);

    const rawCategoryProfit = db
      .prepare(
        `SELECT COALESCE(sii.category_name, 'عام') as category_name,
                SUM(sii.line_total_syp_minor) as revenue_syp_minor,
                SUM(sii.line_profit_syp_minor) as total_profit_syp_minor,
                SUM(CASE WHEN si.total_syp_minor > 0 THEN ROUND(sii.line_profit_syp_minor * 1.0 * si.paid_syp_minor / si.total_syp_minor) ELSE 0 END) as realized_profit_syp_minor
         FROM sales_invoice_items sii
         JOIN sales_invoices si ON sii.invoice_id = si.id
         WHERE si.is_voided = 0 AND si.invoice_date BETWEEN ? AND ?
         GROUP BY sii.category_name
         ORDER BY revenue_syp_minor DESC`
      )
      .all(startDate, endDate) as Array<Record<string, unknown>>;

    const categoryProfit = isAdmin
      ? rawCategoryProfit
      : rawCategoryProfit.map(({ total_profit_syp_minor: _tp, realized_profit_syp_minor: _rp, ...rest }) => rest);

    const stagnantProducts = db
      .prepare(
        `SELECT p.id, p.name, p.code, p.stock_qty, p.unit, (p.stock_qty * p.cost_avg_syp_minor) as tied_value_syp_minor
         FROM products p
         WHERE p.is_deleted = 0 AND p.stock_qty > 0
           AND p.id NOT IN (
             SELECT DISTINCT sii.product_id FROM sales_invoice_items sii
             JOIN sales_invoices si ON sii.invoice_id = si.id
             WHERE si.is_voided = 0 AND si.invoice_date BETWEEN ? AND ?
           )
         ORDER BY tied_value_syp_minor DESC
         LIMIT 30`
      )
      .all(startDate, endDate);

    const dailySeries = db
      .prepare(
        `SELECT invoice_date as date,
                SUM(total_syp_minor) as sales_syp_minor,
                SUM(realized_profit_syp_minor) as realized_profit_syp_minor
         FROM sales_invoices
         WHERE is_voided = 0 AND invoice_date BETWEEN ? AND ?
         GROUP BY invoice_date
         ORDER BY invoice_date ASC`
      )
      .all(startDate, endDate) as Array<{ date: string; sales_syp_minor: number; realized_profit_syp_minor: number }>;

    const safeSalesSummary = isAdmin
      ? salesSummary
      : {
          invoice_count: salesSummary.invoice_count,
          total_sales_syp_minor: salesSummary.total_sales_syp_minor,
          total_collected_syp_minor: salesSummary.total_collected_syp_minor,
          unpaid_debts_syp_minor: salesSummary.unpaid_debts_syp_minor,
        };

    res.json({
      isAdmin,
      period,
      startDate,
      endDate,
      salesSummary: safeSalesSummary,
      purchaseSummary,
      expensesTotalSypMinor: expensesTotal,
      withdrawalsTotalSypMinor: withdrawalsTotal,
      netOperatingProfitSypMinor: isAdmin ? salesSummary.realized_profit_syp_minor - expensesTotal : null,
      salesProfitBreakdown,
      productPerformance,
      categoryProfit,
      stagnantProducts,
      dailySeries: dailySeries.map((d) =>
        isAdmin
          ? { date: d.date, salesSyp: Math.round(d.sales_syp_minor / 100), realizedProfitSyp: Math.round(d.realized_profit_syp_minor / 100) }
          : { date: d.date, salesSyp: Math.round(d.sales_syp_minor / 100) }
      ),
    });
  });

  // ---------------------------------------------------------------------------
  // 10. BACKUPS, DATABASE EXPORT/IMPORT/WIPE & PERFORMANCE DIAGNOSTICS
  // ---------------------------------------------------------------------------
  router.get('/backups', requireAuth, requirePerm('backup'), (_req, res) => {
    const db = getDb();
    const history = db.prepare('SELECT * FROM backup_history ORDER BY id DESC LIMIT 50').all();
    res.json(history);
  });

  router.post('/backups/create', requireAuth, requirePerm('backup'), async (req, res) => {
    const db = getDb();
    try {
      const password = req.body.password ? String(req.body.password) : undefined;
      const result = await createFullBackup(db, {
        password,
        backupType: 'manual',
        userName: req.session!.fullName,
        notes: String(req.body.notes || ''),
      });
      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'create_backup', 'backup', null, result.filename);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل إنشاء النسخة الاحتياطية.' });
    }
  });

  router.get('/backups/download/:filename', requireAuth, requirePerm('backup'), (req, res) => {
    const safeName = path.basename(req.params.filename);
    const resolved = path.resolve(BACKUPS_DIR, safeName);
    if (!resolved.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود.' });
      return;
    }
    res.download(resolved, safeName);
  });

  router.get('/backups/export-db', requireAuth, requireAdmin, async (req, res) => {
    const db = getDb();
    try {
      const snap = await createRawSqliteSnapshot(db);
      writeAuditLog(db, req.session!.userId, req.session!.fullName, 'export_sqlite_db', 'database', null, snap.filename);
      res.download(snap.filePath, snap.filename, () => {
        fs.rmSync(snap.filePath, { force: true });
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل تصدير قاعدة البيانات.' });
    }
  });

  router.post('/backups/restore', requireAuth, requireAdmin, memUpload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'يرجى اختيار ملف النسخة الاحتياطية (.mamobak أو .db).' });
      return;
    }
    try {
      const password = req.body.password ? String(req.body.password) : undefined;
      restoreFromBackupBuffer(req.file.buffer, password, req.session!.userId, req.session!.fullName);
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل استعادة النسخة الاحتياطية.';
      res.status(400).json({ error: msg, code: msg === 'PASSWORD_REQUIRED' ? 'PASSWORD_REQUIRED' : undefined });
    }
  });

  router.get('/backups/config', requireAuth, requirePerm('backup'), (_req, res) => {
    const db = getDb();
    const customDir = getSetting(db, 'custom_backup_dir', '');
    const dirCheck = validateBackupFolder(customDir);
    res.json({
      defaultBackupDir: BACKUPS_DIR,
      customBackupDir: customDir,
      customDirResolved: dirCheck.resolvedPath,
      customDirWritable: dirCheck.ok && dirCheck.writable,
      autoBackupEnabled: getSetting(db, 'auto_backup_enabled', '1') === '1',
      autoBackupIntervalHours: Math.max(1, Number(getSetting(db, 'auto_backup_interval_hours', '12')) || 12),
      autoBackupLastAt: getSetting(db, 'auto_backup_last_at', ''),
      hasAutoBackupPassword: Boolean(getSetting(db, 'auto_backup_password', '')),
    });
  });

  router.post('/backups/config', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const customDir = String(req.body.customBackupDir ?? '').trim();
    const autoBackupEnabled = req.body.autoBackupEnabled !== false;
    const intervalHours = Math.max(1, Math.min(168, Number(req.body.autoBackupIntervalHours) || 12));
    const dirCheck = validateBackupFolder(customDir);

    if (!dirCheck.ok) {
      res.status(400).json({ error: `تعذر استخدام المجلد المحدد: ${dirCheck.error || 'تحقق من المسار والصلاحيات'}` });
      return;
    }

    setSetting(db, 'custom_backup_dir', dirCheck.resolvedPath);
    setSetting(db, 'auto_backup_enabled', autoBackupEnabled ? '1' : '0');
    setSetting(db, 'auto_backup_interval_hours', String(intervalHours));

    if (typeof req.body.autoBackupPassword === 'string') {
      const cleanPass = req.body.autoBackupPassword.trim();
      if (cleanPass.length > 0) {
        setSetting(db, 'auto_backup_password', cleanPass);
      } else if (req.body.clearAutoPassword === true) {
        setSetting(db, 'auto_backup_password', '');
      }
    }

    writeAuditLog(
      db,
      req.session!.userId,
      req.session!.fullName,
      'update_backup_config',
      'backup',
      null,
      dirCheck.resolvedPath ? `تعيين مجلد النسخ الاحتياطي المحلي: ${dirCheck.resolvedPath}` : 'استخدام مجلد النسخ الاحتياطي الافتراضي فقط'
    );

    res.json({
      ok: true,
      customBackupDir: dirCheck.resolvedPath,
      customDirWritable: dirCheck.writable,
      hasAutoBackupPassword: Boolean(getSetting(db, 'auto_backup_password', '')),
    });
  });

  router.post('/backups/auto-run', requireAuth, async (req, res) => {
    const db = getDb();
    try {
      const force = req.body?.force === true;
      const out = await runAutoBackupIfDue(db, req.session!.fullName, force);
      res.json(out);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل النسخ الاحتياطي التلقائي.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 10B. PRINTER HUB (USB / SYSTEM, WI-FI TCP IP, BLUETOOTH)
  // ---------------------------------------------------------------------------
  router.get('/printers', requireAuth, (_req, res) => {
    const db = getDb();
    let profiles: unknown[] = [];
    try {
      profiles = JSON.parse(getSetting(db, 'printer_profiles_json', '[]'));
      if (!Array.isArray(profiles)) profiles = [];
    } catch {
      profiles = [];
    }
    res.json({
      profiles,
      defaultPrinterId: getSetting(db, 'default_printer_id', ''),
    });
  });

  router.put('/printers', requireAuth, (req, res) => {
    const db = getDb();
    const profiles = Array.isArray(req.body?.profiles) ? req.body.profiles : [];
    const defaultPrinterId = String(req.body?.defaultPrinterId || '');
    setSetting(db, 'printer_profiles_json', JSON.stringify(profiles));
    setSetting(db, 'default_printer_id', defaultPrinterId);
    writeAuditLog(
      db,
      req.session!.userId,
      req.session!.fullName,
      'update_printers',
      'settings',
      null,
      `تحديث إعدادات الطابعات (${profiles.length} طابعة)`
    );
    res.json({ ok: true });
  });

  router.post('/printers/test-wifi', requireAuth, async (req, res) => {
    try {
      const host = String(req.body?.host || '');
      const port = Number(req.body?.port || 9100);
      const paperWidth = req.body?.paperWidth === '58mm' ? '58mm' : '80mm';
      const printSlip = req.body?.printTestSlip !== false;
      const result = await testWifiPrinter(host, port, paperWidth, printSlip);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر الاتصال بطابعة Wi-Fi.' });
    }
  });

  router.post('/printers/print-escpos', requireAuth, async (req, res) => {
    try {
      const result = await printWifiEscPosReceipt({
        host: String(req.body?.host || ''),
        port: Number(req.body?.port || 9100),
        paperWidth: req.body?.paperWidth === '58mm' ? '58mm' : '80mm',
        storeTitle: String(req.body?.storeTitle || 'MAMO HARDWARE'),
        subtitle: String(req.body?.subtitle || ''),
        headerLines: Array.isArray(req.body?.headerLines) ? req.body.headerLines.map(String) : [],
        bodyLines: Array.isArray(req.body?.bodyLines) ? req.body.bodyLines.map(String) : [],
        footerLines: Array.isArray(req.body?.footerLines) ? req.body.footerLines.map(String) : [],
        openCashDrawer: Boolean(req.body?.openCashDrawer),
        cutPaper: req.body?.cutPaper !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشلت الطباعة عبر شبكة Wi-Fi.' });
    }
  });

  router.post('/admin/wipe-data', requireAuth, requireAdmin, (req, res) => {
    const db = getDb();
    const password = String(req.body.password || '');
    const userRow = db
      .prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
      .get(req.session!.userId) as { password_hash: string; password_salt: string } | undefined;

    if (!userRow || !verifyPassword(password, userRow.password_hash, userRow.password_salt)) {
      res.status(403).json({ error: 'كلمة مرور المدير غير صحيحة. لم يتم مسح أي بيانات.' });
      return;
    }

    wipeOperationalDataKeepLogins(db, req.session!.userId, req.session!.fullName);
    res.json({ ok: true });
  });

  router.get('/audit-logs', requireAuth, requireAdmin, (_req, res) => {
    const db = getDb();
    res.json(db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150').all());
  });

  router.get('/diagnostics', requireAuth, (_req, res) => {
    const db = getDb();
    const productCount = (db.prepare('SELECT COUNT(*) as c FROM products WHERE is_deleted = 0').get() as { c: number }).c;
    const salesCount = (db.prepare('SELECT COUNT(*) as c FROM sales_invoices').get() as { c: number }).c;
    const purchaseCount = (db.prepare('SELECT COUNT(*) as c FROM purchase_invoices').get() as { c: number }).c;
    const dbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;

    const t0 = performance.now();
    db.prepare('SELECT id, name, code FROM products WHERE is_deleted = 0 AND name LIKE ? LIMIT 50').all('%مفك%');
    const searchTimeMs = Number((performance.now() - t0).toFixed(2));

    const explainPlan = db
      .prepare('EXPLAIN QUERY PLAN SELECT id, invoice_number FROM sales_invoices WHERE invoice_date = ? ORDER BY id DESC LIMIT 50')
      .all(getTodayDateStr());
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const lastBackup = db.prepare('SELECT filename, created_at FROM backup_history ORDER BY id DESC LIMIT 1').get() || null;

    res.json({
      productCount,
      invoiceCount: salesCount + purchaseCount,
      salesCount,
      purchaseCount,
      dbSizeBytes,
      memoryUsageMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      searchTimeMs,
      integrityOk: integrity?.[0]?.integrity_check === 'ok',
      explainPlan,
      lastBackup,
      walMode: (db.pragma('journal_mode', { simple: true }) as string) || 'wal',
    });
  });

  // Isolated stress benchmark (tests 6,000 products & 60,000 invoices in a temporary DB so live clean DB stays untouched!)
  router.post('/diagnostics/benchmark', requireAuth, requireAdmin, (_req, res) => {
    const benchPath = path.join(BACKUPS_DIR, `bench-${Date.now()}.db`);
    const benchDb = openConfiguredDb(benchPath);
    try {
      runMigrations(benchDb);
      const tStart = performance.now();

      const nowIso = new Date().toISOString();
      benchDb
        .prepare(
          `INSERT INTO users (id, username, full_name, job_title, role_id, password_hash, password_salt, permissions_json, is_active, is_primary_admin, created_at)
           VALUES (1, 'bench', 'Bench', 'Admin', 1, 'x', 'y', '{}', 1, 1, ?)`
        )
        .run(nowIso);

      const insProd = benchDb.prepare(
        `INSERT INTO products (name, code, barcode, unit, stock_qty, min_stock_alert, currency, buy_price_minor, sell_price_minor, cost_avg_minor, cost_avg_syp_minor, is_deleted, created_at, updated_at)
         VALUES (?, ?, ?, 'قطعة', 100, 2, 'SYP', 10000, 15000, 10000, 10000, 0, ?, ?)`
      );
      const insertProds = benchDb.transaction(() => {
        for (let i = 1; i <= 6000; i++) {
          insProd.run(`صنف اختبار خردوات ${i}`, `CODE-${i}`, `621000${i}`, nowIso, nowIso);
        }
      });
      insertProds();

      const insInv = benchDb.prepare(
        `INSERT INTO sales_invoices (invoice_number, invoice_date, invoice_time, user_id, user_name, exchange_rate_used, subtotal_syp_minor, total_syp_minor, paid_syp_minor, realized_profit_syp_minor, created_at)
         VALUES (?, '2026-12-06', '12:00:00', 1, 'Bench', 15000, 15000, 15000, 15000, 5000, ?)`
      );
      const insItem = benchDb.prepare(
        `INSERT INTO sales_invoice_items (invoice_id, product_id, product_name, product_code, unit, qty, currency, unit_price_minor, unit_price_syp_minor, cost_unit_syp_minor, line_total_syp_minor, line_profit_syp_minor)
         VALUES (?, ?, 'صنف اختبار', 'CODE-1', 'قطعة', 1, 'SYP', 15000, 15000, 10000, 15000, 5000)`
      );
      const insertInvs = benchDb.transaction(() => {
        for (let i = 1; i <= 60000; i++) {
          const r = insInv.run(`INV-B-${i}`, nowIso);
          const invId = Number(r.lastInsertRowid);
          insItem.run(invId, (i % 6000) + 1);
          insItem.run(invId, ((i + 1) % 6000) + 1);
          insItem.run(invId, ((i + 2) % 6000) + 1);
        }
      });
      insertInvs();

      const tSearch0 = performance.now();
      benchDb.prepare('SELECT id, name, code FROM products WHERE code = ?').get('CODE-4500');
      benchDb.prepare('SELECT id, invoice_number FROM sales_invoices WHERE invoice_number = ?').get('INV-B-55000');
      const searchMs = Number((performance.now() - tSearch0).toFixed(2));
      const totalElapsedMs = Math.round(performance.now() - tStart);
      const integrity = benchDb.pragma('integrity_check') as Array<{ integrity_check: string }>;

      res.json({
        productsTested: 6000,
        invoicesTested: 60000,
        invoiceItemsTested: 180000,
        indexedSearchMs: searchMs,
        totalSetupMs: totalElapsedMs,
        integrityOk: integrity?.[0]?.integrity_check === 'ok',
        passedSub200MsTarget: searchMs < 200,
      });
    } finally {
      benchDb.close();
      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(`${benchPath}${suffix}`, { force: true });
      }
    }
  });

  return router;
}
