using Microsoft.EntityFrameworkCore;
using Npgsql;
using StockApi.Data;

namespace StockApi.Services;

// Account codes used by automatic postings (they are created by phase3_finance.sql).
public static class Acc
{
    public const string Cash = "1000", Bank = "1010", Receivable = "1100", Inventory = "1200", VatInput = "1300",
        Payable = "2000", StockClearing = "2050", VatOutput = "2100", Capital = "3000", Drawings = "3200",
        Sales = "4000", Returns = "4100", Penalty = "4200", Cogs = "5000", StockLoss = "5100";

    // Customers pay by Cash, mobile banking or wallet. Cash goes to the cash account, everything else to bank/mobile money.
    public static string ForMethodType(string? type) => type == "Cash" ? Cash : Bank;
    public static string ForMethod(string? method) => method == "Cash" ? Cash : Bank;
}

public record JLine(string Code, decimal Debit, decimal Credit, string? Memo = null);

// A message that is safe to show to the user.
public class LedgerException(string message) : Exception(message);

// Double-entry bookkeeping on top of the existing sales, payment and stock records.
//  - Sales, payments and stock movements stay the source of truth. SyncAsync turns each of them into ONE journal entry
//    (the database refuses a second entry for the same source), so running it again never duplicates anything.
//  - Documents created in the Finance module (expenses, purchases, returns ...) post their entry in the same transaction.
//  - Journal entries are never edited or deleted. A mistake is corrected with a reversing entry.
public class LedgerService(AppDbContext db, TimeService time, ILogger<LedgerService> log)
{
    private static DateTime _lastSync = DateTime.MinValue;
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private Dictionary<string, int>? _ids;

    public async Task<DateOnly?> StartAsync()
    {
        var v = await db.Settings.AsNoTracking().Where(s => s.Key == "ledger_start_date").Select(s => s.Value).FirstOrDefaultAsync();
        return DateOnly.TryParseExact(v, "yyyy-MM-dd", out var d) ? d : null;
    }

    public async Task<DateOnly> RequireStartAsync() =>
        await StartAsync() ?? throw new LedgerException("Finance is not set up yet. Choose the start date first.");

    public async Task<Dictionary<string, int>> IdsAsync() =>
        _ids ??= await db.Accounts.AsNoTracking().ToDictionaryAsync(a => a.Code, a => a.Id);

    public DateOnly LocalDate(DateTime utc) => DateOnly.FromDateTime(time.ToLocal(utc));

    // Builds a balanced entry and adds it to the context. The caller saves (so it shares the caller's transaction).
    public async Task<JournalEntry?> AddAsync(DateOnly date, string memo, string sourceType, Guid? sourceId, Guid? userId,
        IEnumerable<JLine> lines)
    {
        var ids = await IdsAsync();
        var list = lines.Where(l => l.Debit != 0m || l.Credit != 0m).ToList();
        if (list.Count == 0) return null;
        if (list.Any(l => l.Debit < 0m || l.Credit < 0m || (l.Debit != 0m && l.Credit != 0m)))
            throw new LedgerException("Each line must be either a debit or a credit, with a positive amount.");
        if (list.Count < 2) throw new LedgerException("An entry needs at least two lines.");
        var debit = list.Sum(l => l.Debit);
        var credit = list.Sum(l => l.Credit);
        if (debit != credit) throw new LedgerException($"Debits ({debit:N2}) and credits ({credit:N2}) must be equal.");

        var e = new JournalEntry
        {
            Id = Guid.NewGuid(),
            EntryDate = date,
            Memo = memo.Length > 300 ? memo[..300] : memo,
            SourceType = sourceType,
            SourceId = sourceId,
            CreatedBy = userId
        };
        foreach (var l in list)
        {
            if (!ids.TryGetValue(l.Code, out var accountId)) throw new LedgerException($"Unknown account {l.Code}.");
            e.Lines.Add(new JournalLine { Id = Guid.NewGuid(), AccountId = accountId, Debit = l.Debit, Credit = l.Credit, Memo = l.Memo });
        }
        db.JournalEntries.Add(e);
        return e;
    }

    // The correcting entry: same accounts, debit and credit swapped. The original stays untouched.
    public async Task<JournalEntry> ReverseAsync(JournalEntry original, string reason, Guid userId, DateOnly date)
    {
        if (original.SourceType == "Reversal") throw new LedgerException("A reversing entry cannot be reversed. Post a new entry instead.");
        if (await db.JournalEntries.AnyAsync(e => e.ReversesEntryId == original.Id))
            throw new LedgerException("This entry has already been reversed.");
        var e = new JournalEntry
        {
            Id = Guid.NewGuid(),
            EntryDate = date,
            SourceType = "Reversal",
            SourceId = original.Id,
            ReversesEntryId = original.Id,
            CreatedBy = userId,
            Memo = ($"Reversal of #{original.EntryNo}: {reason}").Length > 300 ? $"Reversal of #{original.EntryNo}" : $"Reversal of #{original.EntryNo}: {reason}"
        };
        foreach (var l in original.Lines)
            e.Lines.Add(new JournalLine { Id = Guid.NewGuid(), AccountId = l.AccountId, Debit = l.Credit, Credit = l.Debit, Memo = l.Memo });
        db.JournalEntries.Add(e);
        return e;
    }

