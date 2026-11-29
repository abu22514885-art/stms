using System.ComponentModel.DataAnnotations.Schema;

namespace StockApi.Data;

// A customer brings goods back. Money returned = RefundAmount (price + VAT of the returned items).
// Phase 3 adds the screens, stock movements and accounting entries; Phase 2 only reads these tables.
[Table("sale_returns")]
public class SaleReturn
{
    public Guid Id { get; set; }
    public Guid SaleId { get; set; }
    public Guid ProcessedBy { get; set; }
    public string Reason { get; set; } = "";
    public decimal Subtotal { get; set; }
    public decimal VatAmount { get; set; }
    public decimal RefundAmount { get; set; }
    public string RefundMethod { get; set; } = "Cash";   // Cash | Bank
    public string? Reference { get; set; }
    public bool Restocked { get; set; } = true;         // goods went back on the shelf
    public DateTime CreatedAt { get; set; }
    public List<SaleReturnItem> Items { get; set; } = new();
}

[Table("sale_return_items")]
public class SaleReturnItem
{
    public Guid Id { get; set; }
    public Guid ReturnId { get; set; }
    public Guid SaleItemId { get; set; }
    public int Quantity { get; set; }
    public decimal Amount { get; set; }              // price + VAT of these units
}

// Append-only record of who did what. The database refuses UPDATE and DELETE on it.
[Table("audit_log")]
public class AuditLog
{
    public Guid Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public Guid? UserId { get; set; }
    public string Action { get; set; } = "";
    public string EntityType { get; set; } = "";
    public string? EntityId { get; set; }
    public string? Details { get; set; }             // JSON text
}