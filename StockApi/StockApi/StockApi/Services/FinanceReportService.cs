using System.Globalization;
using Microsoft.EntityFrameworkCore;
using StockApi.Data;

namespace StockApi.Services;

public record Bal(string Code, string Name, string Type, decimal Debit, decimal Credit)
{
    public decimal Net => AccountType.DebitNormal(Type) ? Debit - Credit : Credit - Debit;
}

// Financial statements and tax reports. Every number comes from the journal (and, for cross-checks, from the sales,
// purchase and stock tables). They are returned as the same ReportDoc the other reports use, so they print as PDF too.
public class FinanceReportService(AppDbContext db, LedgerService ledger, StatsService stats, TimeService time)
{
    private const int RowCap = 5000;
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    private static string M(decimal v) => v.ToString("N2", Inv);
    private static string Day(DateOnly d) => d.ToString("yyyy-MM-dd", Inv);
    private static string Pct(decimal part, decimal whole) => whole == 0m ? "-" : (part / whole * 100m).ToString("N1", Inv) + " %";
    private string Now() => time.ToLocal(DateTime.UtcNow).ToString("yyyy-MM-dd HH:mm", Inv);

    private static ReportSection Sec(string? heading, string[] headers, bool[] right, float[] weights,
        List<List<string>> rows, params ReportTotal[] totals) =>
        new(heading, headers.ToList(), right.ToList(), weights.ToList(), rows, totals.ToList());

    private static readonly string[] Two = { "Account", "Amount (ETB)" };
    private static readonly bool[] TwoRight = { false, true };
    private static readonly float[] TwoW = { 3f, 1f };

    private static List<string> R(params string[] cells) => cells.ToList();

    // ------------------------------------------------------------------ balances from the journal
    public async Task<List<Bal>> BalancesAsync(DateOnly? fromDate, DateOnly toDate)
    {
        var q = from l in db.JournalLines.AsNoTracking()
                join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where e.EntryDate <= toDate && (fromDate == null || e.EntryDate >= fromDate)
                group l by new { a.Code, a.Name, a.Type } into g
                select new { g.Key.Code, g.Key.Name, g.Key.Type, Debit = g.Sum(x => x.Debit), Credit = g.Sum(x => x.Credit) };
        return (await q.ToListAsync()).Select(x => new Bal(x.Code, x.Name, x.Type, x.Debit, x.Credit)).OrderBy(x => x.Code).ToList();
    }

    private static decimal Net(List<Bal> b, string code) => b.FirstOrDefault(x => x.Code == code)?.Net ?? 0m;

    private static List<List<string>> AccountRows(IEnumerable<Bal> accounts) =>
        accounts.Where(a => a.Net != 0m).Select(a => R($"{a.Code}  {a.Name}", M(a.Net))).ToList();

    private ReportDoc Doc(string title, string subtitle, List<ReportSection> sections, params string[] notes) =>
        new(title, subtitle, Now(), false, sections, notes.ToList());

