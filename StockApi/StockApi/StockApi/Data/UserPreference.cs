using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace StockApi.Data;

// Theme / font choices of one user, so they follow the user to every device.
[Table("user_preferences")]
public class UserPreference
{
    [Key]
    public Guid UserId { get; set; }
    public string Data { get; set; } = "{}";        // small JSON text, validated by AccountController
    public DateTime UpdatedAt { get; set; }
}