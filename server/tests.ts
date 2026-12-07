import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openConfiguredDb, runMigrations, setSetting, ADMIN_PERMISSIONS } from './db.ts';
import { hashPassword, verifyPassword } from './auth.ts';
import {
  createPurchaseInvoiceTx,
  createSalesInvoiceTx,
  generateNextWithdrawalVoucher,
  getCashboxBalances,
  getEffectiveExchangeRate,
  recordDebtPaymentTx,
  voidSalesInvoiceTx,
} from './accounting.ts';
import { syncSystemNotifications } from './alerts.ts';
import { createFullBackup, validateBackupFolder } from './backup.ts';

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamo-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = openConfiguredDb(dbPath);

  try {
    runMigrations(db);
    console.log('1. Migrations & WAL mode check...');
    const journalMode = db.pragma('journal_mode', { simple: true });
    assert.equal(journalMode, 'wal');

    console.log('2. Password hashing & verification (scrypt)...');
    const { hash, salt } = hashPassword('MamoStrong#2026');
    assert.equal(verifyPassword('MamoStrong#2026', hash, salt), true);
    assert.equal(verifyPassword('WrongPass', hash, salt), false);

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, full_name, job_title, role_id, password_hash, password_salt, permissions_json, is_active, is_primary_admin, created_at)
       VALUES (1, 'admin', 'أحمد نوار المامو', 'مدير النظام', 1, ?, ?, ?, 1, 1, ?)`
    ).run(hash, salt, JSON.stringify(ADMIN_PERMISSIONS), nowIso);

    // Seed initial cashbox capital so purchases can be paid
    db.prepare(
      `INSERT INTO cash_transactions (tx_date, tx_type, payment_method, amount_syp_minor, direction, balance_after_syp_minor, description, user_id, user_name, is_voided, created_at)
       VALUES ('2026-12-06', 'manual_in', 'cash', 100000000, 'in', 100000000, 'رأس مال افتتاحي', 1, 'أحمد نوار المامو', 0, ?)`
    ).run(nowIso);

    // Set daily exchange rate
    db.prepare(
      `INSERT INTO exchange_rates (rate_date, usd_to_syp, notes, updated_by, created_at)
       VALUES ('2026-12-06', 15000, 'سعر يومي', 'أحمد نوار المامو', ?)`
    ).run(nowIso);

    console.log('3. Category, Product & Purchase Weighted Avg Cost test...');
    db.prepare(`INSERT INTO categories (id, name, default_price_minor, currency, created_at) VALUES (1, 'أدوات يدوية', 100000, 'SYP', ?)`).run(nowIso);
    db.prepare(
      `INSERT INTO products (id, name, code, category_id, unit, stock_qty, min_stock_alert, currency, buy_price_minor, sell_price_minor, cost_avg_minor, cost_avg_syp_minor, is_deleted, created_at, updated_at)
       VALUES (1, 'مطرقة حدادة', 'HW-100', 1, 'قطعة', 0, 3, 'SYP', 500000, 800000, 500000, 500000, 0, ?, ?)`
    ).run(nowIso, nowIso);
    db.prepare(`INSERT INTO suppliers (id, name, created_at) VALUES (1, 'شركة العز', ?)`).run(nowIso);
    db.prepare(`INSERT INTO customers (id, name, created_at) VALUES (1, 'ورشة النور', ?)`).run(nowIso);

    // Purchase 10 units at 5,000 SYP each (500,000 minor)
    createPurchaseInvoiceTx(db, {
      supplierId: 1,
      items: [{ productId: 1, qty: 10, unitCostMinor: 500000, currency: 'SYP' }],
      discountSypMinor: 0,
      taxSypMinor: 0,
      paidSypMinor: 5000000,
      paymentMethod: 'cash',
      invoiceDate: '2026-12-06',
      userId: 1,
      userName: 'أحمد نوار المامو',
    });

    const prodAfterBuy = db.prepare('SELECT stock_qty, cost_avg_syp_minor FROM products WHERE id = 1').get() as {
      stock_qty: number;
      cost_avg_syp_minor: number;
    };
    assert.equal(prodAfterBuy.stock_qty, 10);
    assert.equal(prodAfterBuy.cost_avg_syp_minor, 500000);

    console.log('4. Credit Sale Guard & Realized-Only Profit check...');
    assert.throws(
      () =>
        createSalesInvoiceTx(db, {
          customerId: null,
          items: [{ productId: 1, qty: 8 }],
          discountSypMinor: 0,
          taxSypMinor: 0,
          paidSypMinor: 0,
          paymentMethod: 'credit',
          invoiceDate: '2026-12-06',
          userId: 1,
          userName: 'أحمد نوار المامو',
        }),
      /CUSTOMER_REQUIRED_FOR_CREDIT/
    );

    // Partial sale: 8 units * 8,000 SYP = 64,000 SYP (cost 40,000, total profit 24,000).
    // Paid 50% (32,000 SYP) -> realized profit MUST be 50% (12,000 SYP), NOT 24,000!
    const sale = createSalesInvoiceTx(db, {
      customerId: 1,
      items: [{ productId: 1, qty: 8 }],
      discountSypMinor: 0,
      taxSypMinor: 0,
      paidSypMinor: 3200000,
      paymentMethod: 'partial',
      invoiceDate: '2026-12-06',
      userId: 1,
      userName: 'أحمد نوار المامو',
    });

    const invRow = db
      .prepare('SELECT total_profit_syp_minor, realized_profit_syp_minor, remaining_syp_minor FROM sales_invoices WHERE id = ?')
      .get(sale.invoiceId) as {
      total_profit_syp_minor: number;
      realized_profit_syp_minor: number;
      remaining_syp_minor: number;
    };
    assert.equal(invRow.total_profit_syp_minor, 2400000);
    assert.equal(invRow.realized_profit_syp_minor, 1200000);
    assert.equal(invRow.remaining_syp_minor, 3200000);

    // Check low-stock notification triggered (remaining stock = 2 <= min_stock_alert 3)
    syncSystemNotifications(db);
    const lowStockNotif = db.prepare("SELECT * FROM notifications WHERE type = 'low_stock'").get();
    assert.ok(lowStockNotif, 'Low-stock notification should be triggered when qty <= min_stock_alert');

    console.log('5. Installment Debt Payment Realizes Remaining Profit...');
    recordDebtPaymentTx(db, {
      partyType: 'customer',
      partyId: 1,
      amountSypMinor: 3200000,
      paymentDate: '2026-12-06',
      paymentMethod: 'cash',
      userId: 1,
      userName: 'أحمد نوار المامو',
    });

    const invAfterPay = db
      .prepare('SELECT realized_profit_syp_minor, remaining_syp_minor, payment_status FROM sales_invoices WHERE id = ?')
      .get(sale.invoiceId) as {
      realized_profit_syp_minor: number;
      remaining_syp_minor: number;
      payment_status: string;
    };
    assert.equal(invAfterPay.realized_profit_syp_minor, 2400000);
    assert.equal(invAfterPay.remaining_syp_minor, 0);
    assert.equal(invAfterPay.payment_status, 'paid');

    console.log('6. Void Sales Invoice Reversal check...');
    voidSalesInvoiceTx(db, sale.invoiceId, 'اختبار الإلغاء', 1, 'أحمد نوار المامو');
    const prodAfterVoid = db.prepare('SELECT stock_qty FROM products WHERE id = 1').get() as { stock_qty: number };
    assert.equal(prodAfterVoid.stock_qty, 10);

    const cashBalances = getCashboxBalances(db);
    assert.equal(cashBalances.cashSypMinor, 95000000); // 1,000,000 - 50,000 purchase

    console.log('7. Strict same-day exchange rate isolation & withdrawal voucher check...');
    // Day 2 rate changes to 16,500 SYP while Day 1 remains 15,000 SYP
    db.prepare(
      `INSERT INTO exchange_rates (rate_date, usd_to_syp, notes, updated_by, created_at)
       VALUES ('2026-12-07', 16500, 'تعديل اليوم التالي', 'أحمد نوار المامو', ?)`
    ).run(nowIso);

    // Day 1 query must still resolve strictly to Day 1 rate (15,000), NEVER Day 2's 16,500
    assert.equal(getEffectiveExchangeRate(db, '2026-12-06').rate, 15000);
    assert.equal(getEffectiveExchangeRate(db, '2026-12-07').rate, 16500);

    // USD product priced at $10 buy / $15 sell
    db.prepare(
      `INSERT INTO products (id, name, code, barcode, category_id, unit, stock_qty, min_stock_alert, currency, buy_price_minor, sell_price_minor, cost_avg_minor, cost_avg_syp_minor, is_deleted, created_at, updated_at)
       VALUES (2, 'قاطع كهربائي', 'EL-200', '6291000002001', 1, 'قطعة', 10, 2, 'USD', 1000, 1500, 1000, 15000000, 0, ?, ?)`
    ).run(nowIso, nowIso);

    const day1Sale = createSalesInvoiceTx(db, {
      customerId: null,
      items: [{ productId: 2, qty: 1 }],
      discountSypMinor: 0,
      taxSypMinor: 0,
      paidSypMinor: 22500000, // 15 USD * 15,000
      paymentMethod: 'cash',
      invoiceDate: '2026-12-06',
      userId: 1,
      userName: 'أحمد نوار المامو',
    });
    const day2Sale = createSalesInvoiceTx(db, {
      customerId: null,
      items: [{ productId: 2, qty: 1 }],
      discountSypMinor: 0,
      taxSypMinor: 0,
      paidSypMinor: 24750000, // 15 USD * 16,500
      paymentMethod: 'cash',
      invoiceDate: '2026-12-07',
      userId: 1,
      userName: 'أحمد نوار المامو',
    });

    const day1Row = db.prepare('SELECT exchange_rate_used, total_syp_minor FROM sales_invoices WHERE id = ?').get(day1Sale.invoiceId) as {
      exchange_rate_used: number;
      total_syp_minor: number;
    };
    const day2Row = db.prepare('SELECT exchange_rate_used, total_syp_minor FROM sales_invoices WHERE id = ?').get(day2Sale.invoiceId) as {
      exchange_rate_used: number;
      total_syp_minor: number;
    };
    assert.equal(day1Row.exchange_rate_used, 15000);
    assert.equal(day1Row.total_syp_minor, 22500000);
    assert.equal(day2Row.exchange_rate_used, 16500);
    assert.equal(day2Row.total_syp_minor, 24750000);

    // Check category barcode column and sequential withdrawal voucher
    db.prepare(`UPDATE categories SET barcode = 'CAT-HAND-01' WHERE id = 1`).run();
    const catRow = db.prepare(`SELECT barcode FROM categories WHERE id = 1`).get() as { barcode: string };
    assert.equal(catRow.barcode, 'CAT-HAND-01');

    const v1 = generateNextWithdrawalVoucher(db);
    assert.ok(v1.startsWith('WDR-'));

    console.log('8. SQLite integrity_check...');
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    assert.equal(integrity[0].integrity_check, 'ok');

    console.log('9. Custom local backup directory & encrypted mirroring check...');
    const customBackupDir = path.join(tmpDir, 'custom-vault');
    const dirCheck = validateBackupFolder(customBackupDir);
    assert.equal(dirCheck.ok, true);
    assert.equal(dirCheck.writable, true);
    setSetting(db, 'custom_backup_dir', dirCheck.resolvedPath);
    const bakResult = await createFullBackup(db, {
      password: 'VaultPassword#2026',
      backupType: 'auto',
      userName: 'أحمد نوار المامو',
      notes: 'اختبار النسخ المحلي',
    });
    assert.equal(bakResult.isEncrypted, true);
    assert.ok(bakResult.mirroredPath && fs.existsSync(bakResult.mirroredPath));
    assert.ok(fs.existsSync(path.join(customBackupDir, 'mamo_hardware_latest.db')));

    console.log('ALL AUTOMATED TESTS PASSED SUCCESSFULLY!');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
