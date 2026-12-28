using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Endpoints;
using Coffer.Api.Errors;

namespace Coffer.Api.Tests.Unit.Errors;

/// <summary>
/// The sentence a person reads when a folder write loses a race (ADR-0133 D6). An installed
/// Coffer has no reload button, so the sentence names Coffer, like the web sentences that
/// tell the reader to reload. The refusal is reachable only through a deadlock or a
/// concurrent write, so it is exercised here rather than through the endpoints.
/// </summary>
public sealed class AccountFolderChangedWordingTests
{
    [Fact]
    public async Task The_folders_changed_refusal_tells_the_reader_to_reload_Coffer()
    {
        var body = new MemoryStream();
        var ctx = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider(),
        };
        ctx.Response.Body = body;

        await AccountFoldersEndpoints.Changed().ExecuteAsync(ctx);

        Assert.Equal(BusinessError.Codes.AccountFolderChanged, ctx.Items[BusinessError.CodeItemKey]);
        using var doc = JsonDocument.Parse(Encoding.UTF8.GetString(body.ToArray()));
        Assert.Equal(
            "The folders were changed by someone else at the same time. Nothing was changed; reload Coffer and try again.",
            doc.RootElement.GetProperty("detail").GetString());
    }
}
