using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using StockApi.Data;
using StockApi.Services;

namespace StockApi.Controllers;

public record ExpenseRequest(string Date, string AccountCode, decimal Amount, decimal VatAmount, string? Payee,
    string Description, string Method, string? Reference);
public record SupplierRequest(string Name, string? Phone, string? Tin, string? Address);
public record PurchaseLine(Guid ProductId, int Quantity, decimal UnitCost);
public record PurchaseRequest(Guid SupplierId, string Date, string? InvoiceRef, decimal VatAmount, string? Notes, List<PurchaseLine> Items);
public record SupplierPaymentRequest(Guid SupplierId, Guid? PurchaseId, string Date, decimal Amount, string Method, string? Reference);
public record ReturnLine(Guid SaleItemId, int Quantity);
public record ReturnRequest(Guid SaleId, List<ReturnLine> Items, string Reason, string RefundMethod, string? Reference, bool Restock);

// Admin only. Everything here changes the books, so each action saves its record, its stock movements and its journal
// entry in ONE database transaction, and writes an audit row. Nothing is edited or deleted: a mistake is voided with a
// reversing entry that keeps the original visible.
[ApiController]
[Route("api/finance")]
[Authorize(Roles = Roles.Admin)]
public class FinanceOpsController(AppDbContext db, LedgerService ledger, TimeService time) : ControllerBase
{
    private IActionResult Bad(string message) => BadRequest(new { message });

