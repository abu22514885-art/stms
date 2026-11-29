using Microsoft.EntityFrameworkCore;
using StockApi.Controllers;

namespace StockApi.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<Category> Categories => Set<Category>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<PaymentMethod> PaymentMethods => Set<PaymentMethod>();
    public DbSet<PaymentProvider> PaymentProviders => Set<PaymentProvider>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<SalesSession> SalesSessions => Set<SalesSession>();
    public DbSet<Sale> Sales => Set<Sale>();
    public DbSet<SaleItem> SaleItems => Set<SaleItem>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<UploadedFile> UploadedFiles => Set<UploadedFile>();
    public DbSet<LoanPenalty> LoanPenalties => Set<LoanPenalty>();
    public DbSet<LoanReminder> LoanReminders => Set<LoanReminder>();
    public DbSet<PasswordResetRequest> PasswordResetRequests => Set<PasswordResetRequest>();
    public DbSet<PasswordResetTicket> PasswordResetTickets => Set<PasswordResetTicket>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();
    public DbSet<UserPreference> UserPreferences => Set<UserPreference>();
    public DbSet<SaleReturn> SaleReturns => Set<SaleReturn>();
    public DbSet<SaleReturnItem> SaleReturnItems => Set<SaleReturnItem>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<JournalEntry> JournalEntries => Set<JournalEntry>();
    public DbSet<JournalLine> JournalLines => Set<JournalLine>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<Purchase> Purchases => Set<Purchase>();
    public DbSet<PurchaseItem> PurchaseItems => Set<PurchaseItem>();
    public DbSet<SupplierPayment> SupplierPayments => Set<SupplierPayment>();
    public DbSet<Expense> Expenses => Set<Expense>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Setting>().HasKey(x => x.Key);

        // Deleted products are hidden everywhere (soft delete)
        b.Entity<Product>().HasQueryFilter(p => !p.IsDeleted);

        // Invoice numbers come from the invoice_seq sequence (column default in PostgreSQL)
        b.Entity<Sale>().Property(s => s.InvoiceNo).HasDefaultValueSql("nextval('invoice_seq')");

        // Relationships (tells EF the insert order: sale first, then items/payments/movements)
        b.Entity<Sale>().HasMany(s => s.Items).WithOne().HasForeignKey(i => i.SaleId);
        b.Entity<Sale>().HasMany(s => s.Payments).WithOne(p => p.Sale).HasForeignKey(p => p.SaleId);
        // A cancelled sale (and its payments) disappears from every total, list and report automatically.
        // Code that must still see it (employee history, the sale screen) calls IgnoreQueryFilters().
        b.Entity<Sale>().HasQueryFilter(s => s.CancelledAt == null);
        b.Entity<Payment>().HasQueryFilter(p => p.Sale!.CancelledAt == null);

        // Accounting
        b.Entity<JournalEntry>().HasMany(e => e.Lines).WithOne().HasForeignKey(l => l.EntryId);
        b.Entity<JournalEntry>().Property(e => e.EntryNo).HasDefaultValueSql("nextval('journal_seq')").ValueGeneratedOnAdd();
        b.Entity<JournalLine>().HasOne(l => l.Account).WithMany().HasForeignKey(l => l.AccountId);
        b.Entity<Purchase>().HasMany(x => x.Items).WithOne().HasForeignKey(i => i.PurchaseId);
        b.Entity<Purchase>().HasOne(x => x.Supplier).WithMany().HasForeignKey(x => x.SupplierId);
        b.Entity<PurchaseItem>().HasOne(i => i.Product).WithMany().HasForeignKey(i => i.ProductId);
        b.Entity<Expense>().HasOne(x => x.Account).WithMany().HasForeignKey(x => x.AccountId);
        b.Entity<SaleReturn>().HasMany(r => r.Items).WithOne().HasForeignKey(i => i.ReturnId);
        b.Entity<StockMovement>().HasOne<Purchase>().WithMany().HasForeignKey(m => m.PurchaseId);
        b.Entity<Sale>().HasOne(s => s.Salesperson).WithMany().HasForeignKey(s => s.SalespersonId);
        b.Entity<Sale>().HasOne(s => s.Customer).WithMany().HasForeignKey(s => s.CustomerId);
        b.Entity<Sale>().HasOne<SalesSession>().WithMany().HasForeignKey(s => s.SessionId);
        b.Entity<Payment>().HasOne(p => p.PaymentMethod).WithMany().HasForeignKey(p => p.PaymentMethodId);
        b.Entity<Payment>().HasOne(p => p.PaymentProvider).WithMany().HasForeignKey(p => p.PaymentProviderId);
        b.Entity<StockMovement>().HasOne<Sale>().WithMany().HasForeignKey(m => m.SaleId);
        b.Entity<StockMovement>().HasOne<SaleItem>().WithMany().HasForeignKey(m => m.SaleItemId);

        // Let PostgreSQL fill ids and timestamps
        foreach (var et in b.Model.GetEntityTypes().ToList())
        {
            foreach (var p in et.GetProperties().ToList())
            {
                if (p.Name is "CreatedAt" or "UpdatedAt")
                    b.Entity(et.ClrType).Property(p.Name).HasDefaultValueSql("now()");
                else if (p.Name == "Id" && p.ClrType == typeof(Guid))
                    b.Entity(et.ClrType).Property(p.Name).HasDefaultValueSql("gen_random_uuid()");
            }
        }
    }
}