import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import {
  BACKUPS_DIR,
  DB_PATH,
  UPLOADS_DIR,
  closeDb,
  ensureDirectories,
  getSetting,
  openConfiguredDb,
  reopenDb,
  setSetting,
  writeAuditLog,
} from './db.ts';

interface BackupEnvelope {
  magic: 'MAMO_HARDWARE_BAK_V1';
  createdAt: string;
  encrypted: boolean;
  salt?: string;
  iv?: string;
  authTag?: string;
  sha256?: string;
  payloadBase64: string;
}

interface PlainArchiveBundle {
  dbBase64: string;
  uploads: Array<{ relativePath: string; dataBase64: string }>;
}

export function validateBackupFolder(rawDir: string): {
  ok: boolean;
  resolvedPath: string;
  writable: boolean;
  error?: string;
} {
  const trimmed = rawDir.trim();
  if (!trimmed) {
    return { ok: true, resolvedPath: '', writable: true };
  }
  const resolved = path.resolve(trimmed);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    const probeFile = path.join(resolved, `.mamo-write-probe-${Date.now()}.tmp`);
    fs.writeFileSync(probeFile, 'ok', 'utf8');
    fs.rmSync(probeFile, { force: true });
    return { ok: true, resolvedPath: resolved, writable: true };
  } catch (err) {
    return {
      ok: false,
      resolvedPath: resolved,
      writable: false,
      error: err instanceof Error ? err.message : 'تعذر الكتابة في المجلد المحدد.',
    };
  }
}

function collectUploadsRecursive(dir: string, base: string): Array<{ relativePath: string; dataBase64: string }> {
  const results: Array<{ relativePath: string; dataBase64: string }> = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectUploadsRecursive(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      results.push({
        relativePath: rel,
        dataBase64: fs.readFileSync(full).toString('base64'),
      });
    }
  }
  return results;
}

