export type EmployeePeriod = 'day' | 'week' | 'month' | 'custom';

export interface EmployeeRow {
  id: string; fullName: string; username: string; role: string; isActive: boolean; approvalStatus: string;
  transactions: number; itemsSold: number; salesAmount: number;
  returns: number; returnedItems: number; refunds: number; netSales: number; cancelled: number;
}
export interface EmployeeTotals {
  transactions: number; itemsSold: number; salesAmount: number; returns: number; refunds: number; netSales: number;
}
export interface EmployeeList { from: string; to: string; rows: EmployeeRow[]; totals: EmployeeTotals; }
export interface EmployeeDetail { from: string; to: string; createdAt: string; row: EmployeeRow; averageSale: number; }
export interface EmployeeSaleRow {
  id: string; invoiceNo: string; createdAt: string; customer: string | null; isLoan: boolean; status: string;
  itemCount: number; total: number; amountPaid: number; refunded: number; isCancelled: boolean;
}
export interface EmployeeFilter { period: EmployeePeriod; from?: string; to?: string; search?: string; }