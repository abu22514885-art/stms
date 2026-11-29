using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using StockApi.Data;
using StockApi.Services;

namespace StockApi.Controllers;

public record SetupRequest(string StartDate, decimal Cash, decimal Bank, decimal Receivable, decimal Inventory, decimal Payable);
public record NewAccountRequest(string Code, string Name);
public record ManualLine(string AccountCode, decimal Debit, decimal Credit, string? Memo);
public record ManualEntryRequest(string Date, string Memo, List<ManualLine> Lines);
public record ReasonRequest(string Reason);
public record TaxSettingsRequest(string? VatRegistered, string? VatNumber, string? TaxpayerName, string? FilingFrequency,
    decimal? VatThreshold, string? FiscalYearStart);

// Admin only. Statements, ledger, journal, tax settings and the audit log.
[ApiController]
[Route("api/finance")]
[Authorize(Roles = Roles.Admin)]
[EnableRateLimiting("heavy")]
public class FinanceController(AppDbContext db, LedgerService ledger, FinanceReportService fin, ReportPdfService pdf,
    SettingsService settings, TimeService time) : ControllerBase
{
    private IActionResult Bad(string message) => BadRequest(new { message });

    private async Task<IActionResult> Run(Func<Task<IActionResult>> action)
    {
        try { return await action(); }
        catch (LedgerException e) { return Bad(e.Message); }
    }

    private async Task SetAsync(string key, string value)
    {
        var row = await db.Settings.FirstOrDefaultAsync(s => s.Key == key);
        if (row is null) db.Settings.Add(new Setting { Key = key, Value = value });
        else row.Value = value;
    }

    private static bool TwoDecimals(decimal v) => decimal.Round(v, 2) == v;

    // ------------------------------------------------------------------ set-up
    [HttpGet("status")]
    public async Task<IActionResult> Status()
    {
        var start = await ledger.StartAsync();
        return Ok(new { started = start.HasValue, startDate = start?.ToString("yyyy-MM-dd"), today = time.Today().ToString("yyyy-MM-dd") });
    }

    // Suggested opening figures for a start date: stock at cost and unpaid loans before that day.
    [HttpGet("setup")]
    public async Task<IActionResult> SetupSuggestion([FromQuery] DateTime? date)
    {
        var d = date.HasValue ? DateOnly.FromDateTime(date.Value) : time.Today();
        var startUtc = time.DayRangeUtc(d).StartUtc;

        var moved = await db.StockMovements.IgnoreQueryFilters().AsNoTracking().Where(m => m.CreatedAt >= startUtc)
            .GroupBy(m => m.ProductId).Select(g => new { Id = g.Key, Qty = g.Sum(m => m.ChangeQty) }).ToListAsync();
        var products = await db.Products.AsNoTracking().Select(p => new { p.Id, p.Quantity, p.CostPrice }).ToListAsync();
        var inventory = products.Sum(p => Math.Max(0, p.Quantity - (moved.FirstOrDefault(x => x.Id == p.Id)?.Qty ?? 0)) * p.CostPrice);

        var loanTotal = await db.Sales.AsNoTracking().Where(s => s.IsLoan && s.CreatedAt < startUtc).SumAsync(s => (decimal?)s.Total) ?? 0m;
        var repaid = await db.Payments.AsNoTracking().Where(p => p.PaidAt < startUtc && p.Sale!.IsLoan && p.Sale.CreatedAt < startUtc)
            .SumAsync(p => (decimal?)(p.Amount - p.PenaltyPortion)) ?? 0m;
        return Ok(new { date = d.ToString("yyyy-MM-dd"), inventory = Math.Round(inventory, 2), receivable = Math.Round(loanTotal - repaid, 2) });
    }

    // One time only: choose the start date and enter the balances at the start of that day.
    [HttpPost("setup")]
    public Task<IActionResult> DoSetup(SetupRequest r) => Run(async () =>
    {
        if (await ledger.StartAsync() is not null) return Conflict(new { message = "Finance is already set up." });
        if (!DateOnly.TryParseExact(r.StartDate, "yyyy-MM-dd", out var start)) return Bad("Choose a valid start date.");
        if (start > time.Today()) return Bad("The start date cannot be in the future.");
        if (start < time.Today().AddYears(-5)) return Bad("The start date is too far in the past.");
        foreach (var v in new[] { r.Cash, r.Bank, r.Receivable, r.Inventory, r.Payable })
            if (v < 0m || v > 100_000_000_000m || !TwoDecimals(v)) return Bad("Amounts must be zero or more, with at most 2 decimals.");

        var assets = r.Cash + r.Bank + r.Receivable + r.Inventory;
        var capital = assets - r.Payable;                          // what is left for the owner
        var user = User.UserId();
        await ledger.AddAsync(start, "Opening balances", "Opening", null, user, new[]
        {
            new JLine(Acc.Cash, r.Cash, 0m), new JLine(Acc.Bank, r.Bank, 0m),
            new JLine(Acc.Receivable, r.Receivable, 0m), new JLine(Acc.Inventory, r.Inventory, 0m),
            new JLine(Acc.Payable, 0m, r.Payable),
            capital >= 0m ? new JLine(Acc.Capital, 0m, capital) : new JLine(Acc.Capital, -capital, 0m)
        });
        await SetAsync("ledger_start_date", start.ToString("yyyy-MM-dd"));
        Audit.Log(db, user, "finance.setup", "finance", null, new { start = start.ToString("yyyy-MM-dd"), r.Cash, r.Bank, r.Receivable, r.Inventory, r.Payable });
        await db.SaveChangesAsync();
        await ledger.SyncAsync(force: true);
        return Ok(new { startDate = start.ToString("yyyy-MM-dd") });
    });

    // ------------------------------------------------------------------ chart of accounts
    [HttpGet("accounts")]
    public async Task<IActionResult> Accounts([FromQuery] string? type)
    {
        var q = db.Accounts.AsNoTracking().Where(a => a.IsActive);
        if (!string.IsNullOrWhiteSpace(type)) q = q.Where(a => a.Type == type);
        return Ok(await q.OrderBy(a => a.Code).Select(a => new { a.Id, a.Code, a.Name, a.Type, a.IsSystem }).ToListAsync());
    }

    // Admins can add their own expense categories (codes 6000 to 6999).
    [HttpPost("accounts")]
    public async Task<IActionResult> AddAccount(NewAccountRequest r)
    {
        var code = (r.Code ?? "").Trim();
        var name = (r.Name ?? "").Trim();
        if (!Regex.IsMatch(code, "^6[0-9]{3}$")) return Bad("Expense account codes are 4 digits starting with 6, for example 6070.");
        if (name.Length < 2 || name.Length > 100) return Bad("Enter a name for the account.");
        if (await db.Accounts.AnyAsync(a => a.Code == code)) return Conflict(new { message = "That account code already exists." });
        var a = new Account { Code = code, Name = name, Type = AccountType.Expense };
        db.Accounts.Add(a);
        Audit.Log(db, User.UserId(), "account.create", "account", code, new { code, name });
        await db.SaveChangesAsync();
        return Ok(new { a.Id, a.Code, a.Name, a.Type });
    }

    // ------------------------------------------------------------------ journal
    [HttpGet("journal")]
    public async Task<IActionResult> Journal([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? source,
        [FromQuery] string? q, [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        await ledger.SyncAsync();
        var query = db.JournalEntries.AsNoTracking().AsQueryable();
        if (from.HasValue) { var f = DateOnly.FromDateTime(from.Value); query = query.Where(e => e.EntryDate >= f); }
        if (to.HasValue) { var t = DateOnly.FromDateTime(to.Value); query = query.Where(e => e.EntryDate <= t); }
        if (!string.IsNullOrWhiteSpace(source)) query = query.Where(e => e.SourceType == source);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var text = q.Trim().ToLower();
            query = query.Where(e => e.Memo.ToLower().Contains(text));
        }
        var result = await query.OrderByDescending(e => e.EntryNo).Select(e => new
        {
            e.Id,
            e.EntryNo,
            e.EntryDate,
            e.Memo,
            e.SourceType,
            e.SourceId,
            e.ReversesEntryId,
            Reversed = db.JournalEntries.Any(x => x.ReversesEntryId == e.Id),
            CreatedBy = db.Users.Where(u => u.Id == e.CreatedBy).Select(u => u.FullName).FirstOrDefault(),
            Lines = e.Lines.Select(l => new { Code = l.Account!.Code, Name = l.Account.Name, l.Debit, l.Credit, l.Memo }).ToList()
        }).ToPagedAsync(page, pageSize);
        return Ok(result);
    }

    [HttpPost("journal")]
    public Task<IActionResult> ManualEntry(ManualEntryRequest r) => Run(async () =>
    {
        var start = await ledger.RequireStartAsync();
        if (!DateOnly.TryParseExact(r.Date, "yyyy-MM-dd", out var date)) return Bad("Choose a valid date.");
        if (date < start) return Bad($"Entries cannot be dated before the start date ({start:yyyy-MM-dd}).");
        if (date > time.Today()) return Bad("The date cannot be in the future.");
        var memo = (r.Memo ?? "").Trim();
        if (memo.Length < 3) return Bad("Describe the entry (at least 3 characters).");
        if (r.Lines is null || r.Lines.Count < 2 || r.Lines.Count > 30) return Bad("An entry needs 2 to 30 lines.");
        if (r.Lines.Any(l => !TwoDecimals(l.Debit) || !TwoDecimals(l.Credit) || l.Debit > 100_000_000_000m || l.Credit > 100_000_000_000m))
            return Bad("Amounts can have at most 2 decimals.");

        var entry = await ledger.AddAsync(date, memo, "Manual", null, User.UserId(),
            r.Lines.Select(l => new JLine(l.AccountCode, l.Debit, l.Credit, l.Memo)));
        if (entry is null) return Bad("The entry has no amounts.");
        Audit.Log(db, User.UserId(), "journal.manual", "journal", entry.Id.ToString(), new { memo, lines = r.Lines.Count });
        await db.SaveChangesAsync();
        return Ok(new { entry.Id, entry.EntryNo });
    });

    // Correction by reversal. Only manual entries are reversed here; entries made from a sale, purchase, expense or
    // return are corrected by cancelling or voiding that document, so the document and the books never disagree.
    [HttpPost("journal/{id:guid}/reverse")]
    public Task<IActionResult> Reverse(Guid id, ReasonRequest r) => Run(async () =>
    {
        var start = await ledger.RequireStartAsync();
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) return Bad("Give a reason (at least 3 characters).");
        var e = await db.JournalEntries.Include(x => x.Lines).FirstOrDefaultAsync(x => x.Id == id);
        if (e is null) return NotFound();
        if (e.SourceType != "Manual") return Bad("Only manual entries can be reversed here. Void or cancel the original document instead.");
        var date = time.Today() < start ? start : time.Today();
        var rev = await ledger.ReverseAsync(e, reason, User.UserId(), date);
        Audit.Log(db, User.UserId(), "journal.reverse", "journal", id.ToString(), new { reason, reversal = rev.Id });
        await db.SaveChangesAsync();
        return Ok(new { rev.Id, rev.EntryNo });
    });

    // ------------------------------------------------------------------ overview numbers
    [HttpGet("summary")]
    public Task<IActionResult> Summary([FromQuery] DateTime? from, [FromQuery] DateTime? to) => Run(async () =>
    {
        var start = await ledger.StartAsync();
        if (start is null) return Ok(new { started = false });
        await ledger.SyncAsync(force: true);
        var today = time.Today();
        var f = from.HasValue ? DateOnly.FromDateTime(from.Value) : new DateOnly(today.Year, today.Month, 1);
        var t = to.HasValue ? DateOnly.FromDateTime(to.Value) : today;

        var period = await fin.BalancesAsync(f, t);
        decimal N(List<Bal> b, string c) => b.FirstOrDefault(x => x.Code == c)?.Net ?? 0m;
        var netSales = N(period, Acc.Sales) - N(period, Acc.Returns);
        var cost = period.Where(x => x.Type == AccountType.CostOfSales).Sum(x => x.Net);
        var opex = period.Where(x => x.Type == AccountType.Expense).Sum(x => x.Net);
        var other = period.Where(x => x.Type == AccountType.Revenue && x.Code != Acc.Sales).Sum(x => x.Net);
        var gross = netSales - cost;
        var now = await fin.BalancesAsync(null, today);
        return Ok(new
        {
            started = true,
            startDate = start.Value.ToString("yyyy-MM-dd"),
            from = f.ToString("yyyy-MM-dd"),
            to = t.ToString("yyyy-MM-dd"),
            netSales,
            costOfSales = cost,
            grossProfit = gross,
            operatingExpenses = opex,
            netProfit = gross + other - opex,
            grossMarginPercent = netSales == 0m ? (decimal?)null : Math.Round(gross / netSales * 100m, 1),
            cash = N(now, Acc.Cash),
            bank = N(now, Acc.Bank),
            receivables = N(now, Acc.Receivable),
            inventory = N(now, Acc.Inventory),
            payables = N(now, Acc.Payable),
            vatPayable = N(now, Acc.VatOutput) - N(now, Acc.VatInput)
        });
    });

    // ------------------------------------------------------------------ statements and reports
    private async Task<IActionResult> Respond(ReportDoc doc, string? format, string fileName)
    {
        if (string.Equals(format, "pdf", StringComparison.OrdinalIgnoreCase))
        {
            var company = await settings.GetCompanyAsync();
            return File(pdf.Generate(doc, company), "application/pdf", $"{fileName}.pdf");
        }
        return Ok(doc);
    }

    // kind: income-statement | balance-sheet | cash-flow | trial-balance | ledger | stock-valuation | payables |
    //       supplier-statement | vat | sales-register | purchase-register | reconciliation
    [HttpGet("reports/{kind}")]
    public Task<IActionResult> Report(string kind, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] string? account, [FromQuery] Guid? supplierId, [FromQuery] string? format) => Run(async () =>
        {
            await ledger.RequireStartAsync();
            await ledger.SyncAsync(force: true);
            var today = time.Today();
            var f = from.HasValue ? DateOnly.FromDateTime(from.Value) : new DateOnly(today.Year, today.Month, 1);
            var t = to.HasValue ? DateOnly.FromDateTime(to.Value) : today;
            if (t < f) return Bad("The end date is before the start date.");
            if (t.DayNumber - f.DayNumber > 366 * 5) return Bad("Choose a range of 5 years or less.");
            var name = $"{kind}-{f:yyyyMMdd}-{t:yyyyMMdd}";

            ReportDoc doc;
            switch (kind)
            {
                case "income-statement": doc = await fin.IncomeStatementAsync(f, t); break;
                case "balance-sheet": doc = await fin.BalanceSheetAsync(t); break;
                case "cash-flow": doc = await fin.CashFlowAsync(f, t); break;
                case "trial-balance": doc = await fin.TrialBalanceAsync(t); break;
                case "ledger":
                    if (string.IsNullOrWhiteSpace(account)) return Bad("Choose an account.");
                    doc = await fin.LedgerAsync(account.Trim(), f, t); break;
                case "stock-valuation": doc = await fin.StockValuationAsync(f, t); break;
                case "payables": doc = await fin.PayablesAsync(); break;
                case "supplier-statement":
                    if (supplierId is null) return Bad("Choose a supplier.");
                    doc = await fin.SupplierStatementAsync(supplierId.Value); break;
                case "vat": doc = await fin.VatReportAsync(f, t); break;
                case "sales-register": doc = await fin.SalesRegisterAsync(f, t); break;
                case "purchase-register": doc = await fin.PurchaseRegisterAsync(f, t); break;
                case "reconciliation": doc = await fin.ReconciliationAsync(f, t); break;
                default: return NotFound();
            }
            return await Respond(doc, format, name);
        });

    // ------------------------------------------------------------------ tax settings
    private static readonly Regex FiscalStart = new("^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$", RegexOptions.Compiled);

    [HttpGet("tax-settings")]
    public async Task<IActionResult> GetTax()
    {
        var d = await fin.TaxSettingsAsync();
        var vat = await db.Settings.AsNoTracking().Where(s => s.Key == "vat_rate").Select(s => s.Value).FirstOrDefaultAsync();
        decimal.TryParse(vat, NumberStyles.Number, CultureInfo.InvariantCulture, out var rate);
        var company = await settings.GetCompanyAsync();
        return Ok(new
        {
            vatRegistered = d["tax_vat_registered"],
            vatNumber = d["tax_vat_number"],
            taxpayerName = d["tax_taxpayer_name"],
            filingFrequency = d["tax_filing_frequency"],
            vatThreshold = d["tax_vat_threshold"],
            fiscalYearStart = d["tax_fiscal_year_start"],
            vatRatePercent = rate * 100m,
            companyTin = company.Tin,
            companyName = company.Name,
            suggestedThreshold = 2000000m,
            confirmationNeeded = ConfirmationNeeded
        });
    }

    [HttpPut("tax-settings")]
    public async Task<IActionResult> SaveTax(TaxSettingsRequest r)
    {
        var reg = (r.VatRegistered ?? "").Trim().ToLowerInvariant();
        if (reg is not ("" or "yes" or "no")) return Bad("VAT registration must be yes, no or not set.");
        var freq = (r.FilingFrequency ?? "").Trim().ToLowerInvariant();
        if (freq is not ("" or "monthly" or "quarterly" or "annual")) return Bad("Unknown filing frequency.");
        if (r.VatThreshold is < 0m or > 100_000_000_000m) return Bad("Enter a valid threshold.");
        var fy = (r.FiscalYearStart ?? "").Trim();
        if (fy != "" && !FiscalStart.IsMatch(fy)) return Bad("Fiscal year start must look like 07-08 (month-day).");
        var number = (r.VatNumber ?? "").Trim();
        var payer = (r.TaxpayerName ?? "").Trim();
        if (number.Length > 30 || payer.Length > 150) return Bad("A value is too long.");

        await SetAsync("tax_vat_registered", reg);
        await SetAsync("tax_vat_number", number);
        await SetAsync("tax_taxpayer_name", payer);
        await SetAsync("tax_filing_frequency", freq);
        await SetAsync("tax_vat_threshold", r.VatThreshold?.ToString(CultureInfo.InvariantCulture) ?? "");
        await SetAsync("tax_fiscal_year_start", fy);
        Audit.Log(db, User.UserId(), "tax.settings", "settings", null, new { reg, freq, number, payer });
        await db.SaveChangesAsync();
        return NoContent();
    }

    private static readonly string[] ConfirmationNeeded =
    {
        "VAT registration: confirm with the Ministry of Revenue or an Ethiopian accountant whether this business must be VAT registered under Proclamation 1341/2024, and the current registration threshold. The suggested threshold (ETB 2,000,000) comes from a published summary of the proclamation and is NOT verified.",
        "VAT rate, zero-rated and exempt goods: the system uses the single rate saved in Settings. Confirm the rate and which products are exempt or zero-rated; the system does not separate them yet.",
        "Filing frequency and deadlines for VAT returns, and any penalties: not verified and not built in.",
        "Tax invoice content: confirm the fields every invoice must carry. The receipt shows seller and buyer TIN, items, VAT and a verification QR, but that QR is this system's own code, not a tax-authority code.",
        "Electronic invoicing: an Electronic Invoicing Directive (No. 1142/2026) is reported to exist. Confirm whether and when this business must issue invoices through the authority's system (invoice registration numbers, certified devices). This system does NOT connect to it.",
        "Financial Reporting Proclamation No. 847/2014: confirm which reporting standard and category applies to this business, and whether statements must be audited or filed. The statements here are management accounts, not audited financial statements.",
        "Record keeping: confirm how long books, invoices and stock records must be kept. The database keeps everything and the journal is append-only, but retention and format rules are not verified.",
        "Other taxes are not covered: income tax, withholding tax, payroll income tax and pension, turnover tax. Ask an accountant how these are handled.",
        "Discounts are not supported on sales yet. A discount given at the till is currently recorded by changing the price."
    };

    // ------------------------------------------------------------------ audit log
    [HttpGet("audit")]
    public async Task<IActionResult> AuditLog([FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? entityType,
        [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var q = db.AuditLogs.AsNoTracking().AsQueryable();
        if (from.HasValue) { var s = time.DayRangeUtc(DateOnly.FromDateTime(from.Value)).StartUtc; q = q.Where(a => a.CreatedAt >= s); }
        if (to.HasValue) { var e = time.DayRangeUtc(DateOnly.FromDateTime(to.Value)).EndUtc; q = q.Where(a => a.CreatedAt < e); }
        if (!string.IsNullOrWhiteSpace(entityType)) q = q.Where(a => a.EntityType == entityType);
        var result = await q.OrderByDescending(a => a.CreatedAt).ThenBy(a => a.Id).Select(a => new
        {
            a.Id,
            a.CreatedAt,
            a.Action,
            a.EntityType,
            a.EntityId,
            a.Details,
            User = db.Users.Where(u => u.Id == a.UserId).Select(u => u.FullName).FirstOrDefault()
        }).ToPagedAsync(page, pageSize);
        return Ok(result);
    }
}