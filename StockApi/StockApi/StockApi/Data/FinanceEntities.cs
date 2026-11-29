using System.ComponentModel.DataAnnotations.Schema;

namespace StockApi.Data;

public static class AccountType
{
    public const string Asset = "Asset", Liability = "Liability", Equity = "Equity", Revenue = "Revenue",
        ContraRevenue = "ContraRevenue", CostOfSales = "CostOfSales", Expense = "Expense";

    // Assets, expenses and contra-revenue grow with a debit; the rest grow with a credit.
    public static bool DebitNormal(string type) =>
        type is Asset or ContraRevenue or CostOfSales or Expense;
}

[Table("accounts")]
public class Account
{
    public int Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Type { get; set; } = AccountType.Asset;
    public bool IsSystem { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
}

[Table("journal_entries")]
public class JournalEntry
{
    public Guid Id { get; set; }
    public long EntryNo { get; set; }                // from the journal_seq sequence
    public DateOnly EntryDate { get; set; }          // business date (Ethiopia time)
    public string Memo { get; set; } = "";
    public string SourceType { get; set; } = "";     // Sale, Payment, Return, Cancel, Purchase, SupplierPayment, Expense, StockReceipt, StockAdjustment, Manual, Opening, Reversal
    public Guid? SourceId { get; set; }
    public Guid? ReversesEntryId { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public List<JournalLine> Lines { get; set; } = new();
}

[Table("journal_lines")]
public class JournalLine
{
    public Guid Id { get; set; }
    public Guid EntryId { get; set; }
    public int AccountId { get; set; }
    public Account? Account { get; set; }
    public decimal Debit { get; set; }
    public decimal Credit { get; set; }
    public string? Memo { get; set; }
}

[Table("suppliers")]
public class Supplier
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string? Phone { get; set; }
    public string? Tin { get; set; }
    public string? Address { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
}

[Table("purchases")]
public class Purchase
{
    public Guid Id { get; set; }
    public Guid SupplierId { get; set; }
    public Supplier? Supplier { get; set; }
    public string? InvoiceRef { get; set; }
    public DateOnly PurchaseDate { get; set; }
    public decimal Subtotal { get; set; }
    public decimal VatAmount { get; set; }
    public decimal Total { get; set; }
    public string? Notes { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? VoidedAt { get; set; }
    public Guid? VoidedBy { get; set; }
    public string? VoidReason { get; set; }
    public List<PurchaseItem> Items { get; set; } = new();
}

[Table("purchase_items")]
public class PurchaseItem
{
    public Guid Id { get; set; }
    public Guid PurchaseId { get; set; }
    public Guid ProductId { get; set; }
    public Product? Product { get; set; }
    public int Quantity { get; set; }
    public decimal UnitCost { get; set; }
    public decimal LineTotal { get; set; }
}

[Table("supplier_payments")]
public class SupplierPayment
{
    public Guid Id { get; set; }
    public Guid SupplierId { get; set; }
    public Guid? PurchaseId { get; set; }
    public decimal Amount { get; set; }
    public string Method { get; set; } = "Cash";     // Cash | Bank
    public string? Reference { get; set; }
    public DateOnly PaidDate { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? VoidedAt { get; set; }
    public Guid? VoidedBy { get; set; }
    public string? VoidReason { get; set; }
}

[Table("expenses")]
public class Expense
{
    public Guid Id { get; set; }
    public DateOnly ExpenseDate { get; set; }
    public int AccountId { get; set; }
    public Account? Account { get; set; }
    public decimal Amount { get; set; }              // before VAT
    public decimal VatAmount { get; set; }           // recoverable input VAT, if the invoice shows any
    public string? Payee { get; set; }
    public string Description { get; set; } = "";
    public string Method { get; set; } = "Cash";
    public string? Reference { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? VoidedAt { get; set; }
    public Guid? VoidedBy { get; set; }
    public string? VoidReason { get; set; }
}