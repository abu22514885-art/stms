using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using StockApi.Data;
using StockApi.Services;

namespace StockApi.Controllers;

public record EmployeeCreate(string FullName, string Username, string Password);
public record EmployeeUpdate(string FullName, string Username);
public record EmployeePasswordReset(string NewPassword);

// Admin only. Performance comes straight from the sales tables:
//  - a sale belongs to the employee who processed it (sales.salesperson_id), counted once
//  - cancelled sales (cancelled_at set) are left out of every completed-sales number
//  - a return is counted against the employee who made the original sale, on the day the return was recorded
//  - "Sales" = invoice totals (with VAT where the customer took a receipt); "Net" = sales minus refunds
[ApiController]
[Route("api/employees")]
[Authorize(Roles = Roles.Admin)]
public class EmployeesController(AppDbContext db, StatsService stats) : ControllerBase
{
    private static readonly Regex UsernameRule = new("^[a-z0-9._-]{3,30}$", RegexOptions.Compiled);

    private IActionResult Bad(string message) => BadRequest(new { message });

    private sealed record Agg(int Tx, int Items, decimal Amount, int Cancelled, int Returns, int ReturnedItems, decimal Refunds);
    private static readonly Agg NoAgg = new(0, 0, 0m, 0, 0, 0, 0m);

    private (DateOnly From, DateOnly To)? Resolve(string? period, DateTime? from, DateTime? to, out string? error)
    {
        error = null;
        var p = (period ?? "month").ToLowerInvariant();
        if (p == "custom")
        {
            if (!from.HasValue || !to.HasValue) { error = "Choose both dates."; return null; }
            var f = DateOnly.FromDateTime(from.Value);
            var t = DateOnly.FromDateTime(to.Value);
            if (t < f) { error = "The end date is before the start date."; return null; }
            if (t.DayNumber - f.DayNumber > 366 * 2) { error = "Choose a range of 2 years or less."; return null; }
            return (f, t);
        }
        if (!StatsService.Periods.Contains(p)) { error = "Unknown period."; return null; }
        return stats.LocalRange(p);
    }

    // One grouped query per table, merged here, so a join can never multiply rows and double count.
    private async Task<Dictionary<Guid, Agg>> AggregateAsync(DateTime startUtc, DateTime endUtc, Guid? only)
    {
        var done = db.Sales.IgnoreQueryFilters().AsNoTracking().Where(s => s.CreatedAt >= startUtc && s.CreatedAt < endUtc && s.CancelledAt == null);
        var cancelled = db.Sales.IgnoreQueryFilters().AsNoTracking().Where(s => s.CreatedAt >= startUtc && s.CreatedAt < endUtc && s.CancelledAt != null);
        if (only.HasValue)
        {
            done = done.Where(s => s.SalespersonId == only.Value);
            cancelled = cancelled.Where(s => s.SalespersonId == only.Value);
        }

        var sold = await done.GroupBy(s => s.SalespersonId)
            .Select(g => new { Id = g.Key, Tx = g.Count(), Amount = g.Sum(s => s.Total) }).ToListAsync();

        var items = await (from i in db.SaleItems.AsNoTracking()
                           join s in done on i.SaleId equals s.Id
                           group i by s.SalespersonId into g
                           select new { Id = g.Key, Qty = g.Sum(i => i.Quantity) }).ToListAsync();

        var cancels = await cancelled.GroupBy(s => s.SalespersonId)
            .Select(g => new { Id = g.Key, N = g.Count() }).ToListAsync();

        var returnsQ = from r in db.SaleReturns.AsNoTracking()
                       join s in db.Sales.AsNoTracking() on r.SaleId equals s.Id
                       where r.CreatedAt >= startUtc && r.CreatedAt < endUtc
                       select new { r.Id, r.RefundAmount, s.SalespersonId };
        if (only.HasValue) returnsQ = returnsQ.Where(x => x.SalespersonId == only.Value);
        var returns = await returnsQ.GroupBy(x => x.SalespersonId)
            .Select(g => new { Id = g.Key, N = g.Count(), Refund = g.Sum(x => x.RefundAmount) }).ToListAsync();

        var retItemsQ = from ri in db.SaleReturnItems.AsNoTracking()
                        join r in db.SaleReturns.AsNoTracking() on ri.ReturnId equals r.Id
                        join s in db.Sales.AsNoTracking() on r.SaleId equals s.Id
                        where r.CreatedAt >= startUtc && r.CreatedAt < endUtc
                        select new { ri.Quantity, s.SalespersonId };
        if (only.HasValue) retItemsQ = retItemsQ.Where(x => x.SalespersonId == only.Value);
        var retItems = await retItemsQ.GroupBy(x => x.SalespersonId)
            .Select(g => new { Id = g.Key, Qty = g.Sum(x => x.Quantity) }).ToListAsync();

        var ids = sold.Select(x => x.Id).Concat(cancels.Select(x => x.Id)).Concat(returns.Select(x => x.Id)).Distinct();
        var result = new Dictionary<Guid, Agg>();
        foreach (var id in ids)
        {
            var s = sold.FirstOrDefault(x => x.Id == id);
            result[id] = new Agg(
                s?.Tx ?? 0,
                items.FirstOrDefault(x => x.Id == id)?.Qty ?? 0,
                s?.Amount ?? 0m,
                cancels.FirstOrDefault(x => x.Id == id)?.N ?? 0,
                returns.FirstOrDefault(x => x.Id == id)?.N ?? 0,
                retItems.FirstOrDefault(x => x.Id == id)?.Qty ?? 0,
                returns.FirstOrDefault(x => x.Id == id)?.Refund ?? 0m);
        }
        return result;
    }