    // ------------------------------------------------------------------ income statement
    public async Task<ReportDoc> IncomeStatementAsync(DateOnly fromDate, DateOnly to)
    {
        var b = await BalancesAsync(fromDate, to);
        var sales = Net(b, Acc.Sales);
        var returns = Net(b, Acc.Returns);
        var netSales = sales - returns;
        var cost = b.Where(x => x.Type == AccountType.CostOfSales).ToList();
        var costTotal = cost.Sum(x => x.Net);
        var gross = netSales - costTotal;
        var otherIncome = b.Where(x => x.Type == AccountType.Revenue && x.Code != Acc.Sales).ToList();
        var otherTotal = otherIncome.Sum(x => x.Net);
        var opex = b.Where(x => x.Type == AccountType.Expense).ToList();
        var opexTotal = opex.Sum(x => x.Net);
        var net = gross + otherTotal - opexTotal;

        var sections = new List<ReportSection>
        {
            Sec("Revenue", Two, TwoRight, TwoW, new() { R("Sales revenue (excluding VAT)", M(sales)), R("Less: sales returns and refunds", M(-returns)) },
                new ReportTotal("Net sales", M(netSales))),
            Sec("Cost of sales", Two, TwoRight, TwoW, AccountRows(cost),
                new ReportTotal("Total cost of sales", M(costTotal)), new ReportTotal("Gross profit", M(gross)),
                new ReportTotal("Gross margin", Pct(gross, netSales))),
            Sec("Other income", Two, TwoRight, TwoW, AccountRows(otherIncome), new ReportTotal("Total other income", M(otherTotal))),
            Sec("Operating expenses", Two, TwoRight, TwoW, AccountRows(opex), new ReportTotal("Total operating expenses", M(opexTotal))),
            Sec("Result", Two, TwoRight, TwoW, new(),
                new ReportTotal("Net profit / (loss)", M(net)), new ReportTotal("Net margin", Pct(net, netSales)))
        };
        return Doc("Income statement", $"{Day(fromDate)} to {Day(to)}", sections,
            "Cost of sales uses the actual cost of the stock sold (the cost price saved on every sale line).",
            "Returns reduce revenue and bring the cost of restocked goods back. Late-payment penalty income is counted when the penalty is paid.");
    }

    // ------------------------------------------------------------------ balance sheet
    public async Task<ReportDoc> BalanceSheetAsync(DateOnly asOf)
    {
        var b = await BalancesAsync(null, asOf);
        var assets = b.Where(x => x.Type == AccountType.Asset).ToList();
        var liabilities = b.Where(x => x.Type == AccountType.Liability).ToList();
        var equity = b.Where(x => x.Type == AccountType.Equity).ToList();
        var profit = b.Where(x => x.Type == AccountType.Revenue).Sum(x => x.Net)
                   - b.Where(x => x.Type is AccountType.ContraRevenue or AccountType.CostOfSales or AccountType.Expense).Sum(x => x.Net);

        var eqRows = AccountRows(equity);
        eqRows.Add(R("Profit / (loss) since the start date", M(profit)));
        var totalAssets = assets.Sum(x => x.Net);
        var totalLiab = liabilities.Sum(x => x.Net);
        var totalEq = equity.Sum(x => x.Net) + profit;
        var diff = totalAssets - totalLiab - totalEq;

        var sections = new List<ReportSection>
        {
            Sec("Assets", Two, TwoRight, TwoW, AccountRows(assets), new ReportTotal("Total assets", M(totalAssets))),
            Sec("Liabilities", Two, TwoRight, TwoW, AccountRows(liabilities), new ReportTotal("Total liabilities", M(totalLiab))),
            Sec("Equity", Two, TwoRight, TwoW, eqRows, new ReportTotal("Total equity", M(totalEq)),
                new ReportTotal("Total liabilities and equity", M(totalLiab + totalEq)))
        };
        return Doc("Balance sheet", $"As at {Day(asOf)}", sections,
            diff == 0m ? "The balance sheet balances: assets equal liabilities plus equity." : $"WARNING: the balance sheet is out by {M(diff)}. Do not rely on it; contact support.",
            "Stock received without a purchase record (2050) is shown as a liability until it is matched to a supplier purchase.");
    }

    // ------------------------------------------------------------------ cash flow (direct method)
    private static readonly Dictionary<string, string> FlowLabel = new()
    {
        ["Payment"] = "Received from customers",
        ["Return"] = "Refunds paid to customers",
        ["SupplierPayment"] = "Paid to suppliers",
        ["Expense"] = "Operating expenses paid",
        ["Reversal"] = "Corrections (reversed entries)",
        ["Manual"] = "Manual journals (owner money in/out, other)",
        ["Opening"] = "Opening balances entered"
    };
    private static readonly string[] Operating = { "Payment", "Return", "SupplierPayment", "Expense", "Reversal" };

