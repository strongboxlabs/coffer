using System.Net;
using System.Text.Json;

using Coffer.Api.Tests.Integration.Infra;

using Microsoft.AspNetCore.Hosting;

namespace Coffer.Api.Tests.Integration.Meta;

/// <summary>
/// Coffer is installable from a browser: the web app manifest and the icons it names are
/// static files that the browser fetches WITHOUT the sign-in cookie (an install prompt
/// is decided before any page script runs, and a manifest request carries credentials
/// only when asked to), so they must come from the same-origin static files before any
/// authentication, with the content types a browser checks, and under the security headers.
/// </summary>
/// <remarks>
/// The test host has no built web app, so it is given a web root of its own holding a
/// copy of the real <c>src/Web/public</c> files: what is proved is what the repository
/// ships, served by the real pipeline, not a file the test wrote.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class InstallableAppServingTests : DatabaseTest
{
    public InstallableAppServingTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    [Theory]
    [InlineData("/manifest.webmanifest", "application/manifest+json")]
    [InlineData("/icons/icon-192.png", "image/png")]
    [InlineData("/icons/icon-512.png", "image/png")]
    [InlineData("/icons/icon-maskable-192.png", "image/png")]
    [InlineData("/icons/icon-maskable-512.png", "image/png")]
    [InlineData("/icons/apple-touch-icon.png", "image/png")]
    [InlineData("/icons/favicon.svg", "image/svg+xml")]
    public async Task An_install_file_is_served_without_signing_in_with_its_content_type(
        string path, string contentType)
    {
        using var webRoot = WebRootWithPublicFiles.Create();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        await using var hosted = factory.WithWebHostBuilder(b => b.UseWebRoot(webRoot.Path));
        using var client = hosted.CreateClient();

        var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(contentType, response.Content.Headers.ContentType?.MediaType);
        // The bytes of the repository's own file, not a placeholder.
        var expected = await File.ReadAllBytesAsync(
            System.IO.Path.Combine(WebRootWithPublicFiles.PublicDirectory(), path.TrimStart('/')));
        Assert.Equal(expected, await response.Content.ReadAsByteArrayAsync());
    }

    [Theory]
    [InlineData("/manifest.webmanifest")]
    [InlineData("/icons/icon-192.png")]
    public async Task An_install_file_carries_the_usual_security_headers(string path)
    {
        using var webRoot = WebRootWithPublicFiles.Create();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        await using var hosted = factory.WithWebHostBuilder(b => b.UseWebRoot(webRoot.Path));
        using var client = hosted.CreateClient();

        var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var csp = string.Join(";", response.Headers.GetValues("Content-Security-Policy"));
        Assert.Contains("default-src 'self'", csp);
        // The manifest is covered by default-src: no directive of its own, none weakened.
        Assert.DoesNotContain("manifest-src", csp);
        Assert.DoesNotContain("unsafe-inline", csp);
        Assert.Equal("nosniff", Assert.Single(response.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("DENY", Assert.Single(response.Headers.GetValues("X-Frame-Options")));
        Assert.Equal("same-origin", Assert.Single(response.Headers.GetValues("Referrer-Policy")));
    }

    [Fact]
    public async Task Every_icon_the_manifest_names_is_served_as_a_png_of_the_size_it_claims()
    {
        using var webRoot = WebRootWithPublicFiles.Create();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        await using var hosted = factory.WithWebHostBuilder(b => b.UseWebRoot(webRoot.Path));
        using var client = hosted.CreateClient();

        var manifest = await client.GetStringAsync("/manifest.webmanifest");
        using var doc = JsonDocument.Parse(manifest);
        var icons = doc.RootElement.GetProperty("icons").EnumerateArray().ToList();
        Assert.NotEmpty(icons);

        foreach (var icon in icons)
        {
            var src = icon.GetProperty("src").GetString()!;
            var sizes = icon.GetProperty("sizes").GetString()!.Split('x').Select(int.Parse).ToArray();

            var response = await client.GetAsync(src);

            Assert.True(response.StatusCode == HttpStatusCode.OK, $"{src} answered {(int)response.StatusCode}");
            Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
            var png = await response.Content.ReadAsByteArrayAsync();
            // PNG signature, then the IHDR chunk's width and height.
            Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, png[..8]);
            Assert.Equal(sizes[0], (int)ReadBigEndianUInt32(png, 16));
            Assert.Equal(sizes[1], (int)ReadBigEndianUInt32(png, 20));
        }
    }

    [Fact]
    public async Task The_manifest_is_not_behind_the_api_so_a_signed_out_request_is_not_a_401()
    {
        // The guard on the claim above: the same host answers a protected API route 401 to
        // the same client, so a 200 for the manifest is the static files running first.
        using var webRoot = WebRootWithPublicFiles.Create();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        await using var hosted = factory.WithWebHostBuilder(b => b.UseWebRoot(webRoot.Path));
        using var client = hosted.CreateClient();

        var protectedApi = await client.GetAsync("/api/ledgers");
        var manifest = await client.GetAsync("/manifest.webmanifest");

        Assert.Equal(HttpStatusCode.Unauthorized, protectedApi.StatusCode);
        Assert.Equal(HttpStatusCode.OK, manifest.StatusCode);
    }

    private static uint ReadBigEndianUInt32(byte[] bytes, int offset) =>
        (uint)((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);

    /// <summary>A temporary web root holding a copy of the repository's <c>src/Web/public</c>
    /// files the install depends on, deleted on dispose.</summary>
    private sealed class WebRootWithPublicFiles : IDisposable
    {
        public string Path { get; }

        private WebRootWithPublicFiles(string path) => Path = path;

        public static WebRootWithPublicFiles Create()
        {
            var root = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(), $"coffer-tests-webroot.{Guid.NewGuid():N}");
            Directory.CreateDirectory(root);
            var publicDir = PublicDirectory();
            File.Copy(
                System.IO.Path.Combine(publicDir, "manifest.webmanifest"),
                System.IO.Path.Combine(root, "manifest.webmanifest"));
            var icons = System.IO.Path.Combine(root, "icons");
            Directory.CreateDirectory(icons);
            foreach (var file in Directory.EnumerateFiles(System.IO.Path.Combine(publicDir, "icons")))
                File.Copy(file, System.IO.Path.Combine(icons, System.IO.Path.GetFileName(file)));
            return new WebRootWithPublicFiles(root);
        }

        public static string PublicDirectory()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null)
            {
                var candidate = System.IO.Path.Combine(dir.FullName, "src", "Web", "public");
                if (File.Exists(System.IO.Path.Combine(dir.FullName, "Dockerfile"))
                    && File.Exists(System.IO.Path.Combine(candidate, "manifest.webmanifest")))
                {
                    return candidate;
                }
                dir = dir.Parent;
            }
            throw new DirectoryNotFoundException(
                $"Could not find src/Web/public walking up from {AppContext.BaseDirectory}.");
        }

        public void Dispose()
        {
            try { Directory.Delete(Path, recursive: true); }
            catch (IOException) { /* a temp directory left behind is not a failure */ }
        }
    }
}
