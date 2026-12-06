import type Database from 'better-sqlite3';
import { getNowTimeStr, getSetting, getTodayDateStr, addDaysToDate, writeAuditLog } from './db.ts';
import { syncSystemNotifications } from './alerts.ts';

export function getEffectiveExchangeRate(db: Database.Database, dateStr: string): { rate: number; isTodayUpdated: boolean } {
  const exact = db
    .prepare('SELECT usd_to_syp FROM exchange_rates WHERE rate_date = ?')
    .get(dateStr) as { usd_to_syp: number } | undefined;
  if (exact) {
    return { rate: exact.usd_to_syp, isTodayUpdated: true };
  }
  const latestPrior = db
    .prepare('SELECT usd_to_syp FROM exchange_rates WHERE rate_date <= ? ORDER BY rate_date DESC LIMIT 1')
    .get(dateStr) as { usd_to_syp: number } | undefined;
  if (latestPrior) {
    return { rate: latestPrior.usd_to_syp, isTodayUpdated: false };
  }
  const earliest = db
    .prepare('SELECT usd_to_syp FROM exchange_rates ORDER BY rate_date ASC LIMIT 1')
    .get() as { usd_to_syp: number } | undefined;
  return { rate: earliest ? earliest.usd_to_syp : 15000, isTodayUpdated: false };
}

export function toSypMinor(amountMinor: number, currency: 'SYP' | 'USD', usdToSyp: number): number {
  if (currency === 'SYP') return Math.round(amountMinor);
  return Math.round(amountMinor * usdToSyp);
}

export function getCashboxBalances(db: Database.Database): { cashSypMinor: number; bankSypMinor: number; totalSypMinor: number } {
  const rows = db
    .prepare(
      `SELECT payment_method,
              COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_syp_minor ELSE -amount_syp_minor END), 0) as balance
       FROM cash_transactions
       WHERE is_voided = 0
       GROUP BY payment_method`
    )
    .all() as Array<{ payment_method: 'cash' | 'bank'; balance: number }>;

  let cashSypMinor = 0;
  let bankSypMinor = 0;
  for (const r of rows) {
    if (r.payment_method === 'cash') cashSypMinor = r.balance;
    if (r.payment_method === 'bank') bankSypMinor = r.balance;
  }
  return {
    cashSypMinor,
    bankSypMinor,
    totalSypMinor: cashSypMinor + bankSypMinor,
  };
}