    public async Task<ReportDoc> CashFlowAsync(DateOnly fromDate, DateOnly to)
    {
        var ids = await ledger.IdsAsync();
        var cashIds = new[] { ids[Acc.Cash], ids[Acc.Bank] };

        var openingLines = await (from l in db.JournalLines.AsNoTracking()
                                  join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                                  where cashIds.Contains(l.AccountId) && e.EntryDate < fromDate
                                  select l).ToListAsync();
        var opening = openingLines.Sum(l => l.Debit - l.Credit);

        var flows = await (from l in db.JournalLines.AsNoTracking()
                           join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                           where cashIds.Contains(l.AccountId) && e.EntryDate >= fromDate && e.EntryDate <= to
                           group l by e.SourceType into g
                           select new { Source = g.Key, In = g.Sum(x => x.Debit), Out = g.Sum(x => x.Credit) }).ToListAsync();

        List<List<string>> Rows(IEnumerable<string> sources) => flows.Where(f => sources.Contains(f.Source))
            .OrderBy(f => f.Source).Select(f => R(FlowLabel.GetValueOrDefault(f.Source, f.Source), M(f.In), M(f.Out), M(f.In - f.Out))).ToList();

        var op = flows.Where(f => Operating.Contains(f.Source)).ToList();
        var other = flows.Where(f => !Operating.Contains(f.Source)).ToList();
        var opNet = op.Sum(f => f.In - f.Out);
        var otherNet = other.Sum(f => f.In - f.Out);
        var heads = new[] { "Item", "Money in", "Money out", "Net" };
        var right = new[] { false, true, true, true };
        var w = new[] { 3f, 1f, 1f, 1f };

        var b = await BalancesAsync(null, to);
        var sections = new List<ReportSection>
        {
            Sec("Operating activities", heads, right, w, Rows(Operating), new ReportTotal("Net cash from operating activities", M(opNet))),
            Sec("Owner money and other", heads, right, w, Rows(other.Select(f => f.Source)), new ReportTotal("Net other cash movements", M(otherNet))),
            Sec("Cash position", Two, TwoRight, TwoW, new()
                {
                    R("Opening cash and bank", M(opening)),
                    R("Net change in the period", M(opNet + otherNet)),
                    R("Closing cash and bank", M(opening + opNet + otherNet)),
                    R($"   of which cash on hand ({Acc.Cash})", M(Net(b, Acc.Cash))),
                    R($"   of which bank and mobile money ({Acc.Bank})", M(Net(b, Acc.Bank)))
                })
        };
        return Doc("Cash-flow statement", $"{Day(fromDate)} to {Day(to)}", sections,
            "Direct method: it lists the money that actually came in and went out of the cash and bank accounts.",
            "Credit sales are not cash until the customer pays. Loan repayments appear under 'Received from customers'.");
    }

    // ------------------------------------------------------------------ trial balance and ledger
    public async Task<ReportDoc> TrialBalanceAsync(DateOnly asOf)
    {
        var b = await BalancesAsync(null, asOf);
        decimal totalD = 0m, totalC = 0m;
        var rows = new List<List<string>>();
        foreach (var a in b)
        {
            var d = a.Debit - a.Credit;
            if (d == 0m) continue;
            var debit = d > 0m ? d : 0m;
            var credit = d < 0m ? -d : 0m;
            totalD += debit; totalC += credit;
            rows.Add(R(a.Code, a.Name, a.Type, debit == 0m ? "" : M(debit), credit == 0m ? "" : M(credit)));
        }
        var section = Sec(null, new[] { "Code", "Account", "Type", "Debit", "Credit" }, new[] { false, false, false, true, true },
            new[] { 0.7f, 3f, 1.2f, 1.2f, 1.2f }, rows, new ReportTotal("Total debit", M(totalD)), new ReportTotal("Total credit", M(totalC)));
        return Doc("Trial balance", $"As at {Day(asOf)}", new() { section },
            totalD == totalC ? "Debits equal credits." : $"WARNING: debits and credits differ by {M(totalD - totalC)}.");
    }

