export interface FinanceStatus { started: boolean; startDate: string | null; today: string; }
export interface FinanceSummary {
  started: boolean; startDate?: string; from?: string; to?: string;
  netSales?: number; costOfSales?: number; grossProfit?: number; operatingExpenses?: number; netProfit?: number;
  grossMarginPercent?: number | null;
  cash?: number; bank?: number; receivables?: number; inventory?: number; payables?: number; vatPayable?: number;
}
export interface FinAccount { id: number; code: string; name: string; type: string; isSystem: boolean; }
export interface JournalLineView { code: string; name: string; debit: number; credit: number; memo: string | null; }
export interface JournalEntryView {
  id: string; entryNo: number; entryDate: string; memo: string; sourceType: string; sourceId: string | null;
  reversesEntryId: string | null; reversed: boolean; createdBy: string | null; lines: JournalLineView[];
}
export interface ExpenseRow {
  id: string; expenseDate: string; account: string; amount: number; vatAmount: number; payee: string | null;
  description: string; method: string; reference: string | null; voided: boolean; voidReason: string | null;
}
export interface SupplierRow { id: string; name: string; phone: string | null; tin: string | null; address: string | null; isActive: boolean; owed: number; }
export interface PurchaseRow {
  id: string; purchaseDate: string; supplier: string; supplierId: string; invoiceRef: string | null;
  subtotal: number; vatAmount: number; total: number; paid: number; voided: boolean; voidReason: string | null;
  items: { product: string; quantity: number; unitCost: number; lineTotal: number }[];
}
export interface SupplierPaymentRow {
  id: string; paidDate: string; supplier: string | null; purchaseId: string | null; amount: number; method: string;
  reference: string | null; voided: boolean; voidReason: string | null;
}
export interface ReturnRow {
  id: string; createdAt: string; saleId: string; invoice: string | null; processedBy: string | null; reason: string;
  subtotal: number; vatAmount: number; refundAmount: number; refundMethod: string; restocked: boolean; items: number;
}
export interface SaleLookup {
  id: string; invoiceNo: string; createdAt: string; total: number; amountPaid: number; isLoan: boolean; wantsReceipt: boolean;
  cancelled: boolean; refunded: number; refundable: number;
  items: { saleItemId: string; productName: string; productSku: string; quantity: number; returnedQty: number; unitPrice: number; vatAmount: number; lineTotal: number }[];
}
export interface TaxSettings {
  vatRegistered: string; vatNumber: string; taxpayerName: string; filingFrequency: string; vatThreshold: string;
  fiscalYearStart: string; vatRatePercent: number; companyTin: string | null; companyName: string; suggestedThreshold: number;
  confirmationNeeded: string[];
}
export interface AuditRow { id: string; createdAt: string; action: string; entityType: string; entityId: string | null; details: string | null; user: string | null; }
export type FinanceReportKind =
  'income-statement' | 'balance-sheet' | 'cash-flow' | 'trial-balance' | 'ledger' | 'stock-valuation' | 'payables'
  | 'supplier-statement' | 'vat' | 'sales-register' | 'purchase-register' | 'reconciliation';
export interface FinanceReportQuery { from?: string; to?: string; account?: string; supplierId?: string; }