    // ------------------------------------------------------------------ automatic posting of the existing records
    // Everything dated before the start date is NOT posted: it is covered by the opening balances.
    public async Task SyncAsync(bool force = false)
    {
        var start = await StartAsync();
        if (start is null) return;
        if (!force && DateTime.UtcNow - _lastSync < TimeSpan.FromSeconds(60)) return;

        await Gate.WaitAsync();
        try
        {
            if (!force && DateTime.UtcNow - _lastSync < TimeSpan.FromSeconds(60)) return;
            var startUtc = time.DayRangeUtc(start.Value).StartUtc;
            await PostSalesAsync(startUtc);
            await PostPaymentsAsync(startUtc);
            await PostStockAsync(startUtc);
            _lastSync = DateTime.UtcNow;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23505" })
        {
            // another request posted the same source at the same moment: nothing is lost, try again next time
            db.ChangeTracker.Clear();
            log.LogInformation("Ledger sync collided with another sync; it will run again.");
        }
        finally { Gate.Release(); }
    }

    private async Task PostSalesAsync(DateTime startUtc)
    {
        var posted = db.JournalEntries.Where(e => e.SourceType == "Sale" && e.SourceId != null).Select(e => e.SourceId!.Value);
        for (var round = 0; round < 25; round++)
        {
            var sales = await db.Sales.IgnoreQueryFilters().AsNoTracking().Include(s => s.Items)
                .Where(s => s.CreatedAt >= startUtc && (s.Total > 0m || s.Items.Any(i => i.UnitCost > 0m)) && !posted.Contains(s.Id))
                .OrderBy(s => s.CreatedAt).Take(200).ToListAsync();
            if (sales.Count == 0) return;

            foreach (var s in sales)
            {
                var cost = s.Items.Sum(i => i.Quantity * i.UnitCost);
                await AddAsync(LocalDate(s.CreatedAt), $"Sale {s.InvoiceNo}", "Sale", s.Id, s.SalespersonId, new[]
                {
                    new JLine(Acc.Receivable, s.Total, 0m),
                    new JLine(Acc.Sales, 0m, s.Subtotal),
                    new JLine(Acc.VatOutput, 0m, s.VatTotal),
                    new JLine(Acc.Cogs, cost, 0m),
                    new JLine(Acc.Inventory, 0m, cost)
                });
            }
            await db.SaveChangesAsync();
        }
    }

    private async Task PostPaymentsAsync(DateTime startUtc)
    {
        var posted = db.JournalEntries.Where(e => e.SourceType == "Payment" && e.SourceId != null).Select(e => e.SourceId!.Value);
        for (var round = 0; round < 25; round++)
        {
            var pays = await db.Payments.AsNoTracking().Include(p => p.PaymentMethod).Include(p => p.Sale)
                .Where(p => p.PaidAt >= startUtc && !posted.Contains(p.Id))
                .OrderBy(p => p.PaidAt).Take(200).ToListAsync();
            if (pays.Count == 0) return;

            foreach (var p in pays)
            {
                var penalty = Math.Min(p.PenaltyPortion, p.Amount);
                await AddAsync(LocalDate(p.PaidAt), $"Payment for {p.Sale?.InvoiceNo}", "Payment", p.Id, p.ReceivedBy, new[]
                {
                    new JLine(Acc.ForMethodType(p.PaymentMethod?.Type), p.Amount, 0m),
                    new JLine(Acc.Receivable, 0m, p.Amount - penalty),
                    new JLine(Acc.Penalty, 0m, penalty)
                });
            }
            await db.SaveChangesAsync();
        }
    }

    // Stock that arrives or leaves without a purchase / sale / return document (new products, quick restock, damage, corrections).
    private async Task PostStockAsync(DateTime startUtc)
    {
        string[] reasons = { "Initial", "Restock", "Adjustment", "Damage" };
        var posted = db.JournalEntries
            .Where(e => (e.SourceType == "StockReceipt" || e.SourceType == "StockAdjustment") && e.SourceId != null)
            .Select(e => e.SourceId!.Value);
        for (var round = 0; round < 25; round++)
        {
            var moves = await db.StockMovements.IgnoreQueryFilters().AsNoTracking().Include(m => m.Product)
                .Where(m => reasons.Contains(m.Reason) && m.PurchaseId == null && m.CreatedAt >= startUtc
                            && (m.UnitCost ?? 0m) > 0m && !posted.Contains(m.Id))
                .OrderBy(m => m.CreatedAt).Take(200).ToListAsync();
            if (moves.Count == 0) return;

            foreach (var m in moves)
            {
                var value = Math.Abs(m.ChangeQty) * m.UnitCost!.Value;
                var receipt = m.Reason is "Initial" or "Restock";
                var name = m.Product?.Name ?? "product";
                if (m.ChangeQty > 0)
                    await AddAsync(LocalDate(m.CreatedAt), $"{m.Reason}: {m.ChangeQty} x {name}",
                        receipt ? "StockReceipt" : "StockAdjustment", m.Id, m.UserId, new[]
                        {
                            new JLine(Acc.Inventory, value, 0m),
                            new JLine(receipt ? Acc.StockClearing : Acc.StockLoss, 0m, value)
                        });
                else
                    await AddAsync(LocalDate(m.CreatedAt), $"{m.Reason}: {m.ChangeQty} x {name}",
                        receipt ? "StockReceipt" : "StockAdjustment", m.Id, m.UserId, new[]
                        {
                            new JLine(Acc.StockLoss, value, 0m),
                            new JLine(Acc.Inventory, 0m, value)
                        });
            }
            await db.SaveChangesAsync();
        }
    }
}