    public async Task<ReportDoc> LedgerAsync(string code, DateOnly fromDate, DateOnly to)
    {
        var acc = await db.Accounts.AsNoTracking().FirstOrDefaultAsync(a => a.Code == code)
                  ?? throw new LedgerException("Unknown account.");
        var sign = AccountType.DebitNormal(acc.Type) ? 1m : -1m;

        var before = await (from l in db.JournalLines.AsNoTracking()
                            join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                            where l.AccountId == acc.Id && e.EntryDate < fromDate
                            select l.Debit - l.Credit).ToListAsync();
        var opening = before.Sum() * sign;

        var lines = await (from l in db.JournalLines.AsNoTracking()
                           join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                           where l.AccountId == acc.Id && e.EntryDate >= fromDate && e.EntryDate <= to
                           orderby e.EntryDate, e.EntryNo
                           select new { e.EntryDate, e.EntryNo, e.SourceType, e.Memo, l.Debit, l.Credit }).Take(RowCap).ToListAsync();

        var rows = new List<List<string>> { R("", "", "", "Opening balance", "", "", M(opening)) };
        var run = opening;
        foreach (var l in lines)
        {
            run += (l.Debit - l.Credit) * sign;
            rows.Add(R(Day(l.EntryDate), "#" + l.EntryNo, l.SourceType, l.Memo, l.Debit == 0m ? "" : M(l.Debit), l.Credit == 0m ? "" : M(l.Credit), M(run)));
        }
        var section = Sec(null, new[] { "Date", "Entry", "Source", "Description", "Debit", "Credit", "Balance" },
            new[] { false, false, false, false, true, true, true }, new[] { 1f, 0.8f, 1.1f, 3f, 1.1f, 1.1f, 1.2f }, rows,
            new ReportTotal("Closing balance", M(run)));
        return new ReportDoc($"Ledger: {acc.Code} {acc.Name}", $"{Day(fromDate)} to {Day(to)}", Now(), true, new() { section },
            lines.Count >= RowCap ? new() { $"Only the first {RowCap} lines are shown. Choose a shorter period." } : new());
    }

    // ------------------------------------------------------------------ stock valuation and cost of goods sold
    public async Task<ReportDoc> StockValuationAsync(DateOnly fromDate, DateOnly to)
    {
        var products = await db.Products.AsNoTracking().Where(p => p.Quantity > 0)
            .OrderBy(p => p.Name).Select(p => new { p.Sku, p.Name, p.Quantity, p.CostPrice }).Take(RowCap).ToListAsync();
        var rows = products.Select(p => R(p.Sku, p.Name, p.Quantity.ToString(Inv), M(p.CostPrice), M(p.Quantity * p.CostPrice))).ToList();
        var valuation = products.Sum(p => p.Quantity * p.CostPrice);

        var b = await BalancesAsync(null, time.Today());
        var ledgerInv = Net(b, Acc.Inventory);
        var period = await BalancesAsync(fromDate, to);
        var (startUtc, endUtc) = stats.UtcRange(fromDate, to);
        var soldCost = await (from i in db.SaleItems.AsNoTracking()
                              join s in db.Sales.AsNoTracking() on i.SaleId equals s.Id
                              where s.CreatedAt >= startUtc && s.CreatedAt < endUtc
                              select i.Quantity * i.UnitCost).ToListAsync();

        var s1 = Sec("Stock on hand, valued at cost", new[] { "SKU", "Product", "Qty", "Unit cost", "Value" },
            new[] { false, false, true, true, true }, new[] { 1f, 3f, 0.8f, 1.2f, 1.4f }, rows,
            new ReportTotal("Stock valuation (quantity x cost price)", M(valuation)));
        var s2 = Sec("Cost of goods sold and inventory in the ledger", Two, TwoRight, TwoW, new()
        {
            R($"Cost of goods sold, ledger ({Day(fromDate)} to {Day(to)})", M(Net(period, Acc.Cogs))),
            R("Cost of the items on the sales records for the same days (before returns)", M(soldCost.Sum())),
            R("Inventory in the ledger today", M(ledgerInv)),
            R("Stock valuation above", M(valuation)),
            R("Difference (valuation minus ledger)", M(valuation - ledgerInv))
        });
        return Doc("Stock valuation and cost of goods sold", $"Stock as of today; cost of goods sold {Day(fromDate)} to {Day(to)}", new() { s1, s2 },
            "Stock is valued at each product's current cost price (weighted average when bought through Purchases).",
            "A difference between the valuation and the ledger usually means a cost price was edited by hand, or the opening inventory entered at set-up differs from the real stock then.");
    }