    private static object Row(Guid id, string fullName, string username, string role, bool isActive, string approval, Agg a) => new
    {
        id,
        fullName,
        username,
        role,
        isActive,
        approvalStatus = approval,
        transactions = a.Tx,
        itemsSold = a.Items,
        salesAmount = a.Amount,
        returns = a.Returns,
        returnedItems = a.ReturnedItems,
        refunds = a.Refunds,
        netSales = a.Amount - a.Refunds,
        cancelled = a.Cancelled
    };

    // GET api/employees?period=day|week|month|year|custom&from=&to=&search=
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? period, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] string? search)
    {
        var range = Resolve(period, from, to, out var error);
        if (range is null) return Bad(error!);
        var (startUtc, endUtc) = stats.UtcRange(range.Value.From, range.Value.To);

        var users = db.Users.AsNoTracking().Where(u => u.ApprovalStatus == Approval.Approved);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var q = search.Trim().ToLower();
            users = users.Where(u => u.FullName.ToLower().Contains(q) || u.Username.Contains(q));
        }
        var list = await users.OrderBy(u => u.FullName).ThenBy(u => u.Id)
            .Select(u => new { u.Id, u.FullName, u.Username, u.Role, u.IsActive, u.ApprovalStatus }).ToListAsync();

        var agg = await AggregateAsync(startUtc, endUtc, null);
        var rows = list.Select(u => Row(u.Id, u.FullName, u.Username, u.Role, u.IsActive, u.ApprovalStatus,
            agg.GetValueOrDefault(u.Id, NoAgg))).ToList();

        var shown = list.Select(u => agg.GetValueOrDefault(u.Id, NoAgg)).ToList();
        var totals = new
        {
            transactions = shown.Sum(a => a.Tx),
            itemsSold = shown.Sum(a => a.Items),
            salesAmount = shown.Sum(a => a.Amount),
            returns = shown.Sum(a => a.Returns),
            refunds = shown.Sum(a => a.Refunds),
            netSales = shown.Sum(a => a.Amount - a.Refunds)
        };
        return Ok(new { from = range.Value.From, to = range.Value.To, rows, totals });
    }

    // GET api/employees/{id}?period=...   one employee with the same numbers
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, [FromQuery] string? period, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var range = Resolve(period, from, to, out var error);
        if (range is null) return Bad(error!);
        var u = await db.Users.AsNoTracking().Where(x => x.Id == id)
            .Select(x => new { x.Id, x.FullName, x.Username, x.Role, x.IsActive, x.ApprovalStatus, x.CreatedAt }).FirstOrDefaultAsync();
        if (u is null) return NotFound();

        var (startUtc, endUtc) = stats.UtcRange(range.Value.From, range.Value.To);
        var a = (await AggregateAsync(startUtc, endUtc, id)).GetValueOrDefault(id, NoAgg);
        return Ok(new
        {
            from = range.Value.From,
            to = range.Value.To,
            u.CreatedAt,
            row = Row(u.Id, u.FullName, u.Username, u.Role, u.IsActive, u.ApprovalStatus, a),
            averageSale = a.Tx == 0 ? 0m : Math.Round(a.Amount / a.Tx, 2)
        });
    }

    // GET api/employees/{id}/sales?period=...&page=&pageSize=   the individual transactions (cancelled ones are flagged)
    [HttpGet("{id:guid}/sales")]
    public async Task<IActionResult> Sales(Guid id, [FromQuery] string? period, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
        [FromQuery] int? page, [FromQuery] int? pageSize)
    {
        var range = Resolve(period, from, to, out var error);
        if (range is null) return Bad(error!);
        var (startUtc, endUtc) = stats.UtcRange(range.Value.From, range.Value.To);

        var rows = await db.Sales.IgnoreQueryFilters().AsNoTracking()
            .Where(s => s.SalespersonId == id && s.CreatedAt >= startUtc && s.CreatedAt < endUtc)
            .OrderByDescending(s => s.CreatedAt).ThenBy(s => s.Id)
            .Select(s => new
            {
                s.Id,
                s.InvoiceNo,
                s.CreatedAt,
                Customer = s.Customer != null ? s.Customer.FullName : s.BuyerName,
                s.IsLoan,
                s.Status,
                ItemCount = s.Items.Sum(i => i.Quantity),
                s.Total,
                s.AmountPaid,
                Refunded = db.SaleReturns.Where(r => r.SaleId == s.Id).Sum(r => (decimal?)r.RefundAmount) ?? 0m,
                IsCancelled = s.CancelledAt != null
            }).ToPagedAsync(page, pageSize);
        return Ok(rows);
    }

    // POST api/employees   admin creates a salesperson account that is approved straight away
    [HttpPost]
    public async Task<IActionResult> Create(EmployeeCreate r)
    {
        var name = (r.FullName ?? "").Trim();
        var username = (r.Username ?? "").Trim().ToLowerInvariant();
        if (name.Length < 2 || name.Length > 150) return Bad("Enter the employee's full name.");
        if (!UsernameRule.IsMatch(username)) return Bad("Username must be 3 to 30 characters: letters, numbers, dot, dash or underscore.");
        var pwProblem = PasswordProblem(r.Password);
        if (pwProblem is not null) return Bad(pwProblem);
        if (await db.Users.AnyAsync(x => x.Username == username)) return Conflict(new { message = "That username is already taken." });

        var admin = User.UserId();
        var u = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = name,
            Username = username,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(r.Password),
            Role = Roles.Salesperson,
            IsActive = true,
            ApprovalStatus = Approval.Approved,
            ApprovedBy = admin,
            ApprovedAt = DateTime.UtcNow
        };
        db.Users.Add(u);
        Audit.Log(db, admin, "employee.create", "user", u.Id.ToString(), new { username, name });
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23505" })
        { return Conflict(new { message = "That username is already taken." }); }
        return Ok(new { u.Id, u.FullName, u.Username });
    }

    // PUT api/employees/{id}   rename. The account keeps its Id, so sales and other history stay attached.
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, EmployeeUpdate r)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
        if (u is null) return NotFound();
        if (u.Role == Roles.Admin) return Bad("Admin accounts are changed by their owner on the My account page.");

        var name = (r.FullName ?? "").Trim();
        var username = (r.Username ?? "").Trim().ToLowerInvariant();
        if (name.Length < 2 || name.Length > 150) return Bad("Enter the employee's full name.");
        if (!UsernameRule.IsMatch(username)) return Bad("Username must be 3 to 30 characters: letters, numbers, dot, dash or underscore.");
        if (await db.Users.AnyAsync(x => x.Username == username && x.Id != id)) return Conflict(new { message = "That username is already taken." });

        var before = new { u.FullName, u.Username };
        u.FullName = name;
        u.Username = username;
        Audit.Log(db, User.UserId(), "employee.update", "user", id.ToString(), new { before, after = new { FullName = name, Username = username } });
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: "23505" })
        { return Conflict(new { message = "That username is already taken." }); }
        return Ok(new { u.Id, u.FullName, u.Username });
    }

    // POST api/employees/{id}/reset-password   admin sets a new password; the employee can change it on My account
    [HttpPost("{id:guid}/reset-password")]
    public async Task<IActionResult> ResetPassword(Guid id, EmployeePasswordReset r)
    {
        var u = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
        if (u is null) return NotFound();
        if (u.Role == Roles.Admin) return Bad("Admin passwords are changed by their owner on the My account page.");
        var problem = PasswordProblem(r.NewPassword);
        if (problem is not null) return Bad(problem);

        u.PasswordHash = BCrypt.Net.BCrypt.HashPassword(r.NewPassword);
        Audit.Log(db, User.UserId(), "employee.reset-password", "user", id.ToString());
        await db.SaveChangesAsync();
        return NoContent();
    }

    private static string? PasswordProblem(string? pw)
    {
        pw ??= "";
        if (pw.Length < 8 || pw.Length > 100) return "Password must be 8 to 100 characters.";
        if (!pw.Any(char.IsLetter) || !pw.Any(char.IsDigit)) return "Password needs at least one letter and one number.";
        return null;
    }
}