    private async Task<IActionResult> Run(Func<Task<IActionResult>> action)
    {
        try { return await action(); }
        catch (LedgerException e) { return Bad(e.Message); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23514" or "P0001" } pg)
        {
            return Conflict(new { message = "The database refused this change: " + pg.MessageText });
        }
    }

    private static bool TwoDecimals(decimal v) => decimal.Round(v, 2) == v;
    private static bool BadMoney(decimal v) => v < 0m || v > 100_000_000_000m || !TwoDecimals(v);

    private DateOnly? ParseDate(string? s) => DateOnly.TryParseExact(s, "yyyy-MM-dd", out var d) ? d : null;

    // The date must be inside the books: from the start date up to today.
    private async Task<(DateOnly Date, string? Error)> BookDateAsync(string? text)
    {
        var start = await ledger.RequireStartAsync();
        var d = ParseDate(text);
        if (d is null) return (default, "Choose a valid date.");
        if (d < start) return (default, $"The date cannot be before the start date ({start:yyyy-MM-dd}).");
        if (d > time.Today()) return (default, "The date cannot be in the future.");
        return (d.Value, null);
    }

    private async Task<DateOnly> TodayInBooksAsync()
    {
        var start = await ledger.RequireStartAsync();
        return time.Today() < start ? start : time.Today();
    }

    // ================================================================== expenses
    [HttpGet("expenses")]
    public async Task<IActionResult> Expenses([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var q = db.Expenses.AsNoTracking().AsQueryable();
        if (from.HasValue) { var f = DateOnly.FromDateTime(from.Value); q = q.Where(e => e.ExpenseDate >= f); }
        if (to.HasValue) { var t = DateOnly.FromDateTime(to.Value); q = q.Where(e => e.ExpenseDate <= t); }
        return Ok(await q.OrderByDescending(e => e.ExpenseDate).ThenByDescending(e => e.CreatedAt).ThenBy(e => e.Id).Select(e => new
        {
            e.Id,
            e.ExpenseDate,
            Account = e.Account!.Code + " " + e.Account.Name,
            e.Amount,
            e.VatAmount,
            e.Payee,
            e.Description,
            e.Method,
            e.Reference,
            Voided = e.VoidedAt != null,
            e.VoidReason
        }).ToPagedAsync(page, pageSize));
    }

    [HttpPost("expenses")]
    public Task<IActionResult> AddExpense(ExpenseRequest r) => Run(async () =>
    {
        var (date, error) = await BookDateAsync(r.Date);
        if (error is not null) return Bad(error);
        var account = await db.Accounts.FirstOrDefaultAsync(a => a.Code == r.AccountCode && a.IsActive && a.Type == AccountType.Expense);
        if (account is null) return Bad("Choose an expense category.");
        if (r.Amount <= 0m || BadMoney(r.Amount)) return Bad("Enter the amount (more than 0, at most 2 decimals).");
        if (BadMoney(r.VatAmount) || r.VatAmount > r.Amount) return Bad("VAT must be between 0 and the amount.");
        if (r.Method is not ("Cash" or "Bank")) return Bad("Choose how it was paid: cash or bank.");
        var description = (r.Description ?? "").Trim();
        if (description.Length < 3 || description.Length > 300) return Bad("Describe the expense (3 to 300 characters).");

        var user = User.UserId();
        var e = new Expense
        {
            Id = Guid.NewGuid(),
            ExpenseDate = date,
            AccountId = account.Id,
            Amount = r.Amount,
            VatAmount = r.VatAmount,
            Payee = r.Payee?.Trim(),
            Description = description,
            Method = r.Method,
            Reference = r.Reference?.Trim(),
            CreatedBy = user
        };
        db.Expenses.Add(e);
        await ledger.AddAsync(date, $"Expense: {description}", "Expense", e.Id, user, new[]
        {
            new JLine(account.Code, r.Amount, 0m), new JLine(Acc.VatInput, r.VatAmount, 0m),
            new JLine(Acc.ForMethod(r.Method), 0m, r.Amount + r.VatAmount)
        });
        Audit.Log(db, user, "expense.create", "expense", e.Id.ToString(), new { account = account.Code, r.Amount, r.VatAmount, r.Method });
        await db.SaveChangesAsync();
        return Ok(new { e.Id });
    });

    [HttpPost("expenses/{id:guid}/void")]
    public Task<IActionResult> VoidExpense(Guid id, ReasonRequest r) => Run(async () =>
    {
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give a reason (at least 3 characters).");
        var e = await db.Expenses.FirstOrDefaultAsync(x => x.Id == id);
        if (e is null) return NotFound();
        if (e.VoidedAt is not null) return Bad("This expense is already voided.");
        await ReverseSourceAsync("Expense", id, reason);
        e.VoidedAt = DateTime.UtcNow; e.VoidedBy = User.UserId(); e.VoidReason = reason;
        Audit.Log(db, User.UserId(), "expense.void", "expense", id.ToString(), new { reason });
        await db.SaveChangesAsync();
        return NoContent();
    });

    // Adds the reversing entry for the entry that was posted from a document.
    private async Task ReverseSourceAsync(string sourceType, Guid sourceId, string reason)
    {
        var original = await db.JournalEntries.Include(x => x.Lines)
            .FirstOrDefaultAsync(x => x.SourceType == sourceType && x.SourceId == sourceId)
            ?? throw new LedgerException("The accounting entry for this document was not found.");
        await ledger.ReverseAsync(original, reason, User.UserId(), await TodayInBooksAsync());
    }

    // ================================================================== suppliers
    private async Task<Dictionary<Guid, decimal>> OwedAsync()
    {
        var bought = await db.Purchases.AsNoTracking().Where(p => p.VoidedAt == null)
            .GroupBy(p => p.SupplierId).Select(g => new { Id = g.Key, T = g.Sum(x => x.Total) }).ToListAsync();
        var paid = await db.SupplierPayments.AsNoTracking().Where(p => p.VoidedAt == null)
            .GroupBy(p => p.SupplierId).Select(g => new { Id = g.Key, T = g.Sum(x => x.Amount) }).ToListAsync();
        var d = bought.ToDictionary(x => x.Id, x => x.T);
        foreach (var p in paid) d[p.Id] = d.GetValueOrDefault(p.Id) - p.T;
        return d;
    }

    [HttpGet("suppliers")]
    public async Task<IActionResult> Suppliers()
    {
        var owed = await OwedAsync();
        var list = await db.Suppliers.AsNoTracking().OrderBy(s => s.Name).ToListAsync();
        return Ok(list.Select(s => new { s.Id, s.Name, s.Phone, s.Tin, s.Address, s.IsActive, owed = owed.GetValueOrDefault(s.Id) }));
    }

    private string? SupplierProblem(SupplierRequest r)
    {
        if ((r.Name ?? "").Trim().Length < 2 || r.Name!.Trim().Length > 150) return "Enter the supplier name.";
        if (!string.IsNullOrWhiteSpace(r.Tin) && !Regex.IsMatch(r.Tin.Trim(), "^[0-9]{10}$")) return "A TIN has 10 digits.";
        if ((r.Phone?.Length ?? 0) > 30 || (r.Address?.Length ?? 0) > 200) return "A value is too long.";
        return null;
    }

    [HttpPost("suppliers")]
    public async Task<IActionResult> AddSupplier(SupplierRequest r)
    {
        var problem = SupplierProblem(r);
        if (problem is not null) return Bad(problem);
        var s = new Supplier { Id = Guid.NewGuid(), Name = r.Name.Trim(), Phone = r.Phone?.Trim(), Tin = r.Tin?.Trim(), Address = r.Address?.Trim() };
        db.Suppliers.Add(s);
        Audit.Log(db, User.UserId(), "supplier.create", "supplier", s.Id.ToString(), new { s.Name });
        await db.SaveChangesAsync();
        return Ok(new { s.Id });
    }

    [HttpPut("suppliers/{id:guid}")]
    public async Task<IActionResult> UpdateSupplier(Guid id, SupplierRequest r)
    {
        var problem = SupplierProblem(r);
        if (problem is not null) return Bad(problem);
        var s = await db.Suppliers.FirstOrDefaultAsync(x => x.Id == id);
        if (s is null) return NotFound();
        s.Name = r.Name.Trim(); s.Phone = r.Phone?.Trim(); s.Tin = r.Tin?.Trim(); s.Address = r.Address?.Trim();
        Audit.Log(db, User.UserId(), "supplier.update", "supplier", id.ToString(), new { s.Name });
        await db.SaveChangesAsync();
        return NoContent();
    }

    // ================================================================== purchases (stock in from a supplier)
    [HttpGet("purchases")]
    public async Task<IActionResult> Purchases([FromQuery] Guid? supplierId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var q = db.Purchases.AsNoTracking().AsQueryable();
        if (supplierId.HasValue) q = q.Where(p => p.SupplierId == supplierId.Value);
        if (from.HasValue) { var f = DateOnly.FromDateTime(from.Value); q = q.Where(p => p.PurchaseDate >= f); }
        if (to.HasValue) { var t = DateOnly.FromDateTime(to.Value); q = q.Where(p => p.PurchaseDate <= t); }
        return Ok(await q.OrderByDescending(p => p.PurchaseDate).ThenByDescending(p => p.CreatedAt).ThenBy(p => p.Id).Select(p => new
        {
            p.Id,
            p.PurchaseDate,
            Supplier = p.Supplier!.Name,
            p.SupplierId,
            p.InvoiceRef,
            p.Subtotal,
            p.VatAmount,
            p.Total,
            Paid = db.SupplierPayments.Where(x => x.PurchaseId == p.Id && x.VoidedAt == null).Sum(x => (decimal?)x.Amount) ?? 0m,
            Voided = p.VoidedAt != null,
            p.VoidReason,
            Items = p.Items.Select(i => new { Product = i.Product!.Name, i.Quantity, i.UnitCost, i.LineTotal }).ToList()
        }).ToPagedAsync(page, pageSize));
    }

    [HttpPost("purchases")]
    public Task<IActionResult> AddPurchase(PurchaseRequest r) => Run(async () =>
    {
        var (date, error) = await BookDateAsync(r.Date);
        if (error is not null) return Bad(error);
        var supplier = await db.Suppliers.FirstOrDefaultAsync(s => s.Id == r.SupplierId && s.IsActive);
        if (supplier is null) return Bad("Choose a supplier.");
        if (r.Items is null || r.Items.Count == 0 || r.Items.Count > 100) return Bad("Add 1 to 100 products.");
        if (r.Items.Select(i => i.ProductId).Distinct().Count() != r.Items.Count) return Bad("List each product only once.");
        if (r.Items.Any(i => i.Quantity <= 0 || i.Quantity > 1_000_000 || BadMoney(i.UnitCost))) return Bad("Check the quantities and unit costs.");
        if (BadMoney(r.VatAmount)) return Bad("VAT must be zero or more, with at most 2 decimals.");

        var ids = r.Items.Select(i => i.ProductId).ToList();
        var products = await db.Products.Where(p => ids.Contains(p.Id)).ToListAsync();
        if (products.Count != ids.Count) return Bad("One of the products no longer exists.");

        var user = User.UserId();
        var purchase = new Purchase
        {
            Id = Guid.NewGuid(),
            SupplierId = supplier.Id,
            InvoiceRef = r.InvoiceRef?.Trim(),
            PurchaseDate = date,
            VatAmount = r.VatAmount,
            Notes = r.Notes?.Trim(),
            CreatedBy = user
        };
        foreach (var line in r.Items)
        {
            var p = products.First(x => x.Id == line.ProductId);
            purchase.Items.Add(new PurchaseItem
            {
                Id = Guid.NewGuid(),
                ProductId = p.Id,
                Quantity = line.Quantity,
                UnitCost = line.UnitCost,
                LineTotal = line.Quantity * line.UnitCost
            });
            // weighted average cost: later sales use this cost for profit
            var onHand = Math.Max(p.Quantity, 0);
            p.CostPrice = Math.Round((onHand * p.CostPrice + line.Quantity * line.UnitCost) / (onHand + line.Quantity), 2, MidpointRounding.AwayFromZero);
            db.StockMovements.Add(new StockMovement
            {
                Id = Guid.NewGuid(),
                ProductId = p.Id,
                ChangeQty = line.Quantity,
                Reason = "Restock",
                PurchaseId = purchase.Id,
                UnitCost = line.UnitCost,
                UserId = user
            });
        }
        purchase.Subtotal = purchase.Items.Sum(i => i.LineTotal);
        purchase.Total = purchase.Subtotal + purchase.VatAmount;
        db.Purchases.Add(purchase);

        await ledger.AddAsync(date, $"Purchase from {supplier.Name} {purchase.InvoiceRef}".Trim(), "Purchase", purchase.Id, user, new[]
        {
            new JLine(Acc.Inventory, purchase.Subtotal, 0m), new JLine(Acc.VatInput, purchase.VatAmount, 0m),
            new JLine(Acc.Payable, 0m, purchase.Total)
        });
        Audit.Log(db, user, "purchase.create", "purchase", purchase.Id.ToString(), new { supplier = supplier.Name, purchase.Total, items = purchase.Items.Count });
        await db.SaveChangesAsync();
        return Ok(new { purchase.Id, purchase.Total });
    });

    [HttpPost("purchases/{id:guid}/void")]
    public Task<IActionResult> VoidPurchase(Guid id, ReasonRequest r) => Run(async () =>
    {
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give a reason (at least 3 characters).");
        var p = await db.Purchases.Include(x => x.Items).FirstOrDefaultAsync(x => x.Id == id);
        if (p is null) return NotFound();
        if (p.VoidedAt is not null) return Bad("This purchase is already voided.");
        if (await db.SupplierPayments.AnyAsync(x => x.PurchaseId == id && x.VoidedAt == null))
            return Bad("Void the payments made for this purchase first.");

        var user = User.UserId();
        foreach (var i in p.Items)
            db.StockMovements.Add(new StockMovement
            {
                Id = Guid.NewGuid(),
                ProductId = i.ProductId,
                ChangeQty = -i.Quantity,
                Reason = "Adjustment",
                PurchaseId = id,
                UnitCost = i.UnitCost,
                UserId = user
            });
        await ReverseSourceAsync("Purchase", id, reason);
        p.VoidedAt = DateTime.UtcNow; p.VoidedBy = user; p.VoidReason = reason;
        Audit.Log(db, user, "purchase.void", "purchase", id.ToString(), new { reason });
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23514" })
        {
            return Conflict(new { message = "Some of this stock has already been sold, so it cannot be removed. Record a stock adjustment instead." });
        }
        return NoContent();
    });

    // ================================================================== supplier payments
    [HttpGet("supplier-payments")]
    public async Task<IActionResult> SupplierPayments([FromQuery] Guid? supplierId, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var q = db.SupplierPayments.AsNoTracking().AsQueryable();
        if (supplierId.HasValue) q = q.Where(p => p.SupplierId == supplierId.Value);
        return Ok(await q.OrderByDescending(p => p.PaidDate).ThenByDescending(p => p.CreatedAt).ThenBy(p => p.Id).Select(p => new
        {
            p.Id,
            p.PaidDate,
            Supplier = db.Suppliers.Where(s => s.Id == p.SupplierId).Select(s => s.Name).FirstOrDefault(),
            p.PurchaseId,
            p.Amount,
            p.Method,
            p.Reference,
            Voided = p.VoidedAt != null,
            p.VoidReason
        }).ToPagedAsync(page, pageSize));
    }

    [HttpPost("supplier-payments")]
    public Task<IActionResult> AddSupplierPayment(SupplierPaymentRequest r) => Run(async () =>
    {
        var (date, error) = await BookDateAsync(r.Date);
        if (error is not null) return Bad(error);
        var supplier = await db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == r.SupplierId);
        if (supplier is null) return Bad("Choose a supplier.");
        if (r.Amount <= 0m || BadMoney(r.Amount)) return Bad("Enter the amount (more than 0, at most 2 decimals).");
        if (r.Method is not ("Cash" or "Bank")) return Bad("Choose how it was paid: cash or bank.");

        var owed = (await OwedAsync()).GetValueOrDefault(supplier.Id);
        if (r.Amount > owed) return Bad($"You owe this supplier {owed:N2}. The payment is larger than that.");
        if (r.PurchaseId.HasValue)
        {
            var purchase = await db.Purchases.AsNoTracking().FirstOrDefaultAsync(p => p.Id == r.PurchaseId && p.SupplierId == supplier.Id && p.VoidedAt == null);
            if (purchase is null) return Bad("Choose one of this supplier's purchases.");
            var paid = await db.SupplierPayments.Where(p => p.PurchaseId == purchase.Id && p.VoidedAt == null).SumAsync(p => (decimal?)p.Amount) ?? 0m;
            if (r.Amount > purchase.Total - paid) return Bad($"Only {purchase.Total - paid:N2} is still unpaid on that purchase.");
        }

        var user = User.UserId();
        var pay = new SupplierPayment
        {
            Id = Guid.NewGuid(),
            SupplierId = supplier.Id,
            PurchaseId = r.PurchaseId,
            Amount = r.Amount,
            Method = r.Method,
            Reference = r.Reference?.Trim(),
            PaidDate = date,
            CreatedBy = user
        };
        db.SupplierPayments.Add(pay);
        await ledger.AddAsync(date, $"Payment to {supplier.Name}", "SupplierPayment", pay.Id, user, new[]
        {
            new JLine(Acc.Payable, r.Amount, 0m), new JLine(Acc.ForMethod(r.Method), 0m, r.Amount)
        });
        Audit.Log(db, user, "supplier-payment.create", "supplier-payment", pay.Id.ToString(), new { supplier = supplier.Name, r.Amount, r.Method });
        await db.SaveChangesAsync();
        return Ok(new { pay.Id });
    });

    [HttpPost("supplier-payments/{id:guid}/void")]
    public Task<IActionResult> VoidSupplierPayment(Guid id, ReasonRequest r) => Run(async () =>
    {
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give a reason (at least 3 characters).");
        var p = await db.SupplierPayments.FirstOrDefaultAsync(x => x.Id == id);
        if (p is null) return NotFound();
        if (p.VoidedAt is not null) return Bad("This payment is already voided.");
        await ReverseSourceAsync("SupplierPayment", id, reason);
        p.VoidedAt = DateTime.UtcNow; p.VoidedBy = User.UserId(); p.VoidReason = reason;
        Audit.Log(db, User.UserId(), "supplier-payment.void", "supplier-payment", id.ToString(), new { reason });
        await db.SaveChangesAsync();
        return NoContent();
    });

    // ================================================================== sales returns and cancellations
    [HttpGet("returns")]
    public async Task<IActionResult> Returns([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var q = db.SaleReturns.AsNoTracking().AsQueryable();
        if (from.HasValue) { var s = time.DayRangeUtc(DateOnly.FromDateTime(from.Value)).StartUtc; q = q.Where(r => r.CreatedAt >= s); }
        if (to.HasValue) { var e = time.DayRangeUtc(DateOnly.FromDateTime(to.Value)).EndUtc; q = q.Where(r => r.CreatedAt < e); }
        return Ok(await q.OrderByDescending(r => r.CreatedAt).ThenBy(r => r.Id).Select(r => new
        {
            r.Id,
            r.CreatedAt,
            r.SaleId,
            Invoice = db.Sales.IgnoreQueryFilters().Where(s => s.Id == r.SaleId).Select(s => s.InvoiceNo).FirstOrDefault(),
            ProcessedBy = db.Users.Where(u => u.Id == r.ProcessedBy).Select(u => u.FullName).FirstOrDefault(),
            r.Reason,
            r.Subtotal,
            r.VatAmount,
            r.RefundAmount,
            r.RefundMethod,
            r.Restocked,
            Items = r.Items.Count
        }).ToPagedAsync(page, pageSize));
    }

    // Find a sale by invoice number and show what can still be returned.
    [HttpGet("sale-lookup")]
    public async Task<IActionResult> SaleLookup([FromQuery] string invoice)
    {
        var no = (invoice ?? "").Trim();
        if (no.Length < 3) return Bad("Type the invoice number.");
        var sale = await db.Sales.IgnoreQueryFilters().AsNoTracking().Include(s => s.Items)
            .FirstOrDefaultAsync(s => s.InvoiceNo == no);
        if (sale is null) return NotFound(new { message = "No sale has that invoice number." });

        var itemIds = sale.Items.Select(i => i.Id).ToList();
        var returned = await db.SaleReturnItems.AsNoTracking().Where(ri => itemIds.Contains(ri.SaleItemId))
            .GroupBy(ri => ri.SaleItemId).Select(g => new { Id = g.Key, Qty = g.Sum(x => x.Quantity) }).ToListAsync();
        var refunded = await db.SaleReturns.AsNoTracking().Where(r => r.SaleId == sale.Id).SumAsync(r => (decimal?)r.RefundAmount) ?? 0m;
        return Ok(new
        {
            sale.Id,
            sale.InvoiceNo,
            sale.CreatedAt,
            sale.Total,
            sale.AmountPaid,
            sale.IsLoan,
            sale.WantsReceipt,
            Cancelled = sale.CancelledAt != null,
            Refunded = refunded,
            Refundable = sale.AmountPaid - refunded,
            Items = sale.Items.OrderBy(i => i.ProductName).Select(i => new
            {
                SaleItemId = i.Id,
                i.ProductName,
                i.ProductSku,
                i.Quantity,
                ReturnedQty = returned.FirstOrDefault(x => x.Id == i.Id)?.Qty ?? 0,
                i.UnitPrice,
                i.VatAmount,
                i.LineTotal
            })
        });
    }

    private static decimal VatShare(SaleItem i, int units) =>
        Math.Round(i.VatAmount * units / i.Quantity, 2, MidpointRounding.AwayFromZero);

    [HttpPost("returns")]
    public Task<IActionResult> AddReturn(ReturnRequest r) => Run(async () =>
    {
        await ledger.RequireStartAsync();
        await ledger.SyncAsync(force: true);
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give the reason for the return (at least 3 characters).");
        if (r.RefundMethod is not ("Cash" or "Bank")) return Bad("Choose how the refund is paid: cash or bank.");
        if (r.Items is null || r.Items.Count == 0 || r.Items.Any(i => i.Quantity <= 0)) return Bad("Choose the items and quantities to return.");

        var sale = await db.Sales.Include(s => s.Items).FirstOrDefaultAsync(s => s.Id == r.SaleId);   // cancelled sales are filtered out
        if (sale is null) return Bad("That sale was not found, or it is cancelled.");
        var itemIds = sale.Items.Select(i => i.Id).ToList();
        var returned = await db.SaleReturnItems.Where(ri => itemIds.Contains(ri.SaleItemId))
            .GroupBy(ri => ri.SaleItemId).Select(g => new { Id = g.Key, Qty = g.Sum(x => x.Quantity) }).ToListAsync();

        var user = User.UserId();
        var ret = new SaleReturn
        {
            Id = Guid.NewGuid(),
            SaleId = sale.Id,
            ProcessedBy = user,
            Reason = reason,
            RefundMethod = r.RefundMethod,
            Reference = r.Reference?.Trim(),
            Restocked = r.Restock
        };
        decimal subtotal = 0m, vat = 0m, cost = 0m;
        foreach (var line in r.Items.GroupBy(i => i.SaleItemId).Select(g => new { Id = g.Key, Qty = g.Sum(x => x.Quantity) }))
        {
            var item = sale.Items.FirstOrDefault(i => i.Id == line.Id);
            if (item is null) return Bad("One of the items is not on that sale.");
            var already = returned.FirstOrDefault(x => x.Id == item.Id)?.Qty ?? 0;
            if (line.Qty > item.Quantity - already)
                return Bad($"{item.ProductName}: only {item.Quantity - already} can still be returned.");

            var price = line.Qty * item.UnitPrice;
            var lineVat = VatShare(item, already + line.Qty) - VatShare(item, already);   // exact even over several returns
            subtotal += price; vat += lineVat; cost += line.Qty * item.UnitCost;
            ret.Items.Add(new SaleReturnItem { Id = Guid.NewGuid(), SaleItemId = item.Id, Quantity = line.Qty, Amount = price + lineVat });
            if (r.Restock)
                db.StockMovements.Add(new StockMovement
                {
                    Id = Guid.NewGuid(),
                    ProductId = item.ProductId,
                    ChangeQty = line.Qty,
                    Reason = "Return",
                    SaleId = sale.Id,
                    SaleItemId = item.Id,
                    UserId = user,
                    UnitCost = item.UnitCost
                });
        }
        ret.Subtotal = subtotal; ret.VatAmount = vat; ret.RefundAmount = subtotal + vat;

        var refundedBefore = await db.SaleReturns.Where(x => x.SaleId == sale.Id).SumAsync(x => (decimal?)x.RefundAmount) ?? 0m;
        var refundable = sale.AmountPaid - refundedBefore;
        if (ret.RefundAmount > refundable)
            return Bad($"The customer has paid {sale.AmountPaid:N2} on this sale and {refundedBefore:N2} was already refunded, so at most {refundable:N2} can be refunded. "
                       + (sale.IsLoan ? "Record the customer's loan payments first." : ""));

        db.SaleReturns.Add(ret);
        await ledger.AddAsync(await TodayInBooksAsync(), $"Return on {sale.InvoiceNo}: {reason}", "Return", ret.Id, user, new[]
        {
            new JLine(Acc.Returns, subtotal, 0m), new JLine(Acc.VatOutput, vat, 0m),
            new JLine(Acc.ForMethod(r.RefundMethod), 0m, ret.RefundAmount),
            new JLine(Acc.Inventory, r.Restock ? cost : 0m, 0m), new JLine(Acc.Cogs, 0m, r.Restock ? cost : 0m)
        });
        Audit.Log(db, user, "return.create", "return", ret.Id.ToString(), new { sale = sale.InvoiceNo, ret.RefundAmount, r.Restock, reason });
        await db.SaveChangesAsync();
        return Ok(new { ret.Id, ret.RefundAmount });
    });

    // Cancel a whole cash sale that should never have happened: stock goes back, the money is refunded and the
    // sale and its payments are reversed in the books. The sale stays on record, marked cancelled.
    [HttpPost("sales/{id:guid}/cancel")]
    public Task<IActionResult> CancelSale(Guid id, ReasonRequest r) => Run(async () =>
    {
        var start = await ledger.RequireStartAsync();
        await ledger.SyncAsync(force: true);
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give a reason (at least 3 characters).");

        var sale = await db.Sales.IgnoreQueryFilters().Include(s => s.Items).Include(s => s.Payments).FirstOrDefaultAsync(s => s.Id == id);
        if (sale is null) return NotFound();
        if (sale.CancelledAt is not null) return Bad("This sale is already cancelled.");
        if (sale.IsLoan) return Bad("Credit (loan) sales cannot be cancelled. Use a return for the goods taken back.");
        if (await db.SaleReturns.AnyAsync(x => x.SaleId == id)) return Bad("This sale already has a return. Use another return for the rest.");
        if (ledger.LocalDate(sale.CreatedAt) < start) return Bad("This sale is from before the start date of the books. Use a return instead.");

        var user = User.UserId();
        var paymentIds = sale.Payments.Select(p => p.Id).ToList();
        var originals = await db.JournalEntries.Include(e => e.Lines)
            .Where(e => (e.SourceType == "Sale" && e.SourceId == id) || (e.SourceType == "Payment" && e.SourceId != null && paymentIds.Contains(e.SourceId.Value)))
            .ToListAsync();
        if (!originals.Any(e => e.SourceType == "Sale")) return Bad("The accounting entry for this sale was not found.");

        var date = await TodayInBooksAsync();
        foreach (var e in originals) await ledger.ReverseAsync(e, $"Sale {sale.InvoiceNo} cancelled: {reason}", user, date);
        foreach (var i in sale.Items)
            db.StockMovements.Add(new StockMovement
            {
                Id = Guid.NewGuid(),
                ProductId = i.ProductId,
                ChangeQty = i.Quantity,
                Reason = "Return",
                SaleId = sale.Id,
                SaleItemId = i.Id,
                UserId = user,
                UnitCost = i.UnitCost
            });
        sale.CancelledAt = DateTime.UtcNow; sale.CancelledBy = user; sale.CancelReason = reason;
        Audit.Log(db, user, "sale.cancel", "sale", id.ToString(), new { sale.InvoiceNo, sale.Total, reason });
        await db.SaveChangesAsync();
        return NoContent();
    });
}