    // ------------------------------------------------------------------ payables
    public async Task<ReportDoc> PayablesAsync()
    {
        var suppliers = await db.Suppliers.AsNoTracking().OrderBy(s => s.Name).ToListAsync();
        var bought = await db.Purchases.AsNoTracking().Where(p => p.VoidedAt == null)
            .GroupBy(p => p.SupplierId).Select(g => new { Id = g.Key, Total = g.Sum(x => x.Total) }).ToListAsync();
        var paid = await db.SupplierPayments.AsNoTracking().Where(p => p.VoidedAt == null)
            .GroupBy(p => p.SupplierId).Select(g => new { Id = g.Key, Total = g.Sum(x => x.Amount) }).ToListAsync();

        var rows = new List<List<string>>();
        decimal tb = 0m, tp = 0m;
        foreach (var s in suppliers)
        {
            var b = bought.FirstOrDefault(x => x.Id == s.Id)?.Total ?? 0m;
            var p = paid.FirstOrDefault(x => x.Id == s.Id)?.Total ?? 0m;
            if (b == 0m && p == 0m) continue;
            tb += b; tp += p;
            rows.Add(R(s.Name, s.Tin ?? "", M(b), M(p), M(b - p)));
        }
        var section = Sec(null, new[] { "Supplier", "TIN", "Purchases", "Paid", "Owed" }, new[] { false, false, true, true, true },
            new[] { 3f, 1.2f, 1.3f, 1.3f, 1.3f }, rows, new ReportTotal("Total owed to suppliers", M(tb - tp)));
        var ledgerAp = Net(await BalancesAsync(null, time.Today()), Acc.Payable);
        return Doc("Supplier payables", $"As at {Day(time.Today())}", new() { section },
            $"Accounts payable in the ledger: {M(ledgerAp)}.");
    }

    public async Task<ReportDoc> SupplierStatementAsync(Guid supplierId)
    {
        var s = await db.Suppliers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == supplierId) ?? throw new LedgerException("Supplier not found.");
        var buys = await db.Purchases.AsNoTracking().Where(p => p.SupplierId == supplierId)
            .Select(p => new { Date = p.PurchaseDate, p.CreatedAt, Text = "Purchase " + (p.InvoiceRef ?? ""), p.Total, Voided = p.VoidedAt != null }).ToListAsync();
        var pays = await db.SupplierPayments.AsNoTracking().Where(p => p.SupplierId == supplierId)
            .Select(p => new { Date = p.PaidDate, p.CreatedAt, Text = "Payment (" + p.Method + ") " + (p.Reference ?? ""), p.Amount, Voided = p.VoidedAt != null }).ToListAsync();

