import type Database from 'better-sqlite3';
import { getSetting, getTodayDateStr } from './db.ts';

export function syncSystemNotifications(db: Database.Database) {
  const nowIso = new Date().toISOString();
  const today = getTodayDateStr();
  const debtAlertDays = Math.max(1, Number(getSetting(db, 'debt_alert_days', '10')) || 10);

  const upsertNotif = db.prepare(`
    INSERT INTO notifications (type, unique_key, severity, title, message, target_route, target_id, is_read, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(unique_key) DO UPDATE SET
      severity = excluded.severity,
      title = excluded.title,
      message = excluded.message,
      target_route = excluded.target_route,
      target_id = excluded.target_id,
      updated_at = excluded.updated_at
  `);

  const runSync = db.transaction(() => {
    // 1. Daily exchange rate check
    const todayRate = db
      .prepare('SELECT id, usd_to_syp FROM exchange_rates WHERE rate_date = ?')
      .get(today) as { id: number; usd_to_syp: number } | undefined;

    if (!todayRate) {
      upsertNotif.run(
        'exchange_rate',
        `exchange_rate:${today}`,
        'warning',
        'تحديث سعر الصرف اليومي',
        `لم يتم تحديث سعر صرف الدولار مقابل الليرة السورية لتاريخ اليوم (${today}). يرجى تحديد السعر لتفادي خلط التسعير.`,
        'categories',
        null,
        nowIso,
        nowIso
      );
    } else {
      db.prepare(`DELETE FROM notifications WHERE unique_key = ?`).run(`exchange_rate:${today}`);
    }

    // Remove stale exchange rate notifications from past days
    db.prepare(`DELETE FROM notifications WHERE type = 'exchange_rate' AND unique_key != ?`).run(
      `exchange_rate:${today}`
    );

    // 2. Low-stock per-product threshold alerts
    const lowStockProducts = db
      .prepare(
        `SELECT id, name, code, stock_qty, min_stock_alert, unit
         FROM products
         WHERE is_deleted = 0 AND stock_qty <= min_stock_alert
         ORDER BY stock_qty ASC
         LIMIT 200`
      )
      .all() as Array<{
      id: number;
      name: string;
      code: string;
      stock_qty: number;
      min_stock_alert: number;
      unit: string;
    }>;

    const activeLowStockKeys = new Set<string>();
    for (const p of lowStockProducts) {
      const key = `low_stock:${p.id}`;
      activeLowStockKeys.add(key);
      upsertNotif.run(
        'low_stock',
        key,
        'critical',
        `نقص مخزون: ${p.name}`,
        `الكمية الحالية (${p.stock_qty} ${p.unit}) وصلت أو قلّت عن حد الإنذار (${p.min_stock_alert} ${p.unit}) — الكود: ${p.code}`,
        'products',
        p.id,
        nowIso,
        nowIso
      );
    }

    const existingLowStock = db
      .prepare(`SELECT unique_key FROM notifications WHERE type = 'low_stock'`)
      .all() as Array<{ unique_key: string }>;
    const delStmt = db.prepare(`DELETE FROM notifications WHERE unique_key = ?`);
    for (const row of existingLowStock) {
      if (!activeLowStockKeys.has(row.unique_key)) {
        delStmt.run(row.unique_key);
      }
    }

    // 3. Overdue customer debts beyond configured debt_alert_days
    const overdueCustomerDebts = db
      .prepare(
        `SELECT d.id, d.party_id, d.invoice_number, d.remaining_syp_minor, d.created_at, d.due_date,
                c.name as customer_name, c.phone as customer_phone,
                CAST(julianday(?) - julianday(substr(d.created_at, 1, 10)) AS INTEGER) as age_days
         FROM debts d
         JOIN customers c ON d.party_id = c.id
         WHERE d.party_type = 'customer'
           AND d.status IN ('open', 'partial')
           AND d.remaining_syp_minor > 0
           AND CAST(julianday(?) - julianday(substr(d.created_at, 1, 10)) AS INTEGER) >= ?`
      )
      .all(today, today, debtAlertDays) as Array<{
      id: number;
      party_id: number;
      invoice_number: string;
      remaining_syp_minor: number;
      customer_name: string;
      customer_phone: string;
      age_days: number;
    }>;

    const activeDebtKeys = new Set<string>();
    for (const d of overdueCustomerDebts) {
      const key = `overdue_debt:${d.id}`;
      activeDebtKeys.add(key);
      const amtSyp = Math.round(d.remaining_syp_minor / 100).toLocaleString('en-US');
      upsertNotif.run(
        'overdue_debt',
        key,
        'critical',
        `تأخر سداد عميل: ${d.customer_name}`,
        `الزبون ${d.customer_name} لم يسدد فاتورة ${d.invoice_number} منذ ${d.age_days} يوم (المتبقي: ${amtSyp} ل.س)`,
        'debts',
        d.id,
        nowIso,
        nowIso
      );
    }

    const existingDebtNotifs = db
      .prepare(`SELECT unique_key FROM notifications WHERE type = 'overdue_debt'`)
      .all() as Array<{ unique_key: string }>;
    for (const row of existingDebtNotifs) {
      if (!activeDebtKeys.has(row.unique_key)) {
        delStmt.run(row.unique_key);
      }
    }

    // 4. Overdue supplier debts beyond due_date
    const overdueSupplierDebts = db
      .prepare(
        `SELECT d.id, d.party_id, d.invoice_number, d.remaining_syp_minor, d.due_date,
                s.name as supplier_name,
                CAST(julianday(?) - julianday(d.due_date) AS INTEGER) as delay_days
         FROM debts d
         JOIN suppliers s ON d.party_id = s.id
         WHERE d.party_type = 'supplier'
           AND d.status IN ('open', 'partial')
           AND d.remaining_syp_minor > 0
           AND d.due_date < ?`
      )
      .all(today, today) as Array<{
      id: number;
      party_id: number;
      invoice_number: string;
      remaining_syp_minor: number;
      supplier_name: string;
      delay_days: number;
    }>;

    const activeSupKeys = new Set<string>();
    for (const d of overdueSupplierDebts) {
      const key = `supplier_overdue:${d.id}`;
      activeSupKeys.add(key);
      const amtSyp = Math.round(d.remaining_syp_minor / 100).toLocaleString('en-US');
      upsertNotif.run(
        'supplier_overdue',
        key,
        'warning',
        `مستحق مورد متأخر: ${d.supplier_name}`,
        `فاتورة المشتريات ${d.invoice_number} متأخرة ${d.delay_days} يوم (المتبقي: ${amtSyp} ل.س)`,
        'suppliers',
        d.party_id,
        nowIso,
        nowIso
      );
    }

    const existingSupNotifs = db
      .prepare(`SELECT unique_key FROM notifications WHERE type = 'supplier_overdue'`)
      .all() as Array<{ unique_key: string }>;
    for (const row of existingSupNotifs) {
      if (!activeSupKeys.has(row.unique_key)) {
        delStmt.run(row.unique_key);
      }
    }
  });

  runSync();
}