export function recordCashTransaction(
  db: Database.Database,
  params: {
    txDate: string;
    txType: string;
    paymentMethod: 'cash' | 'bank';
    amountSypMinor: number;
    direction: 'in' | 'out';
    referenceType: string;
    referenceId: number | null;
    description: string;
    userId: number;
    userName: string;
    allowNegative?: boolean;
  }
) {
  if (params.amountSypMinor <= 0) return;
  const balances = getCashboxBalances(db);
  const currentMethodBalance = params.paymentMethod === 'cash' ? balances.cashSypMinor : balances.bankSypMinor;
  const nextBalance =
    params.direction === 'in'
      ? currentMethodBalance + params.amountSypMinor
      : currentMethodBalance - params.amountSypMinor;

  const allowNegSetting = getSetting(db, 'allow_negative_cashbox', '0') === '1';
  if (params.direction === 'out' && nextBalance < 0 && !params.allowNegative && !allowNegSetting) {
    throw new Error(
      `رصيد ${params.paymentMethod === 'cash' ? 'الصندوق النقدي' : 'التحويل البنكي'} غير كافٍ لإتمام هذه العملية.`
    );
  }

  db.prepare(
    `INSERT INTO cash_transactions
      (tx_date, tx_type, payment_method, amount_syp_minor, direction, balance_after_syp_minor, reference_type, reference_id, description, user_id, user_name, is_voided, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    params.txDate,
    params.txType,
    params.paymentMethod,
    params.amountSypMinor,
    params.direction,
    nextBalance,
    params.referenceType,
    params.referenceId,
    params.description,
    params.userId,
    params.userName,
    new Date().toISOString()
  );
}

export function generateNextInvoiceNumber(db: Database.Database, type: 'sales' | 'purchase'): string {
  const year = new Date().getFullYear();
  const prefix = type === 'sales' ? `INV-${year}-` : `PUR-${year}-`;
  const table = type === 'sales' ? 'sales_invoices' : 'purchase_invoices';
  const last = db
    .prepare(`SELECT invoice_number FROM ${table} WHERE invoice_number LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(`${prefix}%`) as { invoice_number: string } | undefined;

  let nextSeq = 1;
  if (last) {
    const parts = last.invoice_number.split('-');
    const parsed = parseInt(parts[parts.length - 1], 10);
    if (!Number.isNaN(parsed)) {
      nextSeq = parsed + 1;
    }
  }
  return `${prefix}${String(nextSeq).padStart(5, '0')}`;
}

export function generateNextWithdrawalVoucher(db: Database.Database): string {
  const year = new Date().getFullYear();
  const prefix = `WDR-${year}-`;
  const last = db
    .prepare(`SELECT voucher_number FROM owner_withdrawals WHERE voucher_number LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(`${prefix}%`) as { voucher_number: string } | undefined;

  let nextSeq = 1;
  if (last && last.voucher_number) {
    const parts = last.voucher_number.split('-');
    const parsed = parseInt(parts[parts.length - 1], 10);
    if (!Number.isNaN(parsed)) {
      nextSeq = parsed + 1;
    }
  }
  return `${prefix}${String(nextSeq).padStart(5, '0')}`;
}

export interface SalesInvoiceItemInput {
  productId: number;
  qty: number;
  unitPriceMinor?: number; // optional override in product currency or SYP
  unitPriceSypMinor?: number; // optional direct override in SYP minor
  discountSypMinor?: number;
}

export function createSalesInvoiceTx(
  db: Database.Database,
  input: {
    customerId: number | null;
    items: SalesInvoiceItemInput[];
    discountSypMinor: number;
    taxSypMinor: number;
    paidSypMinor: number;
    paymentMethod: 'cash' | 'bank' | 'partial' | 'credit';
    invoiceDate?: string;
    notes?: string;
    userId: number;
    userName: string;
  }
) {
  if (!input.items || input.items.length === 0) {
    throw new Error('لا يمكن حفظ فاتورة مبيعات فارغة دون أصناف.');
  }

  const invoiceDate = input.invoiceDate || getTodayDateStr();
  const invoiceTime = getNowTimeStr();
  const { rate: usdToSyp } = getEffectiveExchangeRate(db, invoiceDate);

  const tx = db.transaction(() => {
    let subtotalSypMinor = 0;
    let totalCostSypMinor = 0;

    const getProdStmt = db.prepare(
      `SELECT p.*, COALESCE(c.name, 'عام') as category_name
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.id = ? AND p.is_deleted = 0`
    );

    const resolvedItems: Array<{
      productId: number;
      productName: string;
      productCode: string;
      categoryName: string;
      unit: string;
      qty: number;
      currency: 'SYP' | 'USD';
      unitPriceMinor: number;
      unitPriceSypMinor: number;
      costUnitSypMinor: number;
      discountSypMinor: number;
      lineTotalSypMinor: number;
      lineProfitSypMinor: number;
      newQty: number;
    }> = [];

    for (const item of input.items) {
      if (!Number.isFinite(item.qty) || item.qty <= 0) {
        throw new Error('الكمية يجب أن تكون أكبر من صفر.');
      }
      const prod = getProdStmt.get(item.productId) as
        | {
            id: number;
            name: string;
            code: string;
            category_name: string;
            unit: string;
            stock_qty: number;
            currency: 'SYP' | 'USD';
            sell_price_minor: number;
            cost_avg_syp_minor: number;
            cost_avg_minor: number;
            buy_price_minor: number;
          }
        | undefined;

      if (!prod) {
        throw new Error('أحد الأصناف المحددة غير موجود أو محذوف.');
      }
      if (prod.stock_qty < item.qty) {
        throw new Error(`الكمية المتوفرة من الصنف "${prod.name}" (${prod.stock_qty}) غير كافية.`);
      }

      const unitPriceMinor = item.unitPriceMinor !== undefined ? Math.max(0, Math.round(item.unitPriceMinor)) : prod.sell_price_minor;
      const unitPriceSypMinor =
        item.unitPriceSypMinor !== undefined
          ? Math.max(0, Math.round(item.unitPriceSypMinor))
          : toSypMinor(unitPriceMinor, prod.currency, usdToSyp);

      // Determine moving weighted average cost in SYP
      const fallbackCostSyp = toSypMinor(prod.cost_avg_minor || prod.buy_price_minor, prod.currency, usdToSyp);
      const costUnitSypMinor = prod.cost_avg_syp_minor > 0 ? prod.cost_avg_syp_minor : fallbackCostSyp;

      const lineDiscount = Math.max(0, Math.round(item.discountSypMinor || 0));
      const grossLineSyp = Math.round(unitPriceSypMinor * item.qty);
      const lineTotalSypMinor = Math.max(0, grossLineSyp - lineDiscount);
      const lineCostSypMinor = Math.round(costUnitSypMinor * item.qty);
      const lineProfitSypMinor = lineTotalSypMinor - lineCostSypMinor;

      subtotalSypMinor += lineTotalSypMinor;
      totalCostSypMinor += lineCostSypMinor;

      resolvedItems.push({
        productId: prod.id,
        productName: prod.name,
        productCode: prod.code,
        categoryName: prod.category_name,
        unit: prod.unit,
        qty: item.qty,
        currency: prod.currency,
        unitPriceMinor,
        unitPriceSypMinor,
        costUnitSypMinor,
        discountSypMinor: lineDiscount,
        lineTotalSypMinor,
        lineProfitSypMinor,
        newQty: prod.stock_qty - item.qty,
      });
    }

    const invoiceDiscount = Math.max(0, Math.round(input.discountSypMinor || 0));
    const invoiceTax = Math.max(0, Math.round(input.taxSypMinor || 0));
    const totalSypMinor = Math.max(0, subtotalSypMinor - invoiceDiscount + invoiceTax);
    const totalProfitSypMinor = totalSypMinor - invoiceTax - totalCostSypMinor;

    let paidSypMinor = Math.max(0, Math.round(input.paidSypMinor || 0));
    if (input.paymentMethod === 'cash' || input.paymentMethod === 'bank') {
      if (paidSypMinor === 0 || paidSypMinor > totalSypMinor) {
        paidSypMinor = totalSypMinor;
      }
    } else if (input.paymentMethod === 'credit') {
      paidSypMinor = Math.min(paidSypMinor, totalSypMinor);
    } else {
      paidSypMinor = Math.min(paidSypMinor, totalSypMinor);
    }

    const remainingSypMinor = Math.max(0, totalSypMinor - paidSypMinor);

    // STRICT ACCOUNTING RULE: Unpaid debt is NEVER counted as realized profit!
    // Realized profit is strictly proportional to the actually collected portion.
    const realizedProfitSypMinor =
      totalSypMinor === 0
        ? 0
        : Math.round((totalProfitSypMinor * paidSypMinor) / totalSypMinor);

    // Mandatory Customer check for any credit/remaining amount
    let customerName = 'عميل نقدي';
    if (remainingSypMinor > 0 && !input.customerId) {
      throw new Error('CUSTOMER_REQUIRED_FOR_CREDIT');
    }
    if (input.customerId) {
      const cust = db
        .prepare('SELECT id, name FROM customers WHERE id = ? AND is_archived = 0')
        .get(input.customerId) as { id: number; name: string } | undefined;
      if (!cust) {
        throw new Error('العميل المحدد غير موجود.');
      }
      customerName = cust.name;
    }

    const paymentStatus: 'paid' | 'partial' | 'credit' =
      remainingSypMinor === 0 ? 'paid' : paidSypMinor > 0 ? 'partial' : 'credit';

    const invoiceNumber = generateNextInvoiceNumber(db, 'sales');
    const nowIso = new Date().toISOString();

    const invRes = db
      .prepare(
        `INSERT INTO sales_invoices (
          invoice_number, invoice_date, invoice_time, customer_id, customer_name,
          user_id, user_name, currency, exchange_rate_used,
          subtotal_syp_minor, discount_syp_minor, tax_syp_minor, total_syp_minor,
          total_cost_syp_minor, total_profit_syp_minor, paid_syp_minor, remaining_syp_minor,
          realized_profit_syp_minor, payment_method, payment_status, notes, is_voided, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SYP', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        invoiceNumber,
        invoiceDate,
        invoiceTime,
        input.customerId,
        customerName,
        input.userId,
        input.userName,
        usdToSyp,
        subtotalSypMinor,
        invoiceDiscount,
        invoiceTax,
        totalSypMinor,
        totalCostSypMinor,
        totalProfitSypMinor,
        paidSypMinor,
        remainingSypMinor,
        realizedProfitSypMinor,
        input.paymentMethod,
        paymentStatus,
        input.notes || '',
        nowIso
      );

    const invoiceId = Number(invRes.lastInsertRowid);

    const insItemStmt = db.prepare(
      `INSERT INTO sales_invoice_items (
        invoice_id, product_id, product_name, product_code, category_name, unit,
        qty, currency, unit_price_minor, unit_price_syp_minor, cost_unit_syp_minor,
        discount_syp_minor, line_total_syp_minor, line_profit_syp_minor
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updStockStmt = db.prepare(`UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?`);
    const insMoveStmt = db.prepare(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
       VALUES (?, 'sale', ?, ?, ?, 'sales_invoice', ?, ?, ?, ?)`
    );

    for (const r of resolvedItems) {
      insItemStmt.run(
        invoiceId,
        r.productId,
        r.productName,
        r.productCode,
        r.categoryName,
        r.unit,
        r.qty,
        r.currency,
        r.unitPriceMinor,
        r.unitPriceSypMinor,
        r.costUnitSypMinor,
        r.discountSypMinor,
        r.lineTotalSypMinor,
        r.lineProfitSypMinor
      );
      updStockStmt.run(r.newQty, nowIso, r.productId);
      insMoveStmt.run(
        r.productId,
        -r.qty,
        r.newQty,
        r.costUnitSypMinor,
        invoiceId,
        `بيع فاتورة ${invoiceNumber}`,
        input.userId,
        nowIso
      );
    }

    // Record debt if remaining > 0
    if (remainingSypMinor > 0 && input.customerId) {
      const alertDays = Math.max(1, Number(getSetting(db, 'debt_alert_days', '10')) || 10);
      const dueDate = addDaysToDate(invoiceDate, alertDays);
      db.prepare(
        `INSERT INTO debts (party_type, party_id, invoice_id, invoice_number, original_syp_minor, paid_syp_minor, remaining_syp_minor, due_date, status, created_at)
         VALUES ('customer', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.customerId,
        invoiceId,
        invoiceNumber,
        totalSypMinor,
        paidSypMinor,
        remainingSypMinor,
        dueDate,
        paidSypMinor > 0 ? 'partial' : 'open',
        nowIso
      );
    }

    // Record cashbox receipt if paid > 0
    if (paidSypMinor > 0) {
      const cashChannel: 'cash' | 'bank' = input.paymentMethod === 'bank' ? 'bank' : 'cash';
      recordCashTransaction(db, {
        txDate: invoiceDate,
        txType: 'sale_in',
        paymentMethod: cashChannel,
        amountSypMinor: paidSypMinor,
        direction: 'in',
        referenceType: 'sales_invoice',
        referenceId: invoiceId,
        description: `تحصيل فاتورة مبيعات ${invoiceNumber} (${customerName})`,
        userId: input.userId,
        userName: input.userName,
      });
    }

    writeAuditLog(
      db,
      input.userId,
      input.userName,
      'create_sales_invoice',
      'sales_invoice',
      invoiceId,
      `فاتورة مبيعات ${invoiceNumber} بإجمالي ${Math.round(totalSypMinor / 100)} ل.س`
    );

    syncSystemNotifications(db);
    return { invoiceId, invoiceNumber };
  });

  return tx();
}

export interface PurchaseInvoiceItemInput {
  productId: number;
  qty: number;
  unitCostMinor: number;
  currency?: 'SYP' | 'USD';
  discountSypMinor?: number;
}

export function createPurchaseInvoiceTx(
  db: Database.Database,
  input: {
    supplierId: number;
    supplierInvoiceNo?: string;
    items: PurchaseInvoiceItemInput[];
    discountSypMinor: number;
    taxSypMinor: number;
    paidSypMinor: number;
    paymentMethod: 'cash' | 'bank' | 'partial' | 'credit';
    invoiceDate?: string;
    dueDays?: number;
    notes?: string;
    userId: number;
    userName: string;
    allowNegativeCashbox?: boolean;
  }
) {
  if (!input.items || input.items.length === 0) {
    throw new Error('لا يمكن حفظ فاتورة مشتريات فارغة دون أصناف.');
  }

  const invoiceDate = input.invoiceDate || getTodayDateStr();
  const invoiceTime = getNowTimeStr();
  const { rate: usdToSyp } = getEffectiveExchangeRate(db, invoiceDate);

  const tx = db.transaction(() => {
    const supplier = db
      .prepare('SELECT id, name FROM suppliers WHERE id = ? AND is_archived = 0')
      .get(input.supplierId) as { id: number; name: string } | undefined;
    if (!supplier) {
      throw new Error('المورد المحدد غير موجود.');
    }

    let subtotalSypMinor = 0;
    const getProdStmt = db.prepare(`SELECT * FROM products WHERE id = ? AND is_deleted = 0`);

    const resolvedItems: Array<{
      productId: number;
      productName: string;
      productCode: string;
      unit: string;
      qty: number;
      currency: 'SYP' | 'USD';
      unitCostMinor: number;
      unitCostSypMinor: number;
      discountSypMinor: number;
      lineTotalSypMinor: number;
      newQty: number;
      newCostAvgSypMinor: number;
      newCostAvgOrigMinor: number;
    }> = [];

    for (const item of input.items) {
      if (!Number.isFinite(item.qty) || item.qty <= 0) {
        throw new Error('الكمية المشتراة يجب أن تكون أكبر من صفر.');
      }
      const prod = getProdStmt.get(item.productId) as
        | {
            id: number;
            name: string;
            code: string;
            unit: string;
            stock_qty: number;
            currency: 'SYP' | 'USD';
            buy_price_minor: number;
            cost_avg_minor: number;
            cost_avg_syp_minor: number;
          }
        | undefined;
      if (!prod) {
        throw new Error('أحد الأصناف المحددة غير موجود.');
      }

      const itemCurrency = item.currency || prod.currency;
      const unitCostMinor = Math.max(0, Math.round(item.unitCostMinor));
      const unitCostSypMinor = toSypMinor(unitCostMinor, itemCurrency, usdToSyp);
      const lineDiscount = Math.max(0, Math.round(item.discountSypMinor || 0));
      const grossLineSyp = Math.round(unitCostSypMinor * item.qty);
      const lineTotalSypMinor = Math.max(0, grossLineSyp - lineDiscount);
      const effectiveUnitCostSyp = Math.round(lineTotalSypMinor / item.qty);

      // Moving Weighted Average Cost calculation
      const existingQty = Math.max(0, prod.stock_qty);
      const existingTotalValueSyp = Math.round(existingQty * (prod.cost_avg_syp_minor || 0));
      const newQty = existingQty + item.qty;
      const newCostAvgSypMinor = newQty > 0 ? Math.round((existingTotalValueSyp + lineTotalSypMinor) / newQty) : effectiveUnitCostSyp;
      const newCostAvgOrigMinor =
        prod.currency === 'USD' ? Math.round(newCostAvgSypMinor / usdToSyp) : newCostAvgSypMinor;

      subtotalSypMinor += lineTotalSypMinor;

      resolvedItems.push({
        productId: prod.id,
        productName: prod.name,
        productCode: prod.code,
        unit: prod.unit,
        qty: item.qty,
        currency: itemCurrency,
        unitCostMinor,
        unitCostSypMinor: effectiveUnitCostSyp,
        discountSypMinor: lineDiscount,
        lineTotalSypMinor,
        newQty,
        newCostAvgSypMinor,
        newCostAvgOrigMinor,
      });
    }

    const invoiceDiscount = Math.max(0, Math.round(input.discountSypMinor || 0));
    const invoiceTax = Math.max(0, Math.round(input.taxSypMinor || 0));
    const totalSypMinor = Math.max(0, subtotalSypMinor - invoiceDiscount + invoiceTax);

    let paidSypMinor = Math.max(0, Math.round(input.paidSypMinor || 0));
    if (input.paymentMethod === 'cash' || input.paymentMethod === 'bank') {
      if (paidSypMinor === 0 || paidSypMinor > totalSypMinor) {
        paidSypMinor = totalSypMinor;
      }
    } else {
      paidSypMinor = Math.min(paidSypMinor, totalSypMinor);
    }

    const remainingSypMinor = Math.max(0, totalSypMinor - paidSypMinor);
    const paymentStatus: 'paid' | 'partial' | 'credit' =
      remainingSypMinor === 0 ? 'paid' : paidSypMinor > 0 ? 'partial' : 'credit';

    const invoiceNumber = generateNextInvoiceNumber(db, 'purchase');
    const nowIso = new Date().toISOString();

    const purRes = db
      .prepare(
        `INSERT INTO purchase_invoices (
          invoice_number, supplier_invoice_no, invoice_date, invoice_time, supplier_id, supplier_name,
          user_id, user_name, currency, exchange_rate_used,
          subtotal_syp_minor, discount_syp_minor, tax_syp_minor, total_syp_minor,
          paid_syp_minor, remaining_syp_minor, payment_method, payment_status, notes, is_voided, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SYP', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        invoiceNumber,
        input.supplierInvoiceNo || '',
        invoiceDate,
        invoiceTime,
        supplier.id,
        supplier.name,
        input.userId,
        input.userName,
        usdToSyp,
        subtotalSypMinor,
        invoiceDiscount,
        invoiceTax,
        totalSypMinor,
        paidSypMinor,
        remainingSypMinor,
        input.paymentMethod,
        paymentStatus,
        input.notes || '',
        nowIso
      );

    const invoiceId = Number(purRes.lastInsertRowid);

    const insItemStmt = db.prepare(
      `INSERT INTO purchase_invoice_items (
        invoice_id, product_id, product_name, product_code, unit, qty, currency,
        unit_cost_minor, unit_cost_syp_minor, discount_syp_minor, line_total_syp_minor
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updProdStmt = db.prepare(
      `UPDATE products
       SET stock_qty = ?, buy_price_minor = ?, cost_avg_minor = ?, cost_avg_syp_minor = ?, updated_at = ?
       WHERE id = ?`
    );
    const insMoveStmt = db.prepare(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
       VALUES (?, 'purchase', ?, ?, ?, 'purchase_invoice', ?, ?, ?, ?)`
    );

    for (const r of resolvedItems) {
      insItemStmt.run(
        invoiceId,
        r.productId,
        r.productName,
        r.productCode,
        r.unit,
        r.qty,
        r.currency,
        r.unitCostMinor,
        r.unitCostSypMinor,
        r.discountSypMinor,
        r.lineTotalSypMinor
      );
      updProdStmt.run(r.newQty, r.unitCostMinor, r.newCostAvgOrigMinor, r.newCostAvgSypMinor, nowIso, r.productId);
      insMoveStmt.run(
        r.productId,
        r.qty,
        r.newQty,
        r.unitCostSypMinor,
        invoiceId,
        `شراء فاتورة ${invoiceNumber}`,
        input.userId,
        nowIso
      );
    }

    if (remainingSypMinor > 0) {
      const dueDate = addDaysToDate(invoiceDate, input.dueDays ?? 14);
      db.prepare(
        `INSERT INTO debts (party_type, party_id, invoice_id, invoice_number, original_syp_minor, paid_syp_minor, remaining_syp_minor, due_date, status, created_at)
         VALUES ('supplier', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        supplier.id,
        invoiceId,
        invoiceNumber,
        totalSypMinor,
        paidSypMinor,
        remainingSypMinor,
        dueDate,
        paidSypMinor > 0 ? 'partial' : 'open',
        nowIso
      );
    }

    if (paidSypMinor > 0) {
      const cashChannel: 'cash' | 'bank' = input.paymentMethod === 'bank' ? 'bank' : 'cash';
      recordCashTransaction(db, {
        txDate: invoiceDate,
        txType: 'purchase_out',
        paymentMethod: cashChannel,
        amountSypMinor: paidSypMinor,
        direction: 'out',
        referenceType: 'purchase_invoice',
        referenceId: invoiceId,
        description: `دفعة فاتورة مشتريات ${invoiceNumber} (${supplier.name})`,
        userId: input.userId,
        userName: input.userName,
        allowNegative: input.allowNegativeCashbox,
      });
    }

    writeAuditLog(
      db,
      input.userId,
      input.userName,
      'create_purchase_invoice',
      'purchase_invoice',
      invoiceId,
      `فاتورة مشتريات ${invoiceNumber} من ${supplier.name} بإجمالي ${Math.round(totalSypMinor / 100)} ل.س`
    );

    syncSystemNotifications(db);
    return { invoiceId, invoiceNumber };
  });

  return tx();
}

export function voidSalesInvoiceTx(
  db: Database.Database,
  invoiceId: number,
  reason: string,
  userId: number,
  userName: string
) {
  const tx = db.transaction(() => {
    const inv = db.prepare('SELECT * FROM sales_invoices WHERE id = ?').get(invoiceId) as
      | {
          id: number;
          invoice_number: string;
          customer_name: string;
          paid_syp_minor: number;
          payment_method: string;
          is_voided: number;
        }
      | undefined;

    if (!inv) throw new Error('الفاتورة غير موجودة.');
    if (inv.is_voided === 1) throw new Error('هذه الفاتورة ملغاة مسبقاً.');

    const nowIso = new Date().toISOString();
    const today = getTodayDateStr();

    const items = db
      .prepare('SELECT * FROM sales_invoice_items WHERE invoice_id = ?')
      .all(invoiceId) as Array<{ product_id: number; qty: number; cost_unit_syp_minor: number }>;

    const getProd = db.prepare('SELECT stock_qty FROM products WHERE id = ?');
    const updProd = db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?');
    const insMove = db.prepare(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
       VALUES (?, 'sale_void', ?, ?, ?, 'sales_invoice', ?, ?, ?, ?)`
    );

    for (const item of items) {
      const p = getProd.get(item.product_id) as { stock_qty: number } | undefined;
      if (p) {
        const nextQty = p.stock_qty + item.qty;
        updProd.run(nextQty, nowIso, item.product_id);
        insMove.run(
          item.product_id,
          item.qty,
          nextQty,
          item.cost_unit_syp_minor,
          invoiceId,
          `قيد عكسي لإلغاء فاتورة مبيعات ${inv.invoice_number}`,
          userId,
          nowIso
        );
      }
    }

    db.prepare(
      `UPDATE sales_invoices SET is_voided = 1, voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?`
    ).run(nowIso, userName, reason || 'إلغاء فاتورة', invoiceId);

    db.prepare(`UPDATE debts SET status = 'voided', remaining_syp_minor = 0 WHERE party_type = 'customer' AND invoice_id = ?`).run(
      invoiceId
    );

    if (inv.paid_syp_minor > 0) {
      const channel: 'cash' | 'bank' = inv.payment_method === 'bank' ? 'bank' : 'cash';
      recordCashTransaction(db, {
        txDate: today,
        txType: 'reversal',
        paymentMethod: channel,
        amountSypMinor: inv.paid_syp_minor,
        direction: 'out',
        referenceType: 'sales_invoice_void',
        referenceId: invoiceId,
        description: `استرجاع نقدي لإلغاء فاتورة مبيعات ${inv.invoice_number}`,
        userId,
        userName,
        allowNegative: true,
      });
    }

    writeAuditLog(
      db,
      userId,
      userName,
      'void_sales_invoice',
      'sales_invoice',
      invoiceId,
      `إلغاء فاتورة مبيعات ${inv.invoice_number}: ${reason}`
    );

    syncSystemNotifications(db);
  });

  tx();
}

export function voidPurchaseInvoiceTx(
  db: Database.Database,
  invoiceId: number,
  reason: string,
  userId: number,
  userName: string
) {
  const tx = db.transaction(() => {
    const inv = db.prepare('SELECT * FROM purchase_invoices WHERE id = ?').get(invoiceId) as
      | {
          id: number;
          invoice_number: string;
          paid_syp_minor: number;
          payment_method: string;
          is_voided: number;
        }
      | undefined;

    if (!inv) throw new Error('الفاتورة غير موجودة.');
    if (inv.is_voided === 1) throw new Error('هذه الفاتورة ملغاة مسبقاً.');

    const nowIso = new Date().toISOString();
    const today = getTodayDateStr();

    const items = db
      .prepare('SELECT * FROM purchase_invoice_items WHERE invoice_id = ?')
      .all(invoiceId) as Array<{ product_id: number; qty: number; unit_cost_syp_minor: number }>;

    const getProd = db.prepare('SELECT stock_qty FROM products WHERE id = ?');
    const updProd = db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?');
    const insMove = db.prepare(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, qty_after, unit_cost_syp_minor, reference_type, reference_id, notes, user_id, created_at)
       VALUES (?, 'purchase_void', ?, ?, ?, 'purchase_invoice', ?, ?, ?, ?)`
    );

    for (const item of items) {
      const p = getProd.get(item.product_id) as { stock_qty: number } | undefined;
      if (p) {
        const nextQty = Math.max(0, p.stock_qty - item.qty);
        updProd.run(nextQty, nowIso, item.product_id);
        insMove.run(
          item.product_id,
          -item.qty,
          nextQty,
          item.unit_cost_syp_minor,
          invoiceId,
          `قيد عكسي لإلغاء فاتورة مشتريات ${inv.invoice_number}`,
          userId,
          nowIso
        );
      }
    }

    db.prepare(
      `UPDATE purchase_invoices SET is_voided = 1, voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?`
    ).run(nowIso, userName, reason || 'إلغاء فاتورة', invoiceId);

    db.prepare(`UPDATE debts SET status = 'voided', remaining_syp_minor = 0 WHERE party_type = 'supplier' AND invoice_id = ?`).run(
      invoiceId
    );

    if (inv.paid_syp_minor > 0) {
      const channel: 'cash' | 'bank' = inv.payment_method === 'bank' ? 'bank' : 'cash';
      recordCashTransaction(db, {
        txDate: today,
        txType: 'reversal',
        paymentMethod: channel,
        amountSypMinor: inv.paid_syp_minor,
        direction: 'in',
        referenceType: 'purchase_invoice_void',
        referenceId: invoiceId,
        description: `استرداد مبلغ إلغاء فاتورة مشتريات ${inv.invoice_number}`,
        userId,
        userName,
        allowNegative: true,
      });
    }

    writeAuditLog(
      db,
      userId,
      userName,
      'void_purchase_invoice',
      'purchase_invoice',
      invoiceId,
      `إلغاء فاتورة مشتريات ${inv.invoice_number}: ${reason}`
    );

    syncSystemNotifications(db);
  });

  tx();
}

export function recordDebtPaymentTx(
  db: Database.Database,
  input: {
    partyType: 'customer' | 'supplier';
    partyId: number;
    debtId?: number | null;
    amountSypMinor: number;
    currency?: 'SYP' | 'USD';
    amountOrigMinor?: number;
    paymentDate?: string;
    paymentMethod: 'cash' | 'bank';
    notes?: string;
    userId: number;
    userName: string;
    allowNegativeCashbox?: boolean;
  }
) {
  if (!Number.isFinite(input.amountSypMinor) || input.amountSypMinor <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر.');
  }

  const paymentDate = input.paymentDate || getTodayDateStr();
  const { rate: usdToSyp } = getEffectiveExchangeRate(db, paymentDate);
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const partyTable = input.partyType === 'customer' ? 'customers' : 'suppliers';
    const party = db.prepare(`SELECT id, name FROM ${partyTable} WHERE id = ?`).get(input.partyId) as
      | { id: number; name: string }
      | undefined;
    if (!party) throw new Error('الطرف غير موجود.');

    // Fetch open debts FIFO (or specific debtId)
    let openDebts: Array<{
      id: number;
      invoice_id: number;
      invoice_number: string;
      original_syp_minor: number;
      paid_syp_minor: number;
      remaining_syp_minor: number;
    }> = [];

    if (input.debtId) {
      const single = db
        .prepare(
          `SELECT id, invoice_id, invoice_number, original_syp_minor, paid_syp_minor, remaining_syp_minor
           FROM debts WHERE id = ? AND party_type = ? AND party_id = ? AND status IN ('open', 'partial')`
        )
        .get(input.debtId, input.partyType, input.partyId) as typeof openDebts[number] | undefined;
      if (single) openDebts = [single];
    } else {
      openDebts = db
        .prepare(
          `SELECT id, invoice_id, invoice_number, original_syp_minor, paid_syp_minor, remaining_syp_minor
           FROM debts WHERE party_type = ? AND party_id = ? AND status IN ('open', 'partial') ORDER BY id ASC`
        )
        .all(input.partyType, input.partyId) as typeof openDebts;
    }

    let leftToApply = Math.round(input.amountSypMinor);
    let totalRealizedProfitOnPayment = 0;

    for (const d of openDebts) {
      if (leftToApply <= 0) break;
      const applyAmt = Math.min(leftToApply, d.remaining_syp_minor);
      const nextPaid = d.paid_syp_minor + applyAmt;
      const nextRemaining = Math.max(0, d.remaining_syp_minor - applyAmt);
      const nextStatus = nextRemaining === 0 ? 'settled' : 'partial';

      db.prepare(`UPDATE debts SET paid_syp_minor = ?, remaining_syp_minor = ?, status = ? WHERE id = ?`).run(
        nextPaid,
        nextRemaining,
        nextStatus,
        d.id
      );

      if (input.partyType === 'customer') {
        const inv = db
          .prepare('SELECT total_syp_minor, total_profit_syp_minor, paid_syp_minor, remaining_syp_minor FROM sales_invoices WHERE id = ?')
          .get(d.invoice_id) as
          | {
              total_syp_minor: number;
              total_profit_syp_minor: number;
              paid_syp_minor: number;
              remaining_syp_minor: number;
            }
          | undefined;

        if (inv) {
          const invNewPaid = inv.paid_syp_minor + applyAmt;
          const invNewRem = Math.max(0, inv.total_syp_minor - invNewPaid);
          const invNewRealized =
            inv.total_syp_minor === 0
              ? 0
              : Math.round((inv.total_profit_syp_minor * invNewPaid) / inv.total_syp_minor);
          const prevRealized =
            inv.total_syp_minor === 0
              ? 0
              : Math.round((inv.total_profit_syp_minor * inv.paid_syp_minor) / inv.total_syp_minor);
          totalRealizedProfitOnPayment += invNewRealized - prevRealized;

          db.prepare(
            `UPDATE sales_invoices
             SET paid_syp_minor = ?, remaining_syp_minor = ?, realized_profit_syp_minor = ?,
                 payment_status = CASE WHEN ? = 0 THEN 'paid' ELSE 'partial' END
             WHERE id = ?`
          ).run(invNewPaid, invNewRem, invNewRealized, invNewRem, d.invoice_id);
        }
      } else {
        const pinv = db
          .prepare('SELECT total_syp_minor, paid_syp_minor FROM purchase_invoices WHERE id = ?')
          .get(d.invoice_id) as { total_syp_minor: number; paid_syp_minor: number } | undefined;
        if (pinv) {
          const newPaid = pinv.paid_syp_minor + applyAmt;
          const newRem = Math.max(0, pinv.total_syp_minor - newPaid);
          db.prepare(
            `UPDATE purchase_invoices
             SET paid_syp_minor = ?, remaining_syp_minor = ?,
                 payment_status = CASE WHEN ? = 0 THEN 'paid' ELSE 'partial' END
             WHERE id = ?`
          ).run(newPaid, newRem, newRem, d.invoice_id);
        }
      }

      leftToApply -= applyAmt;
    }

    const payRes = db
      .prepare(
        `INSERT INTO payments (
          party_type, party_id, debt_id, invoice_id, payment_date, amount_syp_minor,
          currency, amount_orig_minor, exchange_rate_used, payment_method,
          realized_profit_syp_minor, notes, user_id, user_name, is_voided, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        input.partyType,
        input.partyId,
        openDebts[0]?.id ?? null,
        openDebts[0]?.invoice_id ?? null,
        paymentDate,
        Math.round(input.amountSypMinor),
        input.currency || 'SYP',
        Math.round(input.amountOrigMinor ?? input.amountSypMinor),
        usdToSyp,
        input.paymentMethod,
        totalRealizedProfitOnPayment,
        input.notes || '',
        input.userId,
        input.userName,
        nowIso
      );

    const paymentId = Number(payRes.lastInsertRowid);

    recordCashTransaction(db, {
      txDate: paymentDate,
      txType: input.partyType === 'customer' ? 'debt_in' : 'supplier_out',
      paymentMethod: input.paymentMethod,
      amountSypMinor: Math.round(input.amountSypMinor),
      direction: input.partyType === 'customer' ? 'in' : 'out',
      referenceType: 'payment',
      referenceId: paymentId,
      description:
        input.partyType === 'customer'
          ? `سداد دفعة دين من العميل ${party.name}`
          : `سداد دفعة للمورد ${party.name}`,
      userId: input.userId,
      userName: input.userName,
      allowNegative: input.allowNegativeCashbox,
    });

    writeAuditLog(
      db,
      input.userId,
      input.userName,
      'record_payment',
      'payment',
      paymentId,
      `${input.partyType === 'customer' ? 'تحصيل من عميل' : 'دفع لمورد'} (${party.name}): ${Math.round(
        input.amountSypMinor / 100
      )} ل.س`
    );

    syncSystemNotifications(db);
    return { paymentId, realizedProfitOnPayment: totalRealizedProfitOnPayment };
  });

  return tx();
}