        var all = buys.Select(x => new { x.Date, x.CreatedAt, x.Text, Owed = x.Total, Paid = 0m, x.Voided })
            .Concat(pays.Select(x => new { x.Date, x.CreatedAt, x.Text, Owed = 0m, Paid = x.Amount, x.Voided }))
            .OrderBy(x => x.Date).ThenBy(x => x.CreatedAt).ToList();
        var rows = new List<List<string>>();
        decimal run = 0m;
        foreach (var x in all)
        {
            if (!x.Voided) run += x.Owed - x.Paid;
            rows.Add(R(Day(x.Date), x.Text + (x.Voided ? " (voided)" : ""), x.Owed == 0m ? "" : M(x.Owed), x.Paid == 0m ? "" : M(x.Paid), x.Voided ? "" : M(run)));
        }
        var section = Sec(null, new[] { "Date", "Description", "Purchases", "Payments", "Balance owed" }, new[] { false, false, true, true, true },
            new[] { 1f, 3f, 1.2f, 1.2f, 1.3f }, rows, new ReportTotal("Balance owed", M(run)));
        return Doc($"Supplier statement: {s.Name}", string.IsNullOrWhiteSpace(s.Tin) ? "" : $"TIN {s.Tin}", new() { section });
    }

    // ------------------------------------------------------------------ tax
    public static readonly string[] TaxKeys =
    {
        "tax_vat_registered", "tax_vat_number", "tax_taxpayer_name", "tax_filing_frequency", "tax_vat_threshold", "tax_fiscal_year_start"
    };

    public async Task<Dictionary<string, string>> TaxSettingsAsync()
    {
        var d = await db.Settings.AsNoTracking().Where(s => TaxKeys.Contains(s.Key)).ToDictionaryAsync(s => s.Key, s => s.Value);
        foreach (var k in TaxKeys) d.TryAdd(k, "");
        return d;
    }

    public async Task<ReportDoc> VatReportAsync(DateOnly fromDate, DateOnly to)
    {
        var tax = await TaxSettingsAsync();
        var (startUtc, endUtc) = stats.UtcRange(fromDate, to);
        var sales = db.Sales.AsNoTracking().Where(s => s.CreatedAt >= startUtc && s.CreatedAt < endUtc);
        var taxableSales = await sales.Where(s => s.WantsReceipt).SumAsync(s => (decimal?)s.Subtotal) ?? 0m;
        var outputVat = await sales.SumAsync(s => (decimal?)s.VatTotal) ?? 0m;
        var untaxed = await sales.Where(s => !s.WantsReceipt).SumAsync(s => (decimal?)s.Subtotal) ?? 0m;
        var returnVat = await db.SaleReturns.AsNoTracking().Where(r => r.CreatedAt >= startUtc && r.CreatedAt < endUtc).SumAsync(r => (decimal?)r.VatAmount) ?? 0m;

        var b = await BalancesAsync(fromDate, to);
        var ledgerOutput = Net(b, Acc.VatOutput);
        var inputVat = Net(b, Acc.VatInput);
        var payable = ledgerOutput - inputVat;

        var yearAgo = time.Today().AddDays(-365);
        var (ys, ye) = stats.UtcRange(yearAgo, time.Today());
        var turnover = await db.Sales.AsNoTracking().Where(s => s.CreatedAt >= ys && s.CreatedAt < ye).SumAsync(s => (decimal?)s.Subtotal) ?? 0m;
        decimal.TryParse(tax["tax_vat_threshold"], NumberStyles.Number, Inv, out var threshold);

        var summary = Sec("VAT summary", Two, TwoRight, TwoW, new()
        {
            R("Sales invoiced with VAT (excluding VAT)", M(taxableSales)),
            R("Sales without VAT (no VAT invoice)", M(untaxed)),
            R("Output VAT charged on sales (sales records)", M(outputVat)),
            R("Less: VAT on returns", M(-returnVat)),
            R("Output VAT in the ledger", M(ledgerOutput)),
            R("Input VAT on purchases and expenses (ledger)", M(inputVat))
        }, new ReportTotal(payable >= 0m ? "VAT payable (output minus input)" : "VAT refundable / carried forward", M(Math.Abs(payable))));

        var notes = new List<string>
        {
            "This report is a working schedule, NOT a tax return. Have an Ethiopian accountant or the Ministry of Revenue confirm the figures, rates and deadlines before filing.",
            tax["tax_vat_registered"] switch
            {
                "yes" => "Business is set as VAT registered.",
                "no" => "Business is set as NOT VAT registered: VAT charged on sales should be checked with an accountant.",
                _ => "VAT registration status is not confirmed in Tax settings."
            },
            Math.Abs((outputVat - returnVat) - ledgerOutput) > 0.01m
                ? $"The sales records and the ledger differ by {M(outputVat - returnVat - ledgerOutput)}. Open Finance > Reconciliation."
                : "Sales records and ledger agree on output VAT."
        };
        if (threshold > 0m)
            notes.Add($"Sales in the last 12 months (excluding VAT): {M(turnover)}. Registration threshold set in Tax settings: {M(threshold)}"
                      + (turnover >= threshold ? ". Turnover is at or above the threshold: confirm registration obligations with the tax authority." : "."));
        return Doc("VAT report", $"{Day(fromDate)} to {Day(to)}", new() { summary }, notes.ToArray());
    }

    public async Task<ReportDoc> SalesRegisterAsync(DateOnly fromDate, DateOnly to)
    {
        var (startUtc, endUtc) = stats.UtcRange(fromDate, to);
        var rows = await db.Sales.AsNoTracking().Where(s => s.CreatedAt >= startUtc && s.CreatedAt < endUtc && s.WantsReceipt)
            .OrderBy(s => s.CreatedAt).Take(RowCap)
            .Select(s => new { s.CreatedAt, s.InvoiceNo, Buyer = s.BuyerName ?? (s.Customer != null ? s.Customer.FullName : null), s.BuyerTin, s.Subtotal, s.VatTotal, s.Total })
            .ToListAsync();
        var table = rows.Select(s => R(time.ToLocal(s.CreatedAt).ToString("yyyy-MM-dd", Inv), s.InvoiceNo, s.Buyer ?? "", s.BuyerTin ?? "",
            M(s.Subtotal), M(s.VatTotal), M(s.Total))).ToList();
        var section = Sec(null, new[] { "Date", "Invoice", "Buyer", "Buyer TIN", "Taxable amount", "VAT", "Total" },
            new[] { false, false, false, false, true, true, true }, new[] { 1f, 1.6f, 2f, 1.3f, 1.3f, 1.1f, 1.3f }, table,
            new ReportTotal("Taxable amount", M(rows.Sum(r => r.Subtotal))), new ReportTotal("VAT", M(rows.Sum(r => r.VatTotal))),
            new ReportTotal("Total", M(rows.Sum(r => r.Total))));
        return new ReportDoc("Sales (tax invoice) register", $"{Day(fromDate)} to {Day(to)}", Now(), true, new() { section },
            new List<string> { "Lists the invoices issued with VAT. Cancelled sales are not included.",
                    rows.Count >= RowCap ? $"Only the first {RowCap} rows are shown." : "" }.Where(x => x != "").ToList());
    }

    public async Task<ReportDoc> PurchaseRegisterAsync(DateOnly fromDate, DateOnly to)
    {
        var rows = await db.Purchases.AsNoTracking().Include(p => p.Supplier)
            .Where(p => p.PurchaseDate >= fromDate && p.PurchaseDate <= to && p.VoidedAt == null)
            .OrderBy(p => p.PurchaseDate).Take(RowCap).ToListAsync();
        var table = rows.Select(p => R(Day(p.PurchaseDate), p.Supplier?.Name ?? "", p.Supplier?.Tin ?? "", p.InvoiceRef ?? "",
            M(p.Subtotal), M(p.VatAmount), M(p.Total))).ToList();
        var section = Sec(null, new[] { "Date", "Supplier", "Supplier TIN", "Invoice", "Amount", "VAT", "Total" },
            new[] { false, false, false, false, true, true, true }, new[] { 1f, 2f, 1.3f, 1.4f, 1.3f, 1.1f, 1.3f }, table,
            new ReportTotal("Amount", M(rows.Sum(r => r.Subtotal))), new ReportTotal("Input VAT", M(rows.Sum(r => r.VatAmount))),
            new ReportTotal("Total", M(rows.Sum(r => r.Total))));
        return new ReportDoc("Purchase register", $"{Day(fromDate)} to {Day(to)}", Now(), true, new() { section }, new() { "Voided purchases are not included." });
    }

    // ------------------------------------------------------------------ reconciliation
    public async Task<ReportDoc> ReconciliationAsync(DateOnly fromDate, DateOnly to)
    {
        var today = time.Today();
        var (startUtc, endUtc) = stats.UtcRange(fromDate, to);
        var period = await BalancesAsync(fromDate, to);
        var now = await BalancesAsync(null, today);
        var rows = new List<List<string>>();
        var bad = 0;
        void Check(string name, decimal records, decimal ledgerValue)
        {
            var diff = records - ledgerValue;
            var ok = Math.Abs(diff) <= 0.01m;
            if (!ok) bad++;
            rows.Add(R(name, M(records), M(ledgerValue), M(diff), ok ? "OK" : "CHECK"));
        }

        var sales = db.Sales.AsNoTracking().Where(s => s.CreatedAt >= startUtc && s.CreatedAt < endUtc);
        var returnsInPeriod = db.SaleReturns.AsNoTracking().Where(r => r.CreatedAt >= startUtc && r.CreatedAt < endUtc);
        Check("Sales revenue: sales records vs ledger (period)", await sales.SumAsync(s => (decimal?)s.Subtotal) ?? 0m, Net(period, Acc.Sales));
        Check("Output VAT: sales records less returns vs ledger (period)",
            (await sales.SumAsync(s => (decimal?)s.VatTotal) ?? 0m) - (await returnsInPeriod.SumAsync(r => (decimal?)r.VatAmount) ?? 0m), Net(period, Acc.VatOutput));
        Check("Returns: return records vs ledger (period)", await returnsInPeriod.SumAsync(r => (decimal?)r.Subtotal) ?? 0m, Net(period, Acc.Returns));

        var paid = await db.Payments.AsNoTracking().Where(p => p.PaidAt >= startUtc && p.PaidAt < endUtc).SumAsync(p => (decimal?)p.Amount) ?? 0m;
        var posted = await (from l in db.JournalLines.AsNoTracking()
                            join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                            join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                            where e.SourceType == "Payment" && e.EntryDate >= fromDate && e.EntryDate <= to && (a.Code == Acc.Cash || a.Code == Acc.Bank)
                            select l.Debit).ToListAsync();
        var reversed = await (from l in db.JournalLines.AsNoTracking()
                              join e in db.JournalEntries.AsNoTracking() on l.EntryId equals e.Id
                              join o in db.JournalEntries.AsNoTracking() on e.ReversesEntryId equals o.Id
                              join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                              where o.SourceType == "Payment" && e.EntryDate >= fromDate && e.EntryDate <= to && (a.Code == Acc.Cash || a.Code == Acc.Bank)
                              select l.Credit).ToListAsync();
        Check("Payments received: payment records vs cash and bank in the ledger (period)", paid, posted.Sum() - reversed.Sum());

        var stock = await db.Products.AsNoTracking().SumAsync(p => (decimal?)(p.Quantity * p.CostPrice)) ?? 0m;
        Check("Inventory: stock valuation vs ledger (today)", stock, Net(now, Acc.Inventory));

        var loans = await db.Sales.AsNoTracking().Where(s => s.IsLoan).SumAsync(s => (decimal?)(s.Total - s.AmountPaid)) ?? 0m;
        Check("Receivables: open loan balances vs ledger (today)", loans, Net(now, Acc.Receivable));

        var owed = (await db.Purchases.AsNoTracking().Where(p => p.VoidedAt == null).SumAsync(p => (decimal?)p.Total) ?? 0m)
                 - (await db.SupplierPayments.AsNoTracking().Where(p => p.VoidedAt == null).SumAsync(p => (decimal?)p.Amount) ?? 0m);
        Check("Payables: supplier balances vs ledger (today)", owed, Net(now, Acc.Payable));

        var tbD = now.Sum(x => x.Debit);
        var tbC = now.Sum(x => x.Credit);
        Check("Trial balance: total debit vs total credit", tbD, tbC);

        var section = Sec(null, new[] { "Check", "Records", "Ledger", "Difference", "Result" }, new[] { false, true, true, true, false },
            new[] { 4f, 1.3f, 1.3f, 1.2f, 0.8f }, rows);
        return new ReportDoc("Reconciliation", $"{Day(fromDate)} to {Day(to)} (balances as at {Day(today)})", Now(), true, new() { section }, new()
        {
            bad == 0 ? "Every check agrees." : $"{bad} check(s) need attention.",
            "Receivables, payables and inventory differences usually come from the opening balances entered at set-up or cost prices edited by hand.",
            "Sales before the start date are not in the ledger; they are covered by the opening balances."
        });
    }
}