export async function createFullBackup(
  db: Database.Database,
  options: { password?: string; backupType: 'manual' | 'auto'; userName: string; notes?: string }
) {
  ensureDirectories();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tempDbPath = path.join(BACKUPS_DIR, `tmp-${timestamp}.db`);

  await db.backup(tempDbPath);

  // Verify integrity of the backup DB snapshot
  const checkDb = openConfiguredDb(tempDbPath);
  const integrityRow = checkDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
  checkDb.close();
  const integrityOk = integrityRow?.[0]?.integrity_check === 'ok';
  if (!integrityOk) {
    fs.rmSync(tempDbPath, { force: true });
    throw new Error('فشل التحقق من سلامة النسخة الاحتياطية لقاعدة البيانات.');
  }

  const dbBuffer = fs.readFileSync(tempDbPath);
  fs.rmSync(tempDbPath, { force: true });

  const bundle: PlainArchiveBundle = {
    dbBase64: dbBuffer.toString('base64'),
    uploads: collectUploadsRecursive(UPLOADS_DIR, UPLOADS_DIR),
  };
  const bundleJson = Buffer.from(JSON.stringify(bundle), 'utf8');
  const sha256 = crypto.createHash('sha256').update(bundleJson).digest('hex');

  let envelope: BackupEnvelope;
  const hasPassword = Boolean(options.password && options.password.trim().length > 0);

  if (hasPassword && options.password) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(options.password, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(bundleJson), cipher.final()]);
    const authTag = cipher.getAuthTag();
    envelope = {
      magic: 'MAMO_HARDWARE_BAK_V1',
      createdAt: new Date().toISOString(),
      encrypted: true,
      salt: salt.toString('hex'),
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      sha256,
      payloadBase64: encrypted.toString('base64'),
    };
  } else {
    envelope = {
      magic: 'MAMO_HARDWARE_BAK_V1',
      createdAt: new Date().toISOString(),
      encrypted: false,
      sha256,
      payloadBase64: bundleJson.toString('base64'),
    };
  }

  const filename = `mamo-backup-${timestamp}.mamobak`;
  const finalPath = path.join(BACKUPS_DIR, filename);
  const serializedEnvelope = JSON.stringify(envelope);
  fs.writeFileSync(finalPath, serializedEnvelope, 'utf8');
  const stats = fs.statSync(finalPath);

  // Mirror to custom local backup directory if configured and writable
  let mirroredPath = '';
  const customDir = getSetting(db, 'custom_backup_dir', '').trim();
  if (customDir) {
    const dirCheck = validateBackupFolder(customDir);
    if (dirCheck.ok && dirCheck.writable && dirCheck.resolvedPath) {
      const mirrorTarget = path.join(dirCheck.resolvedPath, filename);
      fs.writeFileSync(mirrorTarget, serializedEnvelope, 'utf8');
      // Also store latest raw SQLite mirror for emergency offline recovery
      const latestDbTarget = path.join(dirCheck.resolvedPath, 'mamo_hardware_latest.db');
      fs.writeFileSync(latestDbTarget, dbBuffer);
      mirroredPath = mirrorTarget;
    }
  }

  const nowIso = new Date().toISOString();
  setSetting(db, 'auto_backup_last_at', nowIso);

  const noteText = [options.notes || '', mirroredPath ? `محفوظ في المجلد المحلي: ${mirroredPath}` : '']
    .filter(Boolean)
    .join(' · ');

  db.prepare(
    `INSERT INTO backup_history (filename, file_path, backup_type, is_encrypted, file_size_bytes, integrity_ok, notes, user_name, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    filename,
    mirroredPath || finalPath,
    options.backupType,
    hasPassword ? 1 : 0,
    stats.size,
    noteText,
    options.userName,
    nowIso
  );

  return {
    filename,
    filePath: finalPath,
    mirroredPath,
    sha256,
    sizeBytes: stats.size,
    isEncrypted: hasPassword,
  };
}

export async function runAutoBackupIfDue(db: Database.Database, userName: string, force = false) {
  const enabled = getSetting(db, 'auto_backup_enabled', '1') === '1';
  if (!enabled && !force) {
    return { ran: false, reason: 'disabled' as const };
  }
  const intervalHours = Math.max(1, Number(getSetting(db, 'auto_backup_interval_hours', '12')) || 12);
  const lastAt = getSetting(db, 'auto_backup_last_at', '');
  if (!force && lastAt) {
    const elapsedMs = Date.now() - new Date(lastAt).getTime();
    if (!Number.isNaN(elapsedMs) && elapsedMs < intervalHours * 3600 * 1000) {
      return { ran: false, reason: 'not_due' as const };
    }
  }
  const autoPass = getSetting(db, 'auto_backup_password', '');
  const result = await createFullBackup(db, {
    password: autoPass || undefined,
    backupType: 'auto',
    userName,
    notes: 'نسخة احتياطية تلقائية محمية',
  });
  return { ran: true, result };
}

export async function createRawSqliteSnapshot(db: Database.Database): Promise<{ filename: string; filePath: string }> {
  ensureDirectories();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `mamo_hardware_${timestamp}.db`;
  const outPath = path.join(BACKUPS_DIR, filename);
  await db.backup(outPath);
  return { filename, filePath: outPath };
}

export function restoreFromBackupBuffer(
  buffer: Buffer,
  password: string | undefined,
  actorUserId: number,
  actorUserName: string
) {
  ensureDirectories();
  const isRawSqlite = buffer.subarray(0, 15).toString('utf8') === 'SQLite format 3';
  const tempDbPath = path.join(BACKUPS_DIR, `restore-verify-${Date.now()}.db`);
  let uploadsToRestore: Array<{ relativePath: string; dataBase64: string }> = [];

  if (isRawSqlite) {
    fs.writeFileSync(tempDbPath, buffer);
  } else {
    let envelope: BackupEnvelope;
    try {
      envelope = JSON.parse(buffer.toString('utf8')) as BackupEnvelope;
    } catch {
      throw new Error('صيغة ملف النسخة الاحتياطية غير صالحة.');
    }
    if (envelope.magic !== 'MAMO_HARDWARE_BAK_V1') {
      throw new Error('ملف النسخة الاحتياطية لا يتبع تنسيق MAMO HARDWARE المعتمد.');
    }

    let plainBuf: Buffer;
    if (envelope.encrypted) {
      if (!password || !envelope.salt || !envelope.iv || !envelope.authTag) {
        throw new Error('PASSWORD_REQUIRED');
      }
      try {
        const key = crypto.scryptSync(password, Buffer.from(envelope.salt, 'hex'), 32);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'hex'));
        decipher.setAuthTag(Buffer.from(envelope.authTag, 'hex'));
        plainBuf = Buffer.concat([
          decipher.update(Buffer.from(envelope.payloadBase64, 'base64')),
          decipher.final(),
        ]);
      } catch {
        throw new Error('كلمة مرور فك التشفير غير صحيحة أو الملف تالف.');
      }
    } else {
      plainBuf = Buffer.from(envelope.payloadBase64, 'base64');
    }

    const bundle = JSON.parse(plainBuf.toString('utf8')) as PlainArchiveBundle;
    fs.writeFileSync(tempDbPath, Buffer.from(bundle.dbBase64, 'base64'));
    uploadsToRestore = bundle.uploads || [];
  }

  // Verify SQLite integrity before swapping!
  try {
    const verifyDb = openConfiguredDb(tempDbPath);
    const check = verifyDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const hasUsers = verifyDb
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='users'`)
      .get();
    verifyDb.close();
    if (check?.[0]?.integrity_check !== 'ok' || !hasUsers) {
      throw new Error('ملف قاعدة البيانات تالف أو لا يحتوي على جداول النظام.');
    }
  } catch (err) {
    fs.rmSync(tempDbPath, { force: true });
    throw err instanceof Error ? err : new Error('فشل التحقق من سلامة النسخة.');
  }

  // Close current active DB, replace DB and WAL files cleanly, reopen
  closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${DB_PATH}${suffix}`;
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  }
  fs.copyFileSync(tempDbPath, DB_PATH);
  fs.rmSync(tempDbPath, { force: true });

  // Restore local uploads safely with path confinement
  for (const u of uploadsToRestore) {
    const cleanRel = u.relativePath.replace(/^\/+/, '');
    const dest = path.resolve(UPLOADS_DIR, cleanRel);
    if (!dest.startsWith(UPLOADS_DIR + path.sep)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(u.dataBase64, 'base64'));
  }

  const nextDb = reopenDb();
  writeAuditLog(
    nextDb,
    actorUserId,
    actorUserName,
    'restore_backup',
    'database',
    null,
    'استعادة النسخة الاحتياطية بنجاح بعد فحص السلامة'
  );
  return nextDb;
}

export function wipeOperationalDataKeepLogins(
  db: Database.Database,
  adminUserId: number,
  adminUserName: string
) {
  const tx = db.transaction(() => {
    const tablesToClear = [
      'sales_invoice_items',
      'sales_invoices',
      'purchase_invoice_items',
      'purchase_invoices',
      'payments',
      'debts',
      'expenses',
      'owner_withdrawals',
      'stock_movements',
      'cash_transactions',
      'cash_closings',
      'stocktakes',
      'products',
      'categories',
      'customers',
      'suppliers',
      'exchange_rate_logs',
      'exchange_rates',
      'notifications',
      'monthly_archives',
    ];
    for (const table of tablesToClear) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    writeAuditLog(
      db,
      adminUserId,
      adminUserName,
      'wipe_operational_data',
      'database',
      null,
      'تم مسح كافة البيانات التشغيلية والفواتير والتصنيفات والمخزون مع الإبقاء على بيانات تسجيل الدخول'
    );
  });
  tx();
}
