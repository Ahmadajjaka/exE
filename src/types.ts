export type RouteKey =
  | 'dashboard'
  | 'products'
  | 'categories'
  | 'sales'
  | 'purchases'
  | 'customers'
  | 'suppliers'
  | 'debts'
  | 'expenses'
  | 'withdrawals'
  | 'cashbox'
  | 'reports'
  | 'users'
  | 'backups'
  | 'settings';

export interface UserSession {
  token: string;
  userId: number;
  username: string;
  fullName: string;
  jobTitle: string;
  roleName: 'admin' | 'employee';
  permissions: Record<string, boolean>;
}

export interface AccountCard {
  id: number;
  username: string;
  fullName: string;
  jobTitle: string;
  isPrimaryAdmin: boolean;
  roleName: 'admin' | 'employee';
}

export interface AuthStatus {
  needsInitialSetup: boolean;
  accounts: AccountCard[];
  storeName: string;
  storeNameAr: string;
  managerName: string;
  storeLogoPath: string;
  themeMode: 'light' | 'dark';
}

export interface Category {
  id: number;
  name: string;
  barcode?: string;
  default_price_minor: number;
  currency: 'SYP' | 'USD';
  description: string;
  product_count: number;
}

export interface Product {
  id: number;
  name: string;
  code: string;
  barcode: string;
  category_id: number | null;
  category_name: string;
  unit: string;
  stock_qty: number;
  min_stock_alert: number;
  currency: 'SYP' | 'USD';
  buy_price_minor: number;
  sell_price_minor: number;
  sell_price_syp_minor?: number;
  buy_price_syp_minor?: number;
  cost_avg_minor: number;
  cost_avg_syp_minor: number;
  description: string;
  manufacturer: string;
  image_path: string;
  thumb_path: string;
  created_at: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  total_purchases_syp_minor: number;
  total_paid_syp_minor: number;
  remaining_debt_syp_minor: number;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  total_purchases_syp_minor: number;
  total_paid_syp_minor: number;
  remaining_syp_minor: number;
  delay_days: number;
}

export interface NotificationItem {
  id: number;
  type: 'low_stock' | 'overdue_debt' | 'exchange_rate' | 'supplier_overdue' | 'system';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  target_route: RouteKey | '';
  target_id: number | null;
  is_read: number;
  updated_at: string;
}

export interface PrintInvoicePayload {
  kind: 'sales' | 'purchase';
  invoice: {
    id: number;
    invoice_number: string;
    supplier_invoice_no?: string;
    invoice_date: string;
    invoice_time: string;
    party_name: string;
    party_phone?: string;
    party_address?: string;
    user_name: string;
    exchange_rate_used?: number;
    subtotal_syp_minor: number;
    discount_syp_minor: number;
    tax_syp_minor: number;
    total_syp_minor: number;
    paid_syp_minor: number;
    remaining_syp_minor: number;
    payment_method: string;
    notes?: string;
  };
  items: Array<{
    id: number;
    product_name: string;
    product_code: string;
    qty: number;
    unit: string;
    unit_syp_minor: number;
    discount_syp_minor: number;
    line_total_syp_minor: number;
  }>;
}

export interface WithdrawalVoucherPayload {
  id: number;
  voucher_number: string;
  withdrawal_type: 'owner' | 'employee';
  owner_name: string;
  employee_name?: string;
  amount_syp_minor: number;
  currency: 'SYP' | 'USD';
  amount_orig_minor: number;
  withdrawal_date: string;
  payment_method: 'cash' | 'bank';
  reason: string;
  notes?: string;
  approved_by?: string;
  created_at?: string;
}

export type PrinterConnectionType = 'usb_system' | 'wifi_ip' | 'bluetooth';

export interface PrinterProfile {
  id: string;
  name: string;
  connectionType: PrinterConnectionType;
  paperSize: 'a4' | '80mm' | '58mm';
  host?: string;
  port?: number;
  bluetoothName?: string;
  bluetoothComPort?: string;
  copies: number;
  autoPrintOnSale: boolean;
  openCashDrawer: boolean;
  cutPaper: boolean;
}

export interface BackupConfig {
  defaultBackupDir: string;
  customBackupDir: string;
  customDirResolved: string;
  customDirWritable: boolean;
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number;
  autoBackupLastAt: string;
  hasAutoBackupPassword: boolean;
}
