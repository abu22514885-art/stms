using System.Text.Json;
using StockApi.Data;

namespace StockApi.Services;

// Adds an audit row to the same DbContext, so it is saved in the same transaction as the change it describes.
public static class Audit
{
    public static void Log(AppDbContext db, Guid? userId, string action, string entityType, string? entityId, object? details = null)
    {
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            Details = details is null ? null : JsonSerializer.Serialize(details)
        });
    }
}