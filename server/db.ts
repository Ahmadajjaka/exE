import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

export function resolveDataDir(): string {
  const customDir = process.env.MAMO_DATA_DIR;
  if (customDir && customDir.trim().length > 0) {
    return path.resolve(customDir.trim());
  }
  return path.resolve(process.cwd(), 'data');
}

export const DATA_DIR = resolveDataDir();
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const PRODUCTS_UPLOAD_DIR = path.join(UPLOADS_DIR, 'products');
export const RECEIPTS_UPLOAD_DIR = path.join(UPLOADS_DIR, 'receipts');
export const LOGO_UPLOAD_DIR = path.join(UPLOADS_DIR, 'logo');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'mamo_hardware.db');

export function ensureDirectories() {
  for (const dir of [
    DATA_DIR,
    UPLOADS_DIR,
    PRODUCTS_UPLOAD_DIR,
    RECEIPTS_UPLOAD_DIR,
    LOGO_UPLOAD_DIR,
    BACKUPS_DIR,
  ]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!dbInstance) {
    ensureDirectories();
    dbInstance = openConfiguredDb(DB_PATH);
    runMigrations(dbInstance);
  }
  return dbInstance;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function reopenDb() {
  closeDb();
  return getDb();
}

export function openConfiguredDb(filePath: string): Database.Database {
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -64000');
  db.pragma('temp_store = MEMORY');
  return db;
}

export const DEFAULT_PERMISSIONS = {
  products: true,
  categories: true,
  sales: true,
  purchases: true,
  customers: true,
  suppliers: true,
  debts: true,
  expenses: true,
  withdrawals: false,
  cashbox: true,
  reports: false,
  users: false,
  backup: false,
  settings: false,
  void_invoices: false,
  hide_prices_in_print: false,
};

export const ADMIN_PERMISSIONS = {
  products: true,
  categories: true,
  sales: true,
  purchases: true,
  customers: true,
  suppliers: true,
  debts: true,
  expenses: true,
  withdrawals: true,
  cashbox: true,
  reports: true,
  users: true,
  backup: true,
  settings: true,
  void_invoices: true,
  hide_prices_in_print: false,
};

export function runMigrations(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = db
    .prepare('SELECT version FROM migrations ORDER BY version DESC LIMIT 1')
    .get() as { version: number } | undefined;

  const currentVersion = applied ? applied.version : 0;

  if (currentVersion < 1) {
    const migrateV1 = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS roles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          label_ar TEXT NOT NULL,
          is_system INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS permissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT NOT NULL UNIQUE,
          label_ar TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          job_title TEXT NOT NULL DEFAULT 'موظف مبيعات',
          role_id INTEGER NOT NULL REFERENCES roles(id),
          password_hash TEXT NOT NULL,
          password_salt TEXT NOT NULL,
          pin_hash TEXT,
          permissions_json TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          is_primary_admin INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          last_login_at TEXT
        );

        CREATE TABLE IF NOT EXISTS exchange_rates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rate_date TEXT NOT NULL UNIQUE,
          usd_to_syp INTEGER NOT NULL,
          notes TEXT DEFAULT '',
          updated_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          default_price_minor INTEGER NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'SYP' CHECK (currency IN ('SYP', 'USD')),
          description TEXT DEFAULT '',
          is_deleted INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          code TEXT NOT NULL UNIQUE,
          barcode TEXT DEFAULT '',
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          unit TEXT NOT NULL DEFAULT 'قطعة',
          stock_qty REAL NOT NULL DEFAULT 0,
          min_stock_alert REAL NOT NULL DEFAULT 2,
          currency TEXT NOT NULL DEFAULT 'SYP' CHECK (currency IN ('SYP', 'USD')),
          buy_price_minor INTEGER NOT NULL DEFAULT 0,
          sell_price_minor INTEGER NOT NULL DEFAULT 0,
          cost_avg_minor INTEGER NOT NULL DEFAULT 0,
          cost_avg_syp_minor INTEGER NOT NULL DEFAULT 0,
          description TEXT DEFAULT '',
          manufacturer TEXT DEFAULT '',
          image_path TEXT DEFAULT '',
          thumb_path TEXT DEFAULT '',
          is_deleted INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS customers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          phone TEXT DEFAULT '',
          address TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS suppliers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          phone TEXT DEFAULT '',
          address TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sales_invoices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_number TEXT NOT NULL UNIQUE,
          invoice_date TEXT NOT NULL,
          invoice_time TEXT NOT NULL,
          customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
          customer_name TEXT DEFAULT 'عميل نقدي',
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          exchange_rate_used INTEGER NOT NULL,
          subtotal_syp_minor INTEGER NOT NULL,
          discount_syp_minor INTEGER NOT NULL DEFAULT 0,
          tax_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_syp_minor INTEGER NOT NULL,
          total_cost_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_profit_syp_minor INTEGER NOT NULL DEFAULT 0,
          paid_syp_minor INTEGER NOT NULL DEFAULT 0,
          remaining_syp_minor INTEGER NOT NULL DEFAULT 0,
          realized_profit_syp_minor INTEGER NOT NULL DEFAULT 0,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank', 'partial', 'credit')),
          payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'partial', 'credit')),
          notes TEXT DEFAULT '',
          is_voided INTEGER NOT NULL DEFAULT 0,
          voided_at TEXT,
          voided_by TEXT,
          void_reason TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sales_invoice_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
          product_name TEXT NOT NULL,
          product_code TEXT NOT NULL,
          category_name TEXT DEFAULT '',
          unit TEXT NOT NULL,
          qty REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          unit_price_minor INTEGER NOT NULL,
          unit_price_syp_minor INTEGER NOT NULL,
          cost_unit_syp_minor INTEGER NOT NULL,
          discount_syp_minor INTEGER NOT NULL DEFAULT 0,
          line_total_syp_minor INTEGER NOT NULL,
          line_profit_syp_minor INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS purchase_invoices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_number TEXT NOT NULL UNIQUE,
          supplier_invoice_no TEXT DEFAULT '',
          invoice_date TEXT NOT NULL,
          invoice_time TEXT NOT NULL,
          supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
          supplier_name TEXT NOT NULL,
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          exchange_rate_used INTEGER NOT NULL,
          subtotal_syp_minor INTEGER NOT NULL,
          discount_syp_minor INTEGER NOT NULL DEFAULT 0,
          tax_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_syp_minor INTEGER NOT NULL,
          paid_syp_minor INTEGER NOT NULL DEFAULT 0,
          remaining_syp_minor INTEGER NOT NULL DEFAULT 0,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank', 'partial', 'credit')),
          payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'partial', 'credit')),
          notes TEXT DEFAULT '',
          is_voided INTEGER NOT NULL DEFAULT 0,
          voided_at TEXT,
          voided_by TEXT,
          void_reason TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS purchase_invoice_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
          product_name TEXT NOT NULL,
          product_code TEXT NOT NULL,
          unit TEXT NOT NULL,
          qty REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          unit_cost_minor INTEGER NOT NULL,
          unit_cost_syp_minor INTEGER NOT NULL,
          discount_syp_minor INTEGER NOT NULL DEFAULT 0,
          line_total_syp_minor INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS debts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
          party_id INTEGER NOT NULL,
          invoice_id INTEGER NOT NULL,
          invoice_number TEXT NOT NULL,
          original_syp_minor INTEGER NOT NULL,
          paid_syp_minor INTEGER NOT NULL DEFAULT 0,
          remaining_syp_minor INTEGER NOT NULL,
          due_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'settled', 'voided')),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS payments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
          party_id INTEGER NOT NULL,
          debt_id INTEGER REFERENCES debts(id) ON DELETE SET NULL,
          invoice_id INTEGER,
          payment_date TEXT NOT NULL,
          amount_syp_minor INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          amount_orig_minor INTEGER NOT NULL,
          exchange_rate_used INTEGER NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank')),
          realized_profit_syp_minor INTEGER NOT NULL DEFAULT 0,
          notes TEXT DEFAULT '',
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          is_voided INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS expense_categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          is_system INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS expenses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          category_name TEXT NOT NULL,
          amount_syp_minor INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          amount_orig_minor INTEGER NOT NULL,
          exchange_rate_used INTEGER NOT NULL,
          expense_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank')),
          receipt_path TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          is_voided INTEGER NOT NULL DEFAULT 0,
          void_reason TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS owner_withdrawals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner_name TEXT NOT NULL DEFAULT 'أحمد نوار المامو',
          amount_syp_minor INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'SYP',
          amount_orig_minor INTEGER NOT NULL,
          exchange_rate_used INTEGER NOT NULL,
          withdrawal_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank')),
          reason TEXT NOT NULL,
          notes TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'voided')),
          approved_by TEXT NOT NULL,
          user_id INTEGER NOT NULL REFERENCES users(id),
          is_voided INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS stock_movements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          movement_type TEXT NOT NULL,
          qty_delta REAL NOT NULL,
          qty_after REAL NOT NULL,
          unit_cost_syp_minor INTEGER NOT NULL DEFAULT 0,
          reference_type TEXT DEFAULT '',
          reference_id INTEGER,
          notes TEXT DEFAULT '',
          user_id INTEGER NOT NULL REFERENCES users(id),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cash_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tx_date TEXT NOT NULL,
          tx_type TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bank')),
          amount_syp_minor INTEGER NOT NULL,
          direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
          balance_after_syp_minor INTEGER NOT NULL DEFAULT 0,
          reference_type TEXT DEFAULT '',
          reference_id INTEGER,
          description TEXT NOT NULL,
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          is_voided INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cash_closings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          closing_date TEXT NOT NULL,
          expected_cash_syp_minor INTEGER NOT NULL,
          actual_cash_syp_minor INTEGER NOT NULL,
          diff_syp_minor INTEGER NOT NULL,
          expected_bank_syp_minor INTEGER NOT NULL,
          notes TEXT DEFAULT '',
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS stocktakes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          stocktake_date TEXT NOT NULL,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          system_qty REAL NOT NULL,
          counted_qty REAL NOT NULL,
          diff_qty REAL NOT NULL,
          notes TEXT DEFAULT '',
          user_id INTEGER NOT NULL REFERENCES users(id),
          user_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL,
          unique_key TEXT NOT NULL UNIQUE,
          severity TEXT NOT NULL DEFAULT 'warning',
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          target_route TEXT DEFAULT '',
          target_id INTEGER,
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          user_name TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id INTEGER,
          details TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS backup_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          filename TEXT NOT NULL,
          file_path TEXT NOT NULL,
          backup_type TEXT NOT NULL DEFAULT 'manual',
          is_encrypted INTEGER NOT NULL DEFAULT 0,
          file_size_bytes INTEGER NOT NULL DEFAULT 0,
          integrity_ok INTEGER NOT NULL DEFAULT 1,
          notes TEXT DEFAULT '',
          user_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS monthly_archives (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          archive_month TEXT NOT NULL UNIQUE,
          total_sales_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_purchases_syp_minor INTEGER NOT NULL DEFAULT 0,
          realized_profit_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_expenses_syp_minor INTEGER NOT NULL DEFAULT 0,
          total_withdrawals_syp_minor INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        -- Indexes for high performance with 6,000+ products and 60,000+ invoices
        CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
        CREATE INDEX IF NOT EXISTS idx_products_code ON products(code);
        CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id, is_deleted);
        CREATE INDEX IF NOT EXISTS idx_products_stock ON products(is_deleted, stock_qty, min_stock_alert);

        CREATE INDEX IF NOT EXISTS idx_sales_date ON sales_invoices(invoice_date, is_voided);
        CREATE INDEX IF NOT EXISTS idx_sales_number ON sales_invoices(invoice_number);
        CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales_invoices(customer_id, is_voided);
        CREATE INDEX IF NOT EXISTS idx_sales_status ON sales_invoices(payment_status, is_voided);
        CREATE INDEX IF NOT EXISTS idx_sales_items_invoice ON sales_invoice_items(invoice_id);
        CREATE INDEX IF NOT EXISTS idx_sales_items_product ON sales_invoice_items(product_id);

        CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchase_invoices(invoice_date, is_voided);
        CREATE INDEX IF NOT EXISTS idx_purchases_number ON purchase_invoices(invoice_number);
        CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchase_invoices(supplier_id, is_voided);
        CREATE INDEX IF NOT EXISTS idx_purchase_items_invoice ON purchase_invoice_items(invoice_id);

        CREATE INDEX IF NOT EXISTS idx_debts_party ON debts(party_type, party_id, status);
        CREATE INDEX IF NOT EXISTS idx_debts_due ON debts(status, due_date);
        CREATE INDEX IF NOT EXISTS idx_payments_party ON payments(party_type, party_id, payment_date);
        CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date, is_voided);
        CREATE INDEX IF NOT EXISTS idx_withdrawals_date ON owner_withdrawals(withdrawal_date, is_voided);
        CREATE INDEX IF NOT EXISTS idx_cash_tx_date ON cash_transactions(tx_date, payment_method, is_voided);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_prod ON stock_movements(product_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
      `);

      // Seed roles
      db.prepare(`INSERT OR IGNORE INTO roles (id, name, label_ar, is_system) VALUES (1, 'admin', 'المدير العام', 1)`).run();
      db.prepare(`INSERT OR IGNORE INTO roles (id, name, label_ar, is_system) VALUES (2, 'employee', 'موظف', 1)`).run();

      // Seed permission catalog
      const perms: Array<[string, string]> = [
        ['products', 'إدارة المنتجات والمخزون'],
        ['categories', 'إدارة التصنيفات وأسعار الصرف'],
        ['sales', 'إنشاء فواتير المبيعات'],
        ['purchases', 'إنشاء فواتير المشتريات'],
        ['customers', 'إدارة العملاء'],
        ['suppliers', 'إدارة الموردين'],
        ['debts', 'إدارة الديون وتحصيل الدفعات'],
        ['expenses', 'إدارة المصاريف'],
        ['withdrawals', 'سحوبات صاحب المتجر'],
        ['cashbox', 'الصندوق والحركات النقدية'],
        ['reports', 'التقارير المالية والأرباح'],
        ['users', 'إدارة المستخدمين والصلاحيات'],
        ['backup', 'النسخ الاحتياطي والاستعادة'],
        ['settings', 'إعدادات النظام'],
        ['void_invoices', 'إلغاء الفواتير المرحلة'],
      ];
      const insPerm = db.prepare(`INSERT OR IGNORE INTO permissions (key, label_ar) VALUES (?, ?)`);
      for (const [k, label] of perms) {
        insPerm.run(k, label);
      }

      // Seed default expense categories
      const expCats = ['إيجار', 'كهرباء', 'مياه', 'رواتب', 'نقل', 'صيانة', 'اتصالات', 'ضيافة', 'مصاريف أخرى'];
      const insExpCat = db.prepare(`INSERT OR IGNORE INTO expense_categories (name, is_system) VALUES (?, 1)`);
      for (const ec of expCats) {
        insExpCat.run(ec);
      }

      // Seed default settings
      const defaultSettings: Array<[string, string]> = [
        ['store_name', 'MAMO HARDWARE'],
        ['store_name_ar', 'متجر خردوات المامو'],
        ['manager_name', 'أحمد نوار المامو'],
        ['manager_name_en', 'AHMAD NAWAR AL MAMO'],
        ['store_subtitle', 'مواد بناء • أدوات كهربائية • أدوات يدوية • مستلزمات عامة'],
        ['store_phone', ''],
        ['store_address', ''],
        ['base_currency', 'SYP'],
        ['debt_alert_days', '10'],
        ['auto_lock_minutes', '15'],
        ['standby_splash_minutes', '5'],
        ['standby_require_password', '1'],
        ['auto_backup_enabled', '1'],
        ['auto_backup_interval_hours', '12'],
        ['auto_backup_last_at', ''],
        ['custom_backup_dir', ''],
        ['auto_backup_password', ''],
        ['printer_profiles_json', '[]'],
        ['default_printer_id', ''],
        ['theme_mode', 'dark'],
        ['print_font_size', '12'],
        ['print_margin_mm', '10'],
        ['tax_enabled', '0'],
        ['tax_percent', '0'],
        ['store_logo_path', ''],
        ['allow_negative_cashbox', '0'],
      ];
      const insSet = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
      for (const [k, v] of defaultSettings) {
        insSet.run(k, v);
      }

      db.prepare(`INSERT INTO migrations (version, name, applied_at) VALUES (1, 'initial_mamo_hardware_schema', ?)`).run(
        new Date().toISOString()
      );
    });

    migrateV1();
  }

  if (currentVersion < 2) {
    const migrateV2 = db.transaction(() => {
      const catCols = db.prepare(`PRAGMA table_info(categories)`).all() as Array<{ name: string }>;
      if (!catCols.some((c) => c.name === 'barcode')) {
        db.exec(`ALTER TABLE categories ADD COLUMN barcode TEXT DEFAULT '';`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_categories_barcode ON categories(barcode);`);

      db.exec(`
        CREATE TABLE IF NOT EXISTS exchange_rate_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rate_date TEXT NOT NULL,
          old_rate INTEGER,
          new_rate INTEGER NOT NULL,
          notes TEXT DEFAULT '',
          updated_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_exchange_rate_logs_date ON exchange_rate_logs(rate_date, id);
      `);

      const wCols = db.prepare(`PRAGMA table_info(owner_withdrawals)`).all() as Array<{ name: string }>;
      if (!wCols.some((c) => c.name === 'voucher_number')) {
        db.exec(`ALTER TABLE owner_withdrawals ADD COLUMN voucher_number TEXT DEFAULT '';`);
      }
      if (!wCols.some((c) => c.name === 'withdrawal_type')) {
        db.exec(`ALTER TABLE owner_withdrawals ADD COLUMN withdrawal_type TEXT NOT NULL DEFAULT 'owner';`);
      }
      if (!wCols.some((c) => c.name === 'employee_id')) {
        db.exec(`ALTER TABLE owner_withdrawals ADD COLUMN employee_id INTEGER REFERENCES users(id);`);
      }
      if (!wCols.some((c) => c.name === 'employee_name')) {
        db.exec(`ALTER TABLE owner_withdrawals ADD COLUMN employee_name TEXT DEFAULT '';`);
      }

      // Backfill sequential voucher numbers for any existing withdrawals
      const existingW = db
        .prepare(`SELECT id, withdrawal_date FROM owner_withdrawals WHERE voucher_number = '' OR voucher_number IS NULL ORDER BY id ASC`)
        .all() as Array<{ id: number; withdrawal_date: string }>;
      const updVoucher = db.prepare(`UPDATE owner_withdrawals SET voucher_number = ? WHERE id = ?`);
      for (const row of existingW) {
        const yr = (row.withdrawal_date || getTodayDateStr()).slice(0, 4);
        updVoucher.run(`WDR-${yr}-${String(row.id).padStart(5, '0')}`, row.id);
      }

      // Update categories permission label
      db.prepare(`UPDATE permissions SET label_ar = 'إدارة التصنيفات' WHERE key = 'categories'`).run();
      db.prepare(`UPDATE permissions SET label_ar = 'سحوبات المالك والموظفين' WHERE key = 'withdrawals'`).run();

      db.prepare(`INSERT INTO migrations (version, name, applied_at) VALUES (2, 'barcodes_rate_logs_employee_withdrawals', ?)`).run(
        new Date().toISOString()
      );
    });

    migrateV2();
  }

  if (currentVersion < 3) {
    const migrateV3 = db.transaction(() => {
      db.prepare(
        `INSERT INTO settings (key, value) VALUES ('theme_mode', 'dark')
         ON CONFLICT(key) DO UPDATE SET value = 'dark'`
      ).run();
      db.prepare(`INSERT INTO migrations (version, name, applied_at) VALUES (3, 'milky_way_night_theme_default', ?)`).run(
        new Date().toISOString()
      );
    });
    migrateV3();
  }
}

export function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getNowTimeStr(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

export function addDaysToDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getSetting(db: Database.Database, key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(db: Database.Database, key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value
  );
}

export function writeAuditLog(
  db: Database.Database,
  userId: number | null,
  userName: string,
  action: string,
  entityType: string,
  entityId: number | null,
  details: string
) {
  db.prepare(
    `INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, userName, action, entityType, entityId, details, new Date().toISOString());
}
