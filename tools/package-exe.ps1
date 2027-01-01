[CmdletBinding()]
param(
    [ValidateSet('win-x64', 'win-arm64', 'win-x86')]
    [string]$Runtime = 'win-x64',

    [ValidateSet('Full', 'Lite')]
    [string]$Edition = 'Full',

    [switch]$FrameworkDependent,

    [switch]$Clean,

    [string]$AppName = '',

    [switch]$Run,

    [switch]$RequireGoogleLogin,

    [switch]$OfficialUpdate
)

$ErrorActionPreference = 'Stop'

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-InsideRoot {
    param(
        [string]$Root,
        [string]$Target
    )
    $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
    $targetFull = [System.IO.Path]::GetFullPath($Target)
    if (-not $targetFull.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to operate outside project root: $targetFull"
    }
}

function Remove-PathWithRetry {
    param(
        [string]$Path,
        [int]$MaxAttempts = 5,
        [int]$DelayMilliseconds = 250,
        [switch]$IgnoreFailure
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        return $true
    }

    $lastError = $null
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
            return $true
        } catch {
            $lastError = $_
            if ($attempt -lt $MaxAttempts) {
                Start-Sleep -Milliseconds $DelayMilliseconds
            }
        }
    }

    if ($IgnoreFailure) {
        Write-Warning "Skipped cleanup for locked path: $Path`n$($lastError.Exception.Message)"
        return $false
    }

    throw $lastError
}

function Get-CanvasVersion {
    param([string]$Root)

    $indexPath = Join-Path $Root 'index.html'
    if (Test-Path $indexPath) {
        $html = Get-Content -LiteralPath $indexPath -Raw -Encoding UTF8
        if ($html -match '<title>[\s\S]*?[vV]([0-9]+(?:\.[0-9]+)*)') {
            return $Matches[1]
        }
    }

    $domPath = Join-Path $Root 'js\interaction\dom.js'
    if (Test-Path $domPath) {
        $dom = Get-Content -LiteralPath $domPath -Raw -Encoding UTF8
        if ($dom -match "return\s+``v\$\{version\}``;\s*\}\)\(\);\s*$" -and $dom -match "\|\|\s*'([0-9]+(?:\.[0-9]+)*)'") {
            return $Matches[1]
        }
    }

    $versionedHtml = Get-ChildItem -LiteralPath $Root -Filter '*_V*.html' -File -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($versionedHtml -and $versionedHtml.Name -match '_V([0-9]+(?:\.[0-9]+)*)\.html$') {
        return $Matches[1]
    }

    return '1.22'
}

function ConvertTo-CSharpStringContent {
    param([string]$Value)

    return $Value.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n')
}

function Get-GoogleOAuthConfig {
    param([string]$Root)

    $defaultClientId = 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com'
    $defaultClientSecret = 'YOUR_GOOGLE_CLIENT_SECRET'

    $envClientId = [Environment]::GetEnvironmentVariable('KAGUYA_GOOGLE_CLIENT_ID')
    $envClientSecret = [Environment]::GetEnvironmentVariable('KAGUYA_GOOGLE_CLIENT_SECRET')
    if (-not [string]::IsNullOrWhiteSpace($envClientId) -and -not [string]::IsNullOrWhiteSpace($envClientSecret)) {
        return @{
            ClientId = $envClientId.Trim()
            ClientSecret = $envClientSecret.Trim()
            Source = 'environment variables'
            Configured = $true
        }
    }

    $candidates = New-Object System.Collections.Generic.List[System.IO.FileInfo]
    foreach ($fixedName in @('client_secret.json', 'credentials.json')) {
        $fixedPath = Join-Path $Root $fixedName
        if (Test-Path -LiteralPath $fixedPath -PathType Leaf) {
            $candidates.Add((Get-Item -LiteralPath $fixedPath))
        }
    }
    $globbed = Get-ChildItem -LiteralPath $Root -Filter 'client_secret*.json' -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne 'client_secret.json' } |
        Sort-Object Name
    foreach ($item in $globbed) {
        $candidates.Add($item)
    }

    foreach ($file in $candidates) {
        try {
            $raw = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8
            $parsed = $raw | ConvertFrom-Json
            $section = $null
            if ($null -ne $parsed.installed) {
                $section = $parsed.installed
            } elseif ($null -ne $parsed.web) {
                $section = $parsed.web
            } else {
                $section = $parsed
            }

            $cid = [string]$section.client_id
            $csec = [string]$section.client_secret
            if (-not [string]::IsNullOrWhiteSpace($cid) -and
                -not [string]::IsNullOrWhiteSpace($csec) -and
                -not $cid.Trim().StartsWith('YOUR_GOOGLE_CLIENT_', [System.StringComparison]::OrdinalIgnoreCase) -and
                -not $csec.Trim().StartsWith('YOUR_GOOGLE_CLIENT_', [System.StringComparison]::OrdinalIgnoreCase)) {
                return @{
                    ClientId = $cid.Trim()
                    ClientSecret = $csec.Trim()
                    Source = $file.Name
                    Configured = $true
                }
            }
        } catch {
            Write-Warning 'Unable to parse a Google OAuth configuration file.'
        }
    }

    return @{
        ClientId = $defaultClientId
        ClientSecret = $defaultClientSecret
        Source = 'placeholder'
        Configured = $false
    }
}

function ConvertTo-XmlEscapedContent {
    param([string]$Value)

    return [System.Security.SecurityElement]::Escape($Value)
}

function Get-DotNetVersion {
    param([string]$Version)

    $parts = @($Version -split '\.')
    while ($parts.Count -lt 4) {
        $parts += '0'
    }
    return ($parts[0..3] -join '.')
}

function Get-DefaultAppNamePrefix {
    return (-join ([char[]](0x8F89, 0x591C, 0x59EC))) + '.Canvas V'
}

function Get-LegacyIconFileName {
    return (-join ([char[]](0x8F89, 0x591C, 0x59EC))) + '.Canvas' + (-join ([char[]](0x56FE, 0x6807))) + '.webp'
}

function Get-FullSuffix {
    return ' ' + (-join ([char[]](0x5B8C, 0x6574, 0x7248)))
}

function Get-LiteSuffix {
    return ' ' + (-join ([char[]](0x8F7B, 0x91CF, 0x7248)))
}

function Convert-WebpToIco {
    param(
        [string]$SourceWebp,
        [string]$DestinationIco,
        [string]$Workspace
    )

    $python = Get-Command python -ErrorAction SilentlyContinue
    if ($python) {
        $converter = Join-Path $Workspace 'convert_icon.py'
@'
import sys
from pathlib import Path
from PIL import Image, ImageOps

src = Path(sys.argv[1])
dst = Path(sys.argv[2])

image = Image.open(src).convert("RGBA")
base = ImageOps.contain(image, (256, 256), Image.Resampling.LANCZOS)
canvas = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
canvas.paste(base, ((256 - base.width) // 2, (256 - base.height) // 2), base)
canvas.save(dst, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
'@ | Set-Content -LiteralPath $converter -Encoding UTF8

        & $python.Source $converter $SourceWebp $DestinationIco
        if ($LASTEXITCODE -ne 0) {
            throw "Python icon conversion failed with exit code $LASTEXITCODE"
        }
        return
    }

    $ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($ffmpeg) {
        & $ffmpeg.Source -y -i $SourceWebp -vf "scale=256:256:force_original_aspect_ratio=decrease,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=0x00000000" $DestinationIco
        if ($LASTEXITCODE -ne 0) {
            throw "ffmpeg icon conversion failed with exit code $LASTEXITCODE"
        }
        return
    }

    throw "Cannot convert WebP icon to ICO. Install Python with Pillow, or ffmpeg, then run the build again."
}

function Ensure-AppIcon {
    param(
        [string]$Root,
        [string]$Workspace
    )

    $assetsDir = Join-Path $Root 'assets'
    $legacyIcon = Join-Path $Root (Get-LegacyIconFileName)
    $iconWebp = Join-Path $assetsDir 'app-icon.webp'
    $iconIco = Join-Path $assetsDir 'app-icon.ico'
    New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null

    if ((Test-Path $legacyIcon) -and -not (Test-Path $iconWebp)) {
        Move-Item -LiteralPath $legacyIcon -Destination $iconWebp -Force
    }

    if (-not (Test-Path $iconIco)) {
        if (-not (Test-Path $iconWebp)) {
            throw "Icon source not found. Put the original WebP icon in the project root, or use assets\app-icon.webp."
        }
        Convert-WebpToIco -SourceWebp $iconWebp -DestinationIco $iconIco -Workspace $Workspace
    } elseif ((Test-Path $iconWebp) -and ((Get-Item -LiteralPath $iconWebp).LastWriteTimeUtc -gt (Get-Item -LiteralPath $iconIco).LastWriteTimeUtc)) {
        Convert-WebpToIco -SourceWebp $iconWebp -DestinationIco $iconIco -Workspace $Workspace
    }

    return $iconIco
}

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$BuildRoot = Join-Path $ProjectRoot '.build\webview2-host'
$BuildSessionName = 'session-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
$BuildSessionRoot = Join-Path $BuildRoot $BuildSessionName
$StageApp = Join-Path $BuildSessionRoot 'app'
$OutputDir = Join-Path $ProjectRoot 'dist-exe'
$PublishRoot = Join-Path $BuildSessionRoot 'publish'
$ProjectFile = Join-Path $BuildSessionRoot 'KaguyaCanvasHost.csproj'
$ProgramFile = Join-Path $BuildSessionRoot 'Program.cs'
$ManifestFile = Join-Path $BuildSessionRoot 'app.manifest'
$BuildIconFile = Join-Path $BuildSessionRoot 'app-icon.ico'

Assert-InsideRoot -Root $ProjectRoot -Target $BuildRoot
Assert-InsideRoot -Root $ProjectRoot -Target $BuildSessionRoot
Assert-InsideRoot -Root $ProjectRoot -Target $OutputDir
Assert-InsideRoot -Root $ProjectRoot -Target $PublishRoot

if ($FrameworkDependent) {
    $Edition = 'Lite'
}
$IsLiteEdition = $Edition -eq 'Lite'
$ModeLabel = if ($IsLiteEdition) { 'Lite: framework-dependent single-file exe' } else { 'Full: self-contained compressed single-file exe' }
$TargetRequirement = if ($IsLiteEdition) {
    'Requires .NET 10 Desktop Runtime for the target architecture and Microsoft Edge WebView2 Runtime. If unsure, choose Full.'
} else {
    'Includes .NET runtime; target PC only needs Microsoft Edge WebView2 Runtime, which is present on most Windows 10/11 PCs.'
}

$CanvasVersion = Get-CanvasVersion -Root $ProjectRoot

if ([string]::IsNullOrWhiteSpace($AppName)) {
    $AppName = (-join ([char[]](0x8F89, 0x591C, 0x59EC))) + ".Canvas V$CanvasVersion"
    if ($IsLiteEdition) {
        $AppName += Get-LiteSuffix
    } else {
        $AppName += Get-FullSuffix
    }
}
$InvalidFileNameChars = [System.IO.Path]::GetInvalidFileNameChars()
foreach ($char in $InvalidFileNameChars) {
    $AppName = $AppName.Replace([string]$char, '_')
}
$PublisherName = 'Quicker ' + (-join ([char[]](0x5730, 0x7403, 0x6751, 0x00B7, 0x7965, 0x777F, 0x5FA1, 0x514D)))
$AssemblyName = $AppName
$WindowTitle = (-join ([char[]](0x8F89, 0x591C, 0x59EC))) + ".Canvas V$CanvasVersion"
if ($IsLiteEdition) {
    $WindowTitle += Get-LiteSuffix
} else {
    $WindowTitle += Get-FullSuffix
}
$CleanVersion = $CanvasVersion -replace '[^a-zA-Z0-9]', '_'
$HostEditionKey = if ($IsLiteEdition) { 'Lite' } else { 'Full' }
$HostInstanceKey = "Kaguya.Canvas"
$SingleInstanceMutexName = "$HostInstanceKey.$CleanVersion.SingleInstance"
$SingleInstancePipeName = "$HostInstanceKey.$CleanVersion.FileOpenPipe"
$AppDataSubdirectoryName = "Kaguya.Canvas"
$GoogleTokenFileName = 'google-token.json'
$PublishDir = Join-Path $PublishRoot $HostEditionKey
$DotNetVersion = Get-DotNetVersion -Version $CanvasVersion

Write-Step "Checking prerequisites"
$googleOAuthConfig = Get-GoogleOAuthConfig -Root $ProjectRoot
$isReleaseBuild = $RequireGoogleLogin -or ($env:GITHUB_WORKFLOW_REF -match '/\.github/workflows/release\.yml@')
if ($isReleaseBuild -and (!$googleOAuthConfig.Configured -or
    $googleOAuthConfig.ClientId -like 'YOUR_GOOGLE_CLIENT_*' -or
    $googleOAuthConfig.ClientSecret -like 'YOUR_GOOGLE_CLIENT_*')) {
    throw 'User builds require Google desktop OAuth configuration.'
}

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw ".NET SDK was not found. Install the .NET 10 SDK specified in global.json."
}

Push-Location -LiteralPath $ProjectRoot
try {
    $sdkVersion = dotnet --version
    if ($LASTEXITCODE -ne 0 -or $sdkVersion -notmatch '^10\.0\.\d+$') {
        throw "Install the .NET 10 SDK specified in global.json. No output has been replaced."
    }
} finally { Pop-Location }

foreach ($required in @('index.html', 'css', 'js')) {
    $path = Join-Path $ProjectRoot $required
    if (-not (Test-Path $path)) {
        throw "Required project item not found: $required"
    }
}

Write-Host "Project: $ProjectRoot"
Write-Host "Runtime: $Runtime"
Write-Host "Edition: $Edition"
Write-Host "Mode:    $ModeLabel"
Write-Host "Target:  $TargetRequirement"
Write-Host "Version: V$CanvasVersion"
Write-Host "Exe:     $AppName.exe"

Write-Step "Preparing build workspace"
if ($Clean -and (Test-Path $BuildRoot)) {
    Remove-PathWithRetry -Path $BuildRoot -IgnoreFailure
}
New-Item -ItemType Directory -Force -Path $BuildRoot, $BuildSessionRoot, $StageApp, $OutputDir, $PublishRoot, $PublishDir | Out-Null

Write-Step "Preparing app icon"
$AppIconFile = Ensure-AppIcon -Root $ProjectRoot -Workspace $BuildRoot
Copy-Item -LiteralPath $AppIconFile -Destination $BuildIconFile -Force
Write-Host "Icon: $AppIconFile"

Write-Step "Copying canvas files"
Copy-Item -LiteralPath (Join-Path $ProjectRoot 'index.html') -Destination (Join-Path $StageApp 'index.html') -Force

$assetDirs = @('css', 'js', 'assets', 'images', 'img', 'fonts')
foreach ($dir in $assetDirs) {
    $source = Join-Path $ProjectRoot $dir
    if (Test-Path $source) {
        Copy-Item -LiteralPath $source -Destination (Join-Path $StageApp $dir) -Recurse -Force
    }
}

$ReferenceDirName = -join ([char[]](0x53C2, 0x8003))
$NativePngCompressorCandidates = @(
    (Join-Path $PSScriptRoot 'native\pngcompress-lib.dll'),
    (Join-Path (Join-Path $ProjectRoot $ReferenceDirName) 'pngcompress-lib.dll')
)
$NativePngCompressorSource = $NativePngCompressorCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($Runtime -eq 'win-x64') {
    if (-not $NativePngCompressorSource) {
        Write-Warning "Native PNG compressor DLL was not found (pngcompress-lib.dll). PNG compression will fall back when running this build."
    } else {
        $NativeAppDir = Join-Path $StageApp 'native'
        New-Item -ItemType Directory -Force -Path $NativeAppDir | Out-Null
        Copy-Item -LiteralPath $NativePngCompressorSource -Destination (Join-Path $NativeAppDir 'pngcompress-lib.dll') -Force
    }
} else {
    Write-Warning "Native PNG compressor is only available for win-x64. PNG compression will fall back when running this build."
}

Write-Step "Writing native WebView2 host"
$projectFileContent = @'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>WinExe</OutputType>
    <TargetFramework>net10.0-windows</TargetFramework>
    <AlwaysIncludeCoreFrameworkInRuntimeConfig Condition="'$(SelfContained)' != 'true'">false</AlwaysIncludeCoreFrameworkInRuntimeConfig>
    <UseWindowsForms>true</UseWindowsForms>
    <Nullable>disable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <AssemblyName>__ASSEMBLY_NAME__</AssemblyName>
    <AssemblyTitle>__ASSEMBLY_TITLE__</AssemblyTitle>
    <Product>__PRODUCT_NAME__</Product>
    <FileDescription>__FILE_DESCRIPTION__</FileDescription>
    <Company>__COMPANY_NAME__</Company>
    <Authors>__AUTHORS__</Authors>
    <Version>__VERSION__</Version>
    <AssemblyVersion>__ASSEMBLY_VERSION__</AssemblyVersion>
    <FileVersion>__ASSEMBLY_VERSION__</FileVersion>
    <InformationalVersion>__VERSION__</InformationalVersion>
    <RootNamespace>KaguyaCanvasHost</RootNamespace>
    <ApplicationManifest>app.manifest</ApplicationManifest>
    <ApplicationIcon>app-icon.ico</ApplicationIcon>
    <ApplicationHighDpiMode>PerMonitorV2</ApplicationHighDpiMode>
    <PublishTrimmed>false</PublishTrimmed>
    <ProduceReferenceAssembly>false</ProduceReferenceAssembly>
    <GenerateDocumentationFile>false</GenerateDocumentationFile>
    <CopyOutputSymbolsToPublishDirectory>false</CopyOutputSymbolsToPublishDirectory>
    <NoWarn>$(NoWarn);MSB3277</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.Web.WebView2" Version="1.0.3124.44" />
  </ItemGroup>
  <ItemGroup>
    <EmbeddedResource Include="app\**\*.*">
      <LogicalName>app/%(RecursiveDir)%(Filename)%(Extension)</LogicalName>
    </EmbeddedResource>
  </ItemGroup>
</Project>
'@
$projectFileContent = $projectFileContent.Replace('__ASSEMBLY_NAME__', (ConvertTo-XmlEscapedContent -Value $AssemblyName))
$projectFileContent = $projectFileContent.Replace('__ASSEMBLY_TITLE__', (ConvertTo-XmlEscapedContent -Value $AppName))
$projectFileContent = $projectFileContent.Replace('__PRODUCT_NAME__', (ConvertTo-XmlEscapedContent -Value $AppName))
$projectFileContent = $projectFileContent.Replace('__FILE_DESCRIPTION__', (ConvertTo-XmlEscapedContent -Value $AppName))
$projectFileContent = $projectFileContent.Replace('__COMPANY_NAME__', (ConvertTo-XmlEscapedContent -Value $PublisherName))
$projectFileContent = $projectFileContent.Replace('__AUTHORS__', (ConvertTo-XmlEscapedContent -Value $PublisherName))
$projectFileContent = $projectFileContent.Replace('__VERSION__', (ConvertTo-XmlEscapedContent -Value $CanvasVersion))
$projectFileContent = $projectFileContent.Replace('__ASSEMBLY_VERSION__', (ConvertTo-XmlEscapedContent -Value $DotNetVersion))
$projectFileContent | Set-Content -LiteralPath $ProjectFile -Encoding UTF8

@'
<?xml version="1.0" encoding="utf-8"?>
<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1">
  <assemblyIdentity version="1.0.0.0" name="KaguyaCanvasHost.app"/>
</assembly>
'@ | Set-Content -LiteralPath $ManifestFile -Encoding UTF8

$windowTitleLiteral = ConvertTo-CSharpStringContent -Value $WindowTitle
$singleInstanceMutexNameLiteral = ConvertTo-CSharpStringContent -Value $SingleInstanceMutexName
$singleInstancePipeNameLiteral = ConvertTo-CSharpStringContent -Value $SingleInstancePipeName
$appDataSubdirectoryNameLiteral = ConvertTo-CSharpStringContent -Value $AppDataSubdirectoryName
$googleTokenFileNameLiteral = ConvertTo-CSharpStringContent -Value $GoogleTokenFileName
if ($googleOAuthConfig.Configured) {
    Write-Host "Loaded Google OAuth credentials from $($googleOAuthConfig.Source)" -ForegroundColor Green
} else {
    Write-Warning "Google OAuth credentials not found (place client_secret.json in project root). Google Drive login will be disabled in this build."
}
$googleClientIdLiteral = ConvertTo-CSharpStringContent -Value $googleOAuthConfig.ClientId
$googleClientSecretLiteral = ConvertTo-CSharpStringContent -Value $googleOAuthConfig.ClientSecret

$programSource = @'
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO.Pipes;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace KaguyaCanvasHost;

internal static class Program
{
    private const string SingleInstanceMutexName = BuildConfig.SingleInstanceMutexName;
    private const string SingleInstancePipeName = BuildConfig.SingleInstancePipeName;

    [STAThread]
    private static void Main(string[] args)
    {
        if (UpdateHandoff.TryRunSwapHelper()) return;
        using var session = DesktopLaunch.Enter();
        if (session.Blocked) return;
        string[] cleanedArgs = args
            .Select(arg => arg?.Trim().Trim('"') ?? string.Empty)
            .Where(arg => !string.IsNullOrWhiteSpace(arg))
            .ToArray();
        string initialPath = cleanedArgs
            .FirstOrDefault(path => path.EndsWith(".kagyv", StringComparison.OrdinalIgnoreCase) && File.Exists(path)) ?? string.Empty;
        List<string> initialImagePaths = cleanedArgs
            .Select(CanvasForm.NormalizeImageFilePath)
            .Where(path => !string.IsNullOrWhiteSpace(path))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        using Mutex singleInstanceMutex = new(false, SingleInstanceMutexName, out bool isFirstInstance);
        if (!isFirstInstance)
        {
            TryForwardLaunchArguments(initialPath, initialImagePaths);
            if (DesktopLaunch.Trial) Environment.ExitCode = 42;
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, _) => { };
        AppDomain.CurrentDomain.UnhandledException += (_, _) => { };
        CanvasForm.ImportLegacySettings();
        CanvasForm.ApplyPendingMainDirectory();
        using var form = new CanvasForm(initialPath, initialImagePaths, SingleInstancePipeName);
        Application.Run(form);
        UpdateHandoff.SwapRequest? swap = form.FinishDesktopUpdate();
        if (swap != null)
        {
            singleInstanceMutex.Dispose();
            session.Switch(swap, CanvasForm.GetConfiguredTempDirectory());
        }
    }

    private static bool TryForwardLaunchArguments(string canvasPath, List<string> imagePaths)
    {
        string normalizedCanvas = CanvasForm.NormalizeInitialCanvasPath(canvasPath);
        List<string> normalizedImages = (imagePaths ?? new List<string>())
            .Select(CanvasForm.NormalizeImageFilePath)
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .ToList();
        try
        {
            string payload = JsonSerializer.Serialize(new
            {
                kagyv = normalizedCanvas,
                images = normalizedImages
            });
            for (int i = 0; i < 3; i++)
            {
                try
                {
                    using NamedPipeClientStream client = new(".", SingleInstancePipeName, PipeDirection.Out);
                    client.Connect(500);
                    using StreamWriter writer = new(client, Encoding.UTF8) { AutoFlush = true };
                    writer.WriteLine(payload);
                    return true;
                }
                catch
                {
                    if (i == 2) throw;
                    System.Threading.Thread.Sleep(100);
                }
            }
            return true;
        }
        catch
        {
            return false;
        }
    }
}

internal sealed partial class CanvasForm : Form
{
    private static readonly HttpClient HttpClient = new(new SocketsHttpHandler
    {
        UseProxy = true,
        DefaultProxyCredentials = CredentialCache.DefaultCredentials,
        MaxConnectionsPerServer = int.MaxValue,
        EnableMultipleHttp2Connections = true,
        PooledConnectionLifetime = TimeSpan.FromMinutes(10)
    }) { Timeout = Timeout.InfiniteTimeSpan };
    private const string AppHostName = "localhost";
    private const int GoogleOAuthLoopbackPort = 38438;
    private const string GoogleClientId = BuildConfig.GoogleClientId;
    private const string GoogleClientSecret = BuildConfig.GoogleClientSecret;
    private const string GoogleScope = "openid email profile https://www.googleapis.com/auth/drive.file";
    private const string GoogleConfigFileName = "kaguyav-canvas-config-v2.json";
    private const string GoogleRedirectUri = "http://127.0.0.1:38438/oauth/google/callback";
    private const string DefaultDataDirectoryName = "Kaguya.Canvas";
    private const string DefaultTempDirectoryName = "Kaguya.Canvas";
    private static readonly HashSet<string> FolderImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif"
    };
    private HttpListener? _httpServer;
    private int _httpServerPort;
    private HttpListener? _httpProxyServer;
    private int[] _httpProxyPorts = Array.Empty<int>();
    private const int HttpProxyPoolPortCount = 36;
    private string _httpServerToken = string.Empty;
    private readonly WebView2 webView = new();
    private readonly NotifyIcon notifyIcon = new();
    private readonly ContextMenuStrip trayContextMenu = new();
    private readonly System.Windows.Forms.Timer trayFlashTimer = new();
    private Icon? emptyTrayIcon;
    private bool trayFlashState;
    private readonly string initialCanvasPath;
    private readonly List<string> initialImagePaths;
    private readonly object initialImagePathsLock = new();
    private readonly string singleInstancePipeName;
    private readonly object binaryWriteSessionsLock = new();
    private readonly Dictionary<string, BinaryWriteSession> binaryWriteSessions = new(StringComparer.Ordinal);
    private readonly object photoshopImportLock = new();
    private sealed class PhotoshopImportSession
    {
        public string Id { get; init; } = "";
        public string? AbortPath { get; set; }
        public bool Cancelled { get; set; }
    }
    private readonly List<PhotoshopImportSession> photoshopImports = new();
    private readonly object pngCompressorLock = new();
    private IntPtr pngCompressorLibraryHandle = IntPtr.Zero;
    private PngQuantDelegate? pngQuantDelegate;
    private CancellationTokenSource? pipeListenerCancellation;
    private FormWindowState lastNonMinimizedState = FormWindowState.Maximized;
    private FormWindowState previousWindowState = FormWindowState.Maximized;
    private int lastNormalWidth = -1;
    private int lastNormalHeight = -1;
    private int lastNormalX = -1;
    private int lastNormalY = -1;
    private bool googleOAuthInProgress;
    private bool googleDriveDisconnecting;
    private string lastGoogleLoginError = string.Empty;
    private bool closeConfirmed;
    private string closeAttempt = "";
    private bool nativeDialogOpen;
    private bool initialCanvasLoaded;
    private string appRootUriPrefix = string.Empty;
    private string appFilesDirectory = string.Empty;
    private string mainDataDirectory = GetConfiguredMainDataDirectory();
    private string tempDirectory = GetConfiguredTempDirectory();
    private string googleTokenFile = string.Empty;
    private GoogleTokenState googleTokenState = new();
    private FileStream? _instanceLockStream;
    private DateTime lastPerfSampleUtc = DateTime.MinValue;
    private TimeSpan lastPerfCpuTime = TimeSpan.Zero;
    private ulong lastPerfReadBytes;
    private ulong lastPerfWriteBytes;

    private sealed class WorkspaceFilePayload
    {
        public string path { get; init; } = string.Empty;
        public string name { get; init; } = string.Empty;
        public long size { get; init; }
    }

    private sealed class ImageFilePayload
    {
        public string path { get; init; } = string.Empty;
        public string name { get; init; } = string.Empty;
        public long size { get; init; }
    }

    private sealed class PhotoshopImportItem
    {
        public string path { get; set; } = string.Empty;
        public string layerName { get; set; } = string.Empty;
        public string documentName { get; set; } = string.Empty;
        public int retryDocumentId { get; set; }
    }

    private sealed class BinaryWriteSession : IDisposable
    {
        public string Id { get; init; } = string.Empty;
        public string Path { get; init; } = string.Empty;
        public string FinalPath { get; init; } = string.Empty;
        public string CacheKind { get; init; } = string.Empty;
        public bool ReplaceOnEnd { get; init; }
        public string ExpectedVersion { get; init; } = "missing";
        public FileStream Stream { get; init; } = null!;
        public long BytesWritten { get; set; }

        public void Dispose()
        {
            Stream.Dispose();
        }
    }

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate int PngQuantDelegate(byte[] bitmap, int width, int height, int quality, out IntPtr outputPointer);

    public CanvasForm(string? initialPath, List<string>? imagePaths = null, string? pipeName = null)
    {
        initialCanvasPath = NormalizeInitialCanvasPath(initialPath);
        initialImagePaths = (imagePaths ?? new List<string>())
            .Select(NormalizeImageFilePath)
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        singleInstancePipeName = pipeName ?? string.Empty;
        Text = BuildConfig.WindowTitle;
        Width = 1440;
        Height = 900;
        MinimumSize = new Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;



        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? Icon;
        emptyTrayIcon = Icon != null ? CreateEmptyIcon(Icon.Width, Icon.Height) : CreateEmptyIcon(32, 32);
        notifyIcon.Icon = Icon;
        notifyIcon.Text = Text.Length > 63 ? Text[..63] : Text;
        notifyIcon.Visible = true;
        notifyIcon.BalloonTipClicked += (_, _) => RestoreAppWindowFromNotification();

        ToolStripMenuItem showMenuItem = new("\u663E\u793A\u4E3B\u7A97\u53E3", null, (_, _) => RestoreAppWindowFromNotification());
        showMenuItem.Font = new Font(showMenuItem.Font, FontStyle.Bold);
        ToolStripSeparator traySep = new();
        ToolStripMenuItem exitMenuItem = new("\u9000\u51FA", null, (_, _) => {
            RestoreAppWindowFromNotification();
            Close();
        });
        trayContextMenu.Items.Add(showMenuItem);
        trayContextMenu.Items.Add(traySep);
        trayContextMenu.Items.Add(exitMenuItem);
        notifyIcon.ContextMenuStrip = trayContextMenu;

        notifyIcon.MouseClick += (_, e) => {
            if (e.Button == MouseButtons.Left)
            {
                RestoreAppWindowFromNotification();
            }
        };
        notifyIcon.DoubleClick += (_, _) => RestoreAppWindowFromNotification();

        trayFlashTimer.Interval = 450;
        trayFlashTimer.Tick += (_, _) => {
            try
            {
                if (IsDisposed || Disposing || notifyIcon == null) return;
                trayFlashState = !trayFlashState;
                notifyIcon.Icon = trayFlashState && emptyTrayIcon != null ? emptyTrayIcon : Icon;
            }
            catch { }
        };

        Activated += (_, _) => {
            if (!IsDisposed && !Disposing && !nativeDialogOpen)
            {
                StopTrayAndTaskbarFlashing();
                try
                {
                    if (webView?.CoreWebView2 != null)
                    {
                        webView.CoreWebView2.Resume();
                        SetWebView2ControllerVisibility(true);
                    }
                    webView.Focus();
                }
                catch { }
            }
        };
        GotFocus += (_, _) => {
            if (!IsDisposed && !Disposing && !nativeDialogOpen)
            {
                StopTrayAndTaskbarFlashing();
                try { webView.Focus(); } catch { }
            }
        };

        webView.Dock = DockStyle.Fill;
        Controls.Add(webView);

        Load += async (_, _) => await InitializeAsync();
        FormClosing += HandleFormClosing;
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);

        Rectangle screenBounds = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1440, 900);
        int defaultWidth = (int)(screenBounds.Width * 2.0 / 3.0);
        int defaultHeight = (int)(screenBounds.Height * 2.0 / 3.0);

        if (defaultWidth < 960) defaultWidth = 960;
        if (defaultHeight < 640) defaultHeight = 640;

        HostSettings settings = LoadHostSettings();

        int targetWidth = (settings.windowWidth >= 960) ? settings.windowWidth.Value : defaultWidth;
        int targetHeight = (settings.windowHeight >= 640) ? settings.windowHeight.Value : defaultHeight;

        lastNormalWidth = targetWidth;
        lastNormalHeight = targetHeight;

        Width = targetWidth;
        Height = targetHeight;

        // Position Restoration and Multi-monitor validation
        if (settings.windowX != null && settings.windowY != null)
        {
            int savedX = settings.windowX.Value;
            int savedY = settings.windowY.Value;

            bool isVisible = false;
            foreach (Screen screen in Screen.AllScreens)
            {
                // Multi-screen boundary overlap checks
                if (savedX >= screen.WorkingArea.Left - targetWidth + 100 && 
                    savedX <= screen.WorkingArea.Right - 100 &&
                    savedY >= screen.WorkingArea.Top && 
                    savedY <= screen.WorkingArea.Bottom - 100)
                {
                    isVisible = true;
                    break;
                }
            }

            if (isVisible)
            {
                StartPosition = FormStartPosition.Manual;
                Left = savedX;
                Top = savedY;
                lastNormalX = savedX;
                lastNormalY = savedY;
            }
            else
            {
                StartPosition = FormStartPosition.CenterScreen;
            }
        }
        else
        {
            StartPosition = FormStartPosition.CenterScreen;
        }

        WindowState = FormWindowState.Maximized;

        previousWindowState = WindowState;

        if (WindowState == FormWindowState.Normal)
        {
            lastNormalX = Left;
            lastNormalY = Top;
        }
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (WindowState != FormWindowState.Minimized)
        {
            lastNonMinimizedState = WindowState;
        }

        if (WindowState == FormWindowState.Normal && 
            Visible && 
            !Disposing && 
            !IsDisposed && 
            Width >= 960 && 
            Height >= 640)
        {
            lastNormalWidth = Width;
            lastNormalHeight = Height;
            lastNormalX = Left;
            lastNormalY = Top;
        }

        if (WindowState != previousWindowState)
        {
            previousWindowState = WindowState;
            HandleWindowStateChangedForPowerSaving();
            SaveWindowSettings();
        }
    }

    private void HandleWindowStateChangedForPowerSaving()
    {
        if (webView?.CoreWebView2 == null) return;
        try
        {
            if (WindowState == FormWindowState.Minimized)
            {
                SetWebView2ControllerVisibility(false);
                _ = webView.CoreWebView2.TrySuspendAsync();
            }
            else
            {
                webView.CoreWebView2.Resume();
                SetWebView2ControllerVisibility(true);
            }
        }
        catch { }
    }

    private void SetWebView2ControllerVisibility(bool isVisible)
    {
        try
        {
            var controllerProp = webView.GetType().GetProperty("CoreWebView2Controller", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
            if (controllerProp != null)
            {
                var controller = controllerProp.GetValue(webView);
                if (controller != null)
                {
                    var isVisibleProp = controller.GetType().GetProperty("IsVisible");
                    isVisibleProp?.SetValue(controller, isVisible);
                }
            }
        }
        catch { }
    }

    protected override void OnResizeEnd(EventArgs e)
    {
        base.OnResizeEnd(e);
        if (WindowState == FormWindowState.Normal)
        {
            lastNormalWidth = Width;
            lastNormalHeight = Height;
            lastNormalX = Left;
            lastNormalY = Top;
            SaveWindowSettings();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (!e.Cancel)
        {
            StopMcpServer();
            StopAllComfyRelayServers();
            SaveWindowSettings();
        }
    }

    private void SaveWindowSettings()
    {
        if (factorySettingsRestored) return;
        try
        {
            HostSettings settings = LoadHostSettings();
            if (lastNormalWidth >= 960 && lastNormalHeight >= 640)
            {
                settings.windowWidth = lastNormalWidth;
                settings.windowHeight = lastNormalHeight;
            }
            if (lastNormalX != -1 && lastNormalY != -1)
            {
                settings.windowX = lastNormalX;
                settings.windowY = lastNormalY;
            }
            if (WindowState != FormWindowState.Minimized)
            {
                settings.windowState = WindowState.ToString();
            }
            SaveHostSettings(settings);
        }
        catch { }
    }

    public static string NormalizeInitialCanvasPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return string.Empty;
        try
        {
            string fullPath = Path.GetFullPath(path);
            return File.Exists(fullPath) && (string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase) || string.Equals(Path.GetExtension(fullPath), ".kagy", StringComparison.OrdinalIgnoreCase))
                ? fullPath
                : string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    public static string NormalizeReadableLocalFilePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return string.Empty;
        try
        {
            string trimmed = path.Trim().Trim('"');
            if (string.IsNullOrWhiteSpace(trimmed)) return string.Empty;
            string fullPath = Path.GetFullPath(trimmed);
            if (!File.Exists(fullPath)) return string.Empty;
            string ext = Path.GetExtension(fullPath);
            if (string.Equals(ext, ".kagyv", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(ext, ".kagy", StringComparison.OrdinalIgnoreCase) ||
                FolderImageExtensions.Contains(ext) ||
                string.Equals(ext, ".svg", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(ext, ".mp4", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(ext, ".webm", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(ext, ".pdf", StringComparison.OrdinalIgnoreCase))
            {
                return fullPath;
            }
            return string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    public static string NormalizeImageFilePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return string.Empty;
        try
        {
            string trimmed = path.Trim().Trim('"');
            if (string.IsNullOrWhiteSpace(trimmed)) return string.Empty;
            string fullPath = Path.GetFullPath(trimmed);
            return File.Exists(fullPath) && FolderImageExtensions.Contains(Path.GetExtension(fullPath))
                ? fullPath
                : string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    public static string NormalizeFilePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return string.Empty;
        try
        {
            string trimmed = path.Trim().Trim('"');
            if (string.IsNullOrWhiteSpace(trimmed)) return string.Empty;
            return Path.GetFullPath(trimmed);
        }
        catch
        {
            return string.Empty;
        }
    }

    private async Task InitializeAsync()
    {
        try
        {
            string appFolder = await Task.Run(AssetExtractor.Extract);
            appFilesDirectory = appFolder;
            string virtualHostRoot = $"http://{AppHostName}/";
            appRootUriPrefix = virtualHostRoot;
            Directory.CreateDirectory(mainDataDirectory);
            Directory.CreateDirectory(tempDirectory);
            googleTokenFile = Path.Combine(mainDataDirectory, BuildConfig.GoogleTokenFileName);
            LoadGoogleTokenState();
            string userDataFolder = DetermineUserDataFolder();

            CoreWebView2EnvironmentOptions environmentOptions = new CoreWebView2EnvironmentOptions();
            string diskCacheFolder = Path.Combine(tempDirectory, "WebView2Cache");
            Directory.CreateDirectory(diskCacheFolder);
            // Use Skia Ganesh GPU hardware rasterization (analytic AA for superellipse corners)
            // instead of Skia Graphite 4x MSAA, keeping full GPU acceleration and 160 FPS.
            environmentOptions.AdditionalBrowserArguments = $"--disk-cache-dir=\"{diskCacheFolder}\" --enable-features=CalculateNativeWinOcclusion --disable-features=SkiaGraphite --enable-gpu-rasterization --ignore-gpu-blocklist --enable-accelerated-2d-canvas --enable-zero-copy";

            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: userDataFolder,
                options: environmentOptions);

            await webView.EnsureCoreWebView2Async(environment);

            // 启动本地 HTTP 服务器
            StartLocalHttpServer();

            // 注入端口、安全 Token、目录与默认下载目录到前端页面（在页面所有的 DOM 加载前注入）
            await webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                $"window.__KAGUYA_HTTP_PORT__ = {_httpServerPort}; window.__KAGUYA_HTTP_PROXY_PORTS__ = [{string.Join(",", _httpProxyPorts)}]; window.__KAGUYA_HTTP_TOKEN__ = \"{_httpServerToken}\"; window.__KAGUYA_TEMP_DIR__ = \"{EscapeJsxLiteral(tempDirectory)}\"; window.__KAGUYA_MAIN_DIR__ = \"{EscapeJsxLiteral(mainDataDirectory)}\"; window.__KAGUYA_DEFAULT_MANUAL_DOWNLOAD_DIR__ = \"{EscapeJsxLiteral(GetDesktopDirectory())}\"; window.__KAGUYA_DEFAULT_AUTO_DOWNLOAD_DIR__ = \"{EscapeJsxLiteral(GetDefaultAutoDownloadDirectory())}\";"
            );

            webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            webView.CoreWebView2.Settings.IsWebMessageEnabled = true;
            webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
            webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                AppHostName,
                Path.GetFullPath(appFolder),
                CoreWebView2HostResourceAccessKind.Allow);
            webView.CoreWebView2.AddWebResourceRequestedFilter(
                "http://localhost/local-file/*",
                Microsoft.Web.WebView2.Core.CoreWebView2WebResourceContext.All);
            webView.CoreWebView2.WebResourceRequested += HandleWebResourceRequested;
            webView.CoreWebView2.NavigationStarting += (_, _) => localAgentJobs.CancelAll();
            webView.CoreWebView2.WebMessageReceived += HandleWebMessageReceived;
            webView.CoreWebView2.PermissionRequested += (_, args) =>
            {
                // 自动授权文件系统访问权限，抑制 "http://localhost 将能够编辑 .kagyv" 提示
                args.State = CoreWebView2PermissionState.Allow;
            };
            webView.CoreWebView2.NavigationCompleted += async (_, nav) => await OnDesktopLoaded(nav.IsSuccess);
            webView.CoreWebView2.DownloadStarting += (sender, args) =>
            {
                args.Handled = true;
                string downloadsPath = DownloadsDirectory();
                try
                {
                    Directory.CreateDirectory(downloadsPath);
                }
                catch
                {
                    downloadsPath = Path.GetTempPath();
                }
                string safeName = Path.GetFileName(args.ResultFilePath);
                args.ResultFilePath = Path.Combine(downloadsPath, safeName);
            };
            StartSingleInstancePipeListener();
            webView.CoreWebView2.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                try
                {
                    Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
                }
                catch
                {
                    // Ignore external navigation failures.
                }
            };

            if (DesktopLaunch.Enabled) webView.Enabled = false;
            webView.Source = new Uri($"{virtualHostRoot}index.html");
        }
        catch (Exception ex)
        {
            if (DesktopLaunch.AwaitingStartup) { closeConfirmed = true; Close(); return; }
            MessageBox.Show(
                (ex is IOException or UnauthorizedAccessException
                    ? "画布无法读写启动文件，请检查本地存储空间和目录权限。\n\n"
                    : "画布窗口启动失败，请检查 WebView2 运行环境。\n\n") + ex.Message,
                "Kaguya.Canvas",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            closeConfirmed = true;
            Close();
        }
    }

    private string DetermineUserDataFolder()
    {
        string primaryUdf = Path.Combine(mainDataDirectory, "WebView2Data");
        // 保留其他版本与并行实例的目录，不按 WebView2 名称猜测归属。

        Directory.CreateDirectory(primaryUdf);
        string lockPath = Path.Combine(primaryUdf, ".kaguya_process_lock");

        try
        {
            _instanceLockStream = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 4096, FileOptions.DeleteOnClose);
            return primaryUdf;
        }
        catch
        {
            // 主数据目录正被另一个版本或实例占用，自动使用该实例专属隔离目录，确保多版本同时并发打开无阻碍、无报错弹窗
            // 备用资料库不能提供主窗口的画布引用，两个窗口都暂停清理共享缓存。
            _secondaryProfile = new System.Threading.Mutex(false, SecondaryProfileName);
            string fallbackUdf = Path.Combine(mainDataDirectory, "WebView2Data_" + Environment.ProcessId);
            try
            {
                Directory.CreateDirectory(fallbackUdf);
                return fallbackUdf;
            }
            catch
            {
                string tempFallback = Path.Combine(tempDirectory, "WebView2Instance_" + Environment.ProcessId);
                Directory.CreateDirectory(tempFallback);
                return tempFallback;
            }
        }
    }

    private System.Threading.Mutex? _secondaryProfile;
    private bool _imageCleanupPending;
    private string SecondaryProfileName => @"Local\KaguyaCanvasSecondary_" + Convert.ToHexString(
        SHA256.HashData(Encoding.UTF8.GetBytes(Path.TrimEndingDirectorySeparator(Path.GetFullPath(mainDataDirectory)).ToUpperInvariant())));

    private bool HasExclusiveProfile()
    {
        if (_instanceLockStream?.CanRead != true) return false;
        if (!System.Threading.Mutex.TryOpenExisting(SecondaryProfileName, out var other)) return true;
        other.Dispose();
        return false;
    }

    private void RegisterDesktopEntry()
    {
        RegisterKagyvFileAssociation();
    }

    private void RegisterKagyvFileAssociation()
    {
        try
        {
            string exePath = Application.ExecutablePath;
            string iconPath = Path.Combine(appFilesDirectory, "assets", "icon_kagyv.ico");
            using (var owner = Registry.CurrentUser.OpenSubKey(@"Software\Classes\.kagyv"))
            using (var current = Registry.CurrentUser.OpenSubKey(@"Software\Classes\KaguyaCanvas.kagyv\shell\open\command"))
            {
                string association = Convert.ToString(owner?.GetValue("")) ?? "";
                string command = Convert.ToString(current?.GetValue("")) ?? "";
                if (association != "" && association != "KaguyaCanvas.kagyv") return;
                if (command != "" && command != "\"" + exePath + "\" \"%1\"") return;
            }
            using RegistryKey extKey = Registry.CurrentUser.CreateSubKey(@"Software\Classes\.kagyv");
            extKey.SetValue("", "KaguyaCanvas.kagyv");
            extKey.SetValue("Content Type", "application/octet-stream");

            using RegistryKey appKey = Registry.CurrentUser.CreateSubKey(@"Software\Classes\KaguyaCanvas.kagyv");
            appKey.SetValue("", "Kagyv Canvas File");
            using RegistryKey iconKey = appKey.CreateSubKey("DefaultIcon");
            if (File.Exists(iconPath))
            {
                iconKey.SetValue("", "\"" + iconPath + "\"");
            }
            else
            {
                iconKey.SetValue("", "\"" + exePath + "\",0");
            }
            using RegistryKey commandKey = appKey.CreateSubKey(@"shell\open\command");
            commandKey.SetValue("", "\"" + exePath + "\" \"%1\"");
        }
        catch
        {
            // File association is best-effort and should not block app startup.
        }
    }

    private void LoadInitialCanvasFile()
    {
        if (initialCanvasLoaded || webView.CoreWebView2 == null) return;
        initialCanvasLoaded = true;
        if (!string.IsNullOrWhiteSpace(initialCanvasPath))
        {
            PostWorkspaceFileMessage(initialCanvasPath, "startupWorkspaceFile", showErrorDialog: true);
        }
        PostStartupImageFilesMessage();
    }

    private WorkspaceFilePayload GetStartupWorkspaceFilePayload()
    {
        if (string.IsNullOrWhiteSpace(initialCanvasPath) || !File.Exists(initialCanvasPath))
        {
            return new WorkspaceFilePayload();
        }
        return CreateWorkspaceFilePayload(initialCanvasPath);
    }

    private static WorkspaceFilePayload CreateWorkspaceFilePayload(string normalizedPath)
    {
        FileInfo info = new(normalizedPath);
        return new WorkspaceFilePayload
        {
            path = normalizedPath,
            name = Path.GetFileName(normalizedPath),
            size = info.Exists ? info.Length : 0L
        };
    }

    private static ImageFilePayload CreateImageFilePayload(string normalizedPath)
    {
        FileInfo info = new(normalizedPath);
        return new ImageFilePayload
        {
            path = normalizedPath,
            name = Path.GetFileName(normalizedPath),
            size = info.Exists ? info.Length : 0L
        };
    }

    private List<string> ConsumeInitialImagePaths()
    {
        lock (initialImagePathsLock)
        {
            if (initialImagePaths.Count == 0) return new List<string>();
            List<string> snapshot = initialImagePaths
                .Select(NormalizeImageFilePath)
                .Where(p => !string.IsNullOrWhiteSpace(p))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            initialImagePaths.Clear();
            return snapshot;
        }
    }

    private void PostStartupImageFilesMessage()
    {
        List<string> snapshot = ConsumeInitialImagePaths();
        if (snapshot.Count == 0) return;
        PostImageFilesMessage(snapshot, "startupImageFiles");
    }

    private void PostImageFilesMessage(IEnumerable<string> paths, string type)
    {
        if (webView.CoreWebView2 == null) return;
        ImageFilePayload[] files = (paths ?? Array.Empty<string>())
            .Select(NormalizeImageFilePath)
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(CreateImageFilePayload)
            .ToArray();
        if (files.Length == 0) return;
        try
        {
            string json = JsonSerializer.Serialize(new { type, files });
            webView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch
        {
            // Image push failures should not interrupt the app.
        }
    }

    private void StartSingleInstancePipeListener()
    {
        if (string.IsNullOrWhiteSpace(singleInstancePipeName) || pipeListenerCancellation != null) return;
        pipeListenerCancellation = new CancellationTokenSource();
        _ = Task.Run(() => ListenForForwardedCanvasFilesLoopAsync(pipeListenerCancellation.Token));
    }

    private async Task ListenForForwardedCanvasFilesLoopAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                NamedPipeServerStream server = new(
                    singleInstancePipeName,
                    PipeDirection.In,
                    NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(cancellationToken);

                _ = Task.Run(() => HandlePipeClientConnectionAsync(server, cancellationToken), cancellationToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(300, cancellationToken).ContinueWith(_ => { });
            }
        }
    }

    private async Task HandlePipeClientConnectionAsync(NamedPipeServerStream server, CancellationToken cancellationToken)
    {
        using (server)
        {
            try
            {
                using StreamReader reader = new(server, Encoding.UTF8);
                string? line = await reader.ReadLineAsync(cancellationToken);
                if (string.IsNullOrWhiteSpace(line)) return;

                string canvasPath = string.Empty;
                List<string> imagePaths = new();
                bool parsedAsJson = false;
                string trimmed = line.TrimStart();
                if (trimmed.StartsWith("{"))
                {
                    try
                    {
                        using JsonDocument doc = JsonDocument.Parse(trimmed);
                        JsonElement root = doc.RootElement;
                        if (root.ValueKind == JsonValueKind.Object)
                        {
                            parsedAsJson = true;
                            if (root.TryGetProperty("kagyv", out JsonElement kagyvEl) && kagyvEl.ValueKind == JsonValueKind.String)
                            {
                                canvasPath = NormalizeInitialCanvasPath(kagyvEl.GetString());
                            }
                            if (root.TryGetProperty("images", out JsonElement imagesEl) && imagesEl.ValueKind == JsonValueKind.Array)
                            {
                                foreach (JsonElement item in imagesEl.EnumerateArray())
                                {
                                    if (item.ValueKind != JsonValueKind.String) continue;
                                    string normalized = NormalizeImageFilePath(item.GetString());
                                    if (!string.IsNullOrWhiteSpace(normalized))
                                    {
                                        imagePaths.Add(normalized);
                                    }
                                }
                            }
                        }
                    }
                    catch (JsonException)
                    {
                        parsedAsJson = false;
                    }
                }
                if (!parsedAsJson)
                {
                    canvasPath = NormalizeInitialCanvasPath(line);
                }

                List<string> dedupedImages = imagePaths
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();

                BeginInvoke(new Action(async () =>
                {
                    if (!string.IsNullOrWhiteSpace(canvasPath))
                    {
                        LoadForwardedCanvasFile(canvasPath);
                    }
                    else
                    {
                        RestoreAppWindowFromNotification();
                    }
                    if (dedupedImages.Count > 0)
                    {
                        PostImageFilesMessage(dedupedImages, "externalImageFiles");
                    }
                }));
            }
            catch
            {
                // Ignore client errors
            }
        }
    }

    private void LoadForwardedCanvasFile(string path)
    {
        RestoreAppWindowFromNotification();
        PostWorkspaceFileMessage(path, "externalWorkspaceFile", showErrorDialog: true);
    }

    private void PostWorkspaceFileMessage(string path, string type, bool showErrorDialog)
    {
        if (webView.CoreWebView2 == null) return;
        string normalizedPath = NormalizeInitialCanvasPath(path);
        if (string.IsNullOrWhiteSpace(normalizedPath)) return;
        try
        {
            WorkspaceFilePayload payload = CreateWorkspaceFilePayload(normalizedPath);
            string json = JsonSerializer.Serialize(new
            {
                type,
                payload.path,
                payload.name,
                payload.size
            });
            webView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch (Exception ex)
        {
            if (showErrorDialog)
            {
                MessageBox.Show(this, "Failed to open .kagyv file.\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    private async void HandleFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (confirmingStartup && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; return; }
        if (closeConfirmed || webView.CoreWebView2 == null || IsDisposed || Disposing ||
            (DesktopLaunch.Enabled && !webView.Enabled)) return;
        e.Cancel = true;
        if (closeAttempt != "") return;
        if (nativeDialogOpen) { CancelDesktopClose(); return; }
        bool update = switchRequested && desktopUpdates?.Ready == true && e.CloseReason == CloseReason.UserClosing;
        if (update && !CanSwitchVersion())
        {
            desktopUpdates?.Defer();
            CancelDesktopClose();
            return;
        }
        updateClose = update;
        string attempt = closeAttempt = Guid.NewGuid().ToString("N");
        try
        {
            string script = $"Boolean(window.beginNativeCloseConfirm?.('{attempt}', {(update ? "true" : "false")}))";
            string started = await webView.CoreWebView2.ExecuteScriptAsync(script).WaitAsync(TimeSpan.FromSeconds(10));
            if (started == "true") return;
        }
        catch { /* A failed close check cannot approve discarding work. */ }
        // WebView2 may finish closing before the script invocation returns.
        if (!closeConfirmed && closeAttempt == attempt) CancelDesktopClose();
    }

    private void CancelDesktopClose()
    {
        closeAttempt = "";
        switchRequested = updateClose = false;
    }

    private void HandleNativeCloseConfirmResult(string action, string attempt)
    {
        if (closeConfirmed || closeAttempt == "" || attempt != closeAttempt || IsDisposed || Disposing) return;
        if (action is not ("save" or "discard")) { CancelDesktopClose(); return; }
        if (updateClose && !CanSwitchVersion())
        {
            desktopUpdates?.Defer();
            CancelDesktopClose();
            return;
        }
        closeConfirmed = true;
        BeginInvoke(new Action(Close));
    }

    private async void HandleWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        string requestId = string.Empty;
        try
        {
            if (!IsTrustedAppSource(args.Source))
            {
                return;
            }

            string rawMessageJson = args.WebMessageAsJson;
            // Fast-path large httpRequest messages onto a ThreadPool worker BEFORE JsonDocument.Parse
            // so huge Base64 JSON payloads never block the WinForms UI thread or freeze WebView2 animations.
            if (rawMessageJson.Length > 4096 &&
                rawMessageJson.AsSpan(0, Math.Min(192, rawMessageJson.Length)).IndexOf("\"type\":\"httpRequest\"", StringComparison.Ordinal) >= 0)
            {
                _ = Task.Run(async () =>
                {
                    string bgRequestId = string.Empty;
                    try
                    {
                        using JsonDocument bgMessage = JsonDocument.Parse(rawMessageJson);
                        JsonElement bgRoot = bgMessage.RootElement;
                        bgRequestId = ReadJsonString(bgRoot, "requestId");
                        await SendHttpRequestAsync(bgRequestId, bgRoot).ConfigureAwait(false);
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(bgRequestId, ex.Message);
                    }
                });
                return;
            }

            if (rawMessageJson.AsSpan(0, Math.Min(192, rawMessageJson.Length)).IndexOf("\"type\":\"comfyRelayJobUpdate\"", StringComparison.Ordinal) >= 0)
            {
                _ = Task.Run(async () =>
                {
                    string bgRequestId = string.Empty;
                    try
                    {
                        using JsonDocument bgMessage = JsonDocument.Parse(rawMessageJson);
                        JsonElement bgRoot = bgMessage.RootElement;
                        bgRequestId = ReadJsonString(bgRoot, "requestId");
                        object result = await HandleComfyRelayJobUpdateAsync(bgRoot).ConfigureAwait(false);
                        SendNativeSuccess(bgRequestId, result);
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(bgRequestId, ex.Message);
                    }
                });
                return;
            }

            using JsonDocument message = JsonDocument.Parse(rawMessageJson);
            JsonElement root = message.RootElement;
            requestId = ReadJsonString(root, "requestId");
            string type = ReadJsonString(root, "type");

            if (type == "localAgent")
            {
                await RunLocalAgentAsync(requestId, root);
                return;
            }

            if (type == "requestCanvasClose")
            {
                if (closeAttempt == "" && !closeConfirmed) BeginInvoke(new Action(Close));
                return;
            }

            if (type == "nativeCloseConfirmResult")
            {
                HandleNativeCloseConfirmResult(ReadJsonString(root, "action"), ReadJsonString(root, "attempt"));
                return;
            }

            if (type == "cleanProgramCache")
            {
                await CleanProgramCacheAsync(requestId);
                return;
            }

            if (type == "desktopUpdate")
            {
                HandleDesktopUpdate(requestId, ReadJsonString(root, "action"), root);
                return;
            }

            if (type == "chooseFolder")
            {
                string currentPath = ReadJsonString(root, "currentPath");
                DispatchNativeDialog(requestId, () => ChooseFolder(requestId, currentPath));
                return;
            }

            if (type == "chooseFontFile")
            {
                string currentPath = ReadJsonString(root, "currentPath");
                DispatchNativeDialog(requestId, () => ChooseFontFile(requestId, currentPath));
                return;
            }

            if (type == "chooseSavePath")
            {
                string filename = ReadJsonString(root, "filename");
                string currentPath = ReadJsonString(root, "currentPath");
                string title = ReadJsonString(root, "title");
                DispatchNativeDialogAsync(requestId, () => ChooseSavePathAsync(requestId, filename, currentPath, title));
                return;
            }

            if (type == "readLocalFont")
            {
                ReadLocalFont(requestId, root);
                return;
            }

            if (type == "getSystemFonts")
            {
                GetSystemFonts(requestId);
                return;
            }

            if (type == "getAppDirectories")
            {
                SendNativeSuccess(requestId, await Task.Run(() => GetAppDirectoriesPayload(root)));
                return;
            }

            if (type is "setMainDataDirectory" or "setTempDirectory")
                throw new InvalidOperationException("请在存储设置中确认更换目录。");

            if (type == "migrateAppDirectory")
            {
                MigrateAppDirectory(requestId, root);
                return;
            }

            if (type == "getFolderInfo")
            {
                SendNativeSuccess(requestId, CreateDirectoryInfoPayload(ReadJsonString(root, "path"), ReadJsonString(root, "kind"), false));
                return;
            }

            if (type == "resetLocalData")
            {
                await ResetLocalDataAsync(requestId, root);
                return;
            }

            if (type == "cleanManagedImageCache")
            {
                await CleanManagedImageCache(requestId, root);
                return;
            }

            if (type == "openFolder")
            {
                OpenFolder(requestId, root);
                return;
            }

            if (type == "openWorkspaceFile")
            {
                DispatchNativeDialog(requestId, () => OpenWorkspaceFile(requestId));
                return;
            }

            if (type == "getStartupWorkspaceFile")
            {
                SendNativeSuccess(requestId, GetStartupWorkspaceFilePayload());
                return;
            }

            if (type == "getStartupImageFiles")
            {
                List<string> snapshot = ConsumeInitialImagePaths();
                SendNativeSuccess(requestId, new
                {
                    files = snapshot.Select(CreateImageFilePayload).ToArray()
                });
                return;
            }

            if (type == "readWorkspaceFile")
            {
                ReadWorkspaceFile(requestId, root);
                return;
            }

            if (type == "readWorkspaceArchiveIndex")
            {
                await ReadWorkspaceArchiveIndexAsync(requestId, root);
                return;
            }

            if (type == "readWorkspaceFileSlice")
            {
                ReadWorkspaceFileSlice(requestId, root);
                return;
            }

            if (type == "exportConfigBackup")
            {
                string json = ReadJsonString(root, "configJson");
                DispatchNativeDialog(requestId, () => ExportConfigBackupDialog(requestId, json));
                return;
            }

            if (type == "savePresetPackage")
            {
                string content = ReadJsonString(root, "content");
                string filename = ReadJsonString(root, "filename");
                DispatchNativeDialog(requestId, () => SavePresetPackage(requestId, content, filename));
                return;
            }

            if (type == "openPresetPackage")
            {
                DispatchNativeDialog(requestId, () => OpenPresetPackage(requestId));
                return;
            }

            if (type == "saveFile")
            {
                SaveFile(requestId, root);
                return;
            }

            if (type == "compressPng")
            {
                await CompressPngAsync(requestId, root);
                return;
            }

            if (type == "beginBinaryFileWrite")
            {
                BeginBinaryFileWrite(requestId, root);
                return;
            }

            if (type == "beginWorkspaceFileWrite")
            {
                JsonElement rootClone = root.Clone();
                DispatchNativeDialog(requestId, () => BeginWorkspaceFileWrite(requestId, rootClone));
                return;
            }

            if (type == "appendBinaryFileChunk")
            {
                AppendBinaryFileChunk(requestId, root);
                return;
            }

            if (type == "endBinaryFileWrite")
            {
                EndBinaryFileWrite(requestId, root);
                return;
            }

            if (type == "abortBinaryFileWrite")
            {
                AbortBinaryFileWrite(requestId, root);
                return;
            }

            if (type == "createPhotoshopImportDirectory")
            {
                CreatePhotoshopImportDirectoryRequest(requestId, root);
                return;
            }

            if (type == "stageLocalImageFile")
            {
                StageLocalImageFile(requestId, root);
                return;
            }

            if (type == "copyLocalFile")
            {
                CopyLocalFile(requestId, root);
                return;
            }

            if (type == "batchCopyLocalFiles")
            {
                BatchCopyLocalFiles(requestId, root);
                return;
            }

            if (type == "copyFilesToClipboard")
            {
                CopyFilesToClipboard(requestId, root);
                return;
            }

            if (type == "getClipboardImageFiles")
            {
                await GetClipboardImageFilesAsync(requestId);
                return;
            }

            if (type == "saveWorkspaceNative")
            {
                string requestedPath = ReadJsonString(root, "path").Trim();
                if (string.IsNullOrWhiteSpace(requestedPath))
                {
                    JsonElement rootClone = root.Clone();
                    DispatchNativeDialogAsync(requestId, () => SaveWorkspaceNativeAsync(requestId, rootClone));
                }
                else
                {
                    await SaveWorkspaceNativeAsync(requestId, root);
                }
                return;
            }

            if (type == "saveWorkspaceFile")
            {
                JsonElement rootClone = root.Clone();
                DispatchNativeDialog(requestId, () => SaveWorkspaceFile(requestId, rootClone));
                return;
            }

            if (type == "checkFilesExist")
            {
                CheckFilesExist(requestId, root);
                return;
            }

            if (type == "listFolderImages")
            {
                ListFolderImages(requestId, root);
                return;
            }

            if (type == "readFolderImage")
            {
                ReadFolderImage(requestId, root);
                return;
            }

            if (type == "importToPhotoshop" || type == "importToPhotoshopDocument")
            {
                QueuePhotoshopImport(requestId, root, type == "importToPhotoshopDocument");
                return;
            }

            if (type == "cancelPhotoshopImport")
            {
                CancelPhotoshopImport(requestId, root);
                return;
            }

            if (type == "httpRequest")
            {
                JsonElement rootClone = root.Clone();
                _ = Task.Run(async () =>
                {
                    try
                    {
                        await SendHttpRequestAsync(requestId, rootClone).ConfigureAwait(false);
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(requestId, ex.Message);
                    }
                });
                return;
            }

            if (type == "googleDriveStatus")
            {
                if (ReadJsonBool(root, "resolveAccount", false)) await ResolveGoogleBackupAccountAsync();
                SendNativeSuccess(requestId, GetGoogleDriveStatusPayload());
                return;
            }

            if (type == "googleDriveLogin")
            {
                SendNativeSuccess(requestId, await StartGoogleDriveLoginAsync());
                return;
            }

            if (type == "googleDriveLogout")
            {
                SendNativeSuccess(requestId, await LogoutGoogleDriveAsync());
                return;
            }

            if (type == "googleDriveUploadConfig")
            {
                SendNativeSuccess(requestId, await RunGoogleBackupAsync(ReadJsonString(root, "configJson")));
                return;
            }

            if (type == "googleDriveDownloadConfig")
            {
                SendNativeSuccess(requestId, await DownloadGoogleConfigAsync());
                return;
            }

            if (type == "googleDriveListFiles")
            {
                SendNativeSuccess(requestId, await ListGoogleDriveFilesAsync());
                return;
            }

            if (type == "googleDriveDeleteFile")
            {
                SendNativeSuccess(requestId, await DeleteGoogleDriveFileAsync(ReadJsonString(root, "fileId")));
                return;
            }

            if (type == "googleDriveDownloadFileById")
            {
                SendNativeSuccess(requestId, await DownloadGoogleConfigByIdAsync(ReadJsonString(root, "fileId")));
                return;
            }

            if (type == "googleDriveAutoBackup")
            {
                string json = ReadJsonString(root, "configJson");
                string dateStr = ReadJsonString(root, "dateStr");
                int maxDays = ReadJsonInt(root, "maxDays", 15);
                string account = ReadJsonString(root, "autoBackupAccount");
                SendNativeSuccess(requestId, await RunGoogleBackupAsync(json, dateStr, maxDays, account));
                return;
            }

            if (type == "googleOAuth")
            {
                await StartGoogleOAuthAsync(requestId, root);
                return;
            }

            if (type == "showNotification")
            {
                ShowSystemNotification(requestId, ReadJsonString(root, "title"), ReadJsonString(root, "body"));
                return;
            }

            if (type == "stopFlash")
            {
                StopTrayAndTaskbarFlashing();
                SendNativeSuccess(requestId, new { ok = true });
                return;
            }

            if (type == "getPerformanceStats")
            {
                SendNativeSuccess(requestId, GetNativePerformanceStats());
                return;
            }

            if (type == "mcpConfigure")
            {
                bool enabled = ReadJsonBool(root, "enabled", false);
                int port = ReadJsonInt(root, "port", 38439);
                string authToken = ReadJsonString(root, "authToken").Trim();
                SendNativeSuccess(requestId, ConfigureMcpServer(enabled, port, authToken));
                return;
            }

            if (type == "mcpGetStatus")
            {
                SendNativeSuccess(requestId, GetMcpStatusPayload());
                return;
            }

            if (type == "mcpBridgeResult")
            {
                string callId = ReadJsonString(root, "callId");
                string resultJson = ReadJsonString(root, "resultJson");
                if (!string.IsNullOrEmpty(callId) && _pendingMcpRequests.TryRemove(callId, out var tcs))
                {
                    tcs.TrySetResult(string.IsNullOrEmpty(resultJson) ? "{}" : resultJson);
                }
                return;
            }

            if (type == "comfyRelaySync")
            {
                SendNativeSuccess(requestId, SyncComfyRelayServers(root));
                return;
            }

            if (type == "comfyRelayGetStatus")
            {
                SendNativeSuccess(requestId, GetComfyRelayStatusPayload());
                return;
            }

            if (type == "comfyRelayJobUpdate")
            {
                JsonElement rootClone = root.Clone();
                _ = Task.Run(async () =>
                {
                    try
                    {
                        SendNativeSuccess(requestId, await HandleComfyRelayJobUpdateAsync(rootClone).ConfigureAwait(false));
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(requestId, FormatExceptionDetails(ex));
                    }
                });
                return;
            }

            SendNativeError(requestId, "Unknown native message type.");
        }
        catch (Exception ex)
        {
            SendNativeError(requestId, FormatExceptionDetails(ex));
        }
    }

    private static string FormatExceptionDetails(Exception ex)
    {
        string details = ex.ToString();
        if (string.IsNullOrWhiteSpace(details))
        {
            details = ex.Message;
        }
        const int maxLength = 4000;
        return details.Length > maxLength
            ? details[..maxLength] + "... [native error truncated]"
            : details;
    }

    private bool IsTrustedAppSource(string source)
    {
        return !string.IsNullOrWhiteSpace(appRootUriPrefix)
            && source.StartsWith(appRootUriPrefix, StringComparison.OrdinalIgnoreCase);
    }

    private void ShowSystemNotification(string requestId, string title, string body)
    {
        string safeTitle = string.IsNullOrWhiteSpace(title) ? Text : title;
        string safeBody = string.IsNullOrWhiteSpace(body) ? "Task finished." : body;
        notifyIcon.BalloonTipTitle = safeTitle;
        notifyIcon.BalloonTipText = safeBody;
        notifyIcon.BalloonTipIcon = safeTitle.Contains("\u5931\u8D25", StringComparison.OrdinalIgnoreCase)
            ? ToolTipIcon.Error
            : ToolTipIcon.Info;
        notifyIcon.ShowBalloonTip(5000);
        StartTrayAndTaskbarFlashing();
        SendNativeSuccess(requestId, new { ok = true });
    }

    private static Icon? CreateEmptyIcon(int width, int height)
    {
        try
        {
            int w = width > 0 ? width : 32;
            int h = height > 0 ? height : 32;
            using Bitmap bmp = new(w, h, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.Transparent);
            }
            IntPtr hIcon = bmp.GetHicon();
            Icon icon = (Icon)Icon.FromHandle(hIcon).Clone();
            DestroyIcon(hIcon);
            return icon;
        }
        catch
        {
            return null;
        }
    }

    private bool IsActiveWindow()
    {
        try
        {
            if (IsDisposed || Disposing || !IsHandleCreated) return false;
            return Form.ActiveForm == this && GetForegroundWindow() == Handle && WindowState != FormWindowState.Minimized;
        }
        catch
        {
            return false;
        }
    }

    private void StartTrayAndTaskbarFlashing()
    {
        if (IsDisposed || Disposing) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(StartTrayAndTaskbarFlashing); } catch { }
            return;
        }

        if (IsActiveWindow()) return;

        try
        {
            if (IsHandleCreated && !IsDisposed && !Disposing)
            {
                FLASHWINFO fi = new()
                {
                    cbSize = (uint)Marshal.SizeOf<FLASHWINFO>(),
                    hwnd = Handle,
                    dwFlags = FLASHW_ALL | FLASHW_TIMERNOFG,
                    uCount = uint.MaxValue,
                    dwTimeout = 0
                };
                FlashWindowEx(ref fi);
            }
        }
        catch { }

        try
        {
            trayFlashState = false;
            trayFlashTimer.Start();
        }
        catch { }
    }

    private void StopTrayAndTaskbarFlashing()
    {
        if (IsDisposed || Disposing) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(StopTrayAndTaskbarFlashing); } catch { }
            return;
        }

        try
        {
            if (trayFlashTimer.Enabled)
            {
                trayFlashTimer.Stop();
            }
        }
        catch { }

        try
        {
            if (!IsDisposed && !Disposing && notifyIcon != null && Icon != null)
            {
                notifyIcon.Icon = Icon;
            }
        }
        catch { }

        try
        {
            if (IsHandleCreated && !IsDisposed && !Disposing)
            {
                FLASHWINFO fi = new()
                {
                    cbSize = (uint)Marshal.SizeOf<FLASHWINFO>(),
                    hwnd = Handle,
                    dwFlags = FLASHW_STOP,
                    uCount = 0,
                    dwTimeout = 0
                };
                FlashWindowEx(ref fi);
            }
        }
        catch { }
    }

    private object GetNativePerformanceStats()
    {
        using Process current = Process.GetCurrentProcess();
        current.Refresh();

        DateTime now = DateTime.UtcNow;
        TimeSpan cpuTime = current.TotalProcessorTime;
        double elapsedMs = lastPerfSampleUtc == DateTime.MinValue ? 0 : Math.Max(1, (now - lastPerfSampleUtc).TotalMilliseconds);
        double cpuPercent = 0;
        if (elapsedMs > 0)
        {
            cpuPercent = Math.Max(0, (cpuTime - lastPerfCpuTime).TotalMilliseconds / elapsedMs / Math.Max(1, Environment.ProcessorCount) * 100);
        }

        ulong readBytes = 0;
        ulong writeBytes = 0;
        if (TryGetProcessIoBytes(current.Handle, out ulong currentReadBytes, out ulong currentWriteBytes))
        {
            readBytes = currentReadBytes;
            writeBytes = currentWriteBytes;
        }

        double diskReadBps = elapsedMs > 0 && readBytes >= lastPerfReadBytes
            ? (readBytes - lastPerfReadBytes) * 1000.0 / elapsedMs
            : 0;
        double diskWriteBps = elapsedMs > 0 && writeBytes >= lastPerfWriteBytes
            ? (writeBytes - lastPerfWriteBytes) * 1000.0 / elapsedMs
            : 0;

        lastPerfSampleUtc = now;
        lastPerfCpuTime = cpuTime;
        lastPerfReadBytes = readBytes;
        lastPerfWriteBytes = writeBytes;

        return new
        {
            workingSetBytes = current.WorkingSet64,
            privateBytes = current.PrivateMemorySize64,
            managedHeapBytes = GC.GetTotalMemory(false),
            cpuPercent,
            diskReadBps,
            diskWriteBps,
            threadCount = current.Threads.Count,
            handleCount = current.HandleCount,
            gpuStatus = "hardware-accelerated"
        };
    }

    private static bool TryGetProcessIoBytes(IntPtr processHandle, out ulong readBytes, out ulong writeBytes)
    {
        readBytes = 0;
        writeBytes = 0;
        try
        {
            if (!GetProcessIoCounters(processHandle, out IoCounters counters)) return false;
            readBytes = counters.ReadTransferCount;
            writeBytes = counters.WriteTransferCount;
            return true;
        }
        catch
        {
            return false;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetProcessIoCounters(IntPtr hProcess, out IoCounters ioCounters);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);

    [DllImport("ole32.dll", PreserveSig = false)]
    private static extern void CLSIDFromProgID([MarshalAs(UnmanagedType.LPWStr)] string progId, out Guid clsid);

    [DllImport("oleaut32.dll", PreserveSig = false)]
    private static extern void GetActiveObject(ref Guid rclsid, IntPtr pvReserved, [MarshalAs(UnmanagedType.IUnknown)] out object ppunk);

    [StructLayout(LayoutKind.Sequential)]
    private struct FLASHWINFO
    {
        public uint cbSize;
        public IntPtr hwnd;
        public uint dwFlags;
        public uint uCount;
        public uint dwTimeout;
    }

    private const uint FLASHW_STOP = 0;
    private const uint FLASHW_ALL = 3;
    private const uint FLASHW_TIMERNOFG = 12;

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool FlashWindowEx(ref FLASHWINFO pwfi);

    private void RestoreAppWindowFromNotification()
    {
        if (InvokeRequired)
        {
            BeginInvoke(RestoreAppWindowFromNotification);
            return;
        }

        StopTrayAndTaskbarFlashing();

        if (WindowState == FormWindowState.Minimized)
        {
            WindowState = lastNonMinimizedState;
        }
        HandleWindowStateChangedForPowerSaving();

        if (!Visible)
        {
            Show();
        }
        if (!ShowInTaskbar)
        {
            ShowInTaskbar = true;
        }
        Activate();
        BringToFront();
        TopMost = true;
        TopMost = false;
        Focus();
        try
        {
            webView.Focus();
            _ = webView.CoreWebView2?.ExecuteScriptAsync("try { if (window.focus) window.focus(); } catch (e) {}");
        }
        catch { }
    }

    private void RestoreWebViewFocusAfterDialog()
    {
        if (IsDisposed || Disposing) return;
        BeginInvoke(new Action(() =>
        {
            if (IsDisposed || Disposing || nativeDialogOpen) return;
            try
            {
                if (webView?.CoreWebView2 != null)
                {
                    webView.CoreWebView2.Resume();
                    SetWebView2ControllerVisibility(true);
                }
                webView?.Focus();
                _ = webView?.CoreWebView2?.ExecuteScriptAsync("try { if (window.focus) window.focus(); } catch (e) {}");
            }
            catch { }
        }));
    }

    private void DispatchNativeDialog(string requestId, Action dialogAction)
    {
        if (IsDisposed || Disposing)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }
        BeginInvoke(new Action(() =>
        {
            if (IsDisposed || Disposing)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            if (nativeDialogOpen)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            nativeDialogOpen = true;
            try
            {
                dialogAction();
            }
            catch (Exception ex)
            {
                SendNativeError(requestId, FormatExceptionDetails(ex));
            }
            finally
            {
                nativeDialogOpen = false;
                RestoreWebViewFocusAfterDialog();
            }
        }));
    }

    private void DispatchNativeDialogAsync(string requestId, Func<Task> dialogActionAsync)
    {
        if (IsDisposed || Disposing)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }
        BeginInvoke(new Action(async () =>
        {
            if (IsDisposed || Disposing)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            if (nativeDialogOpen)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            nativeDialogOpen = true;
            try
            {
                await dialogActionAsync();
            }
            catch (Exception ex)
            {
                SendNativeError(requestId, FormatExceptionDetails(ex));
            }
            finally
            {
                nativeDialogOpen = false;
                RestoreWebViewFocusAfterDialog();
            }
        }));
    }

    private static string ResolveExistingInitialDirectory(string currentPath)
    {
        try
        {
            string candidate = string.IsNullOrWhiteSpace(currentPath) ? "" : Environment.ExpandEnvironmentVariables(currentPath.Trim());
            while (!string.IsNullOrWhiteSpace(candidate))
            {
                if (Directory.Exists(candidate)) return candidate;
                string? parent = Path.GetDirectoryName(candidate);
                if (string.IsNullOrWhiteSpace(parent) || string.Equals(parent, candidate, StringComparison.OrdinalIgnoreCase)) break;
                candidate = parent;
            }
        }
        catch { }
        return Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
    }

    private void ChooseFolder(string requestId, string currentPath)
    {
        using FolderBrowserDialog dialog = new()
        {
            Description = "Choose a folder",
            UseDescriptionForTitle = true,
            InitialDirectory = ResolveExistingInitialDirectory(currentPath),
            ShowNewFolderButton = true
        };

        try
        {
            if (dialog.ShowDialog(this) == DialogResult.OK)
            {
                SendNativeSuccess(requestId, new { path = dialog.SelectedPath });
            }
            else
            {
                SendNativeError(requestId, "cancelled");
            }
        }
        catch (Exception ex)
        {
            SendNativeError(requestId, FormatExceptionDetails(ex));
        }
    }

    private void ChooseFontFile(string requestId, string currentPath)
    {
        using OpenFileDialog dialog = new()
        {
            Title = "Select Font File",
            Filter = "Font Files (*.ttf;*.otf;*.woff;*.woff2)|*.ttf;*.otf;*.woff;*.woff2|All Files (*.*)|*.*",
            CheckFileExists = true,
            Multiselect = false
        };

        try
        {
            string expandedPath = string.IsNullOrWhiteSpace(currentPath) ? "" : Environment.ExpandEnvironmentVariables(currentPath.Trim());
            if (!string.IsNullOrWhiteSpace(expandedPath) && File.Exists(expandedPath))
            {
                dialog.InitialDirectory = Path.GetDirectoryName(expandedPath);
            }
            else if (!string.IsNullOrWhiteSpace(expandedPath) && Directory.Exists(expandedPath))
            {
                dialog.InitialDirectory = expandedPath;
            }
            else
            {
                dialog.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            }
        }
        catch
        {
            dialog.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        }

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        SendNativeSuccess(requestId, new { path = dialog.FileName });
    }

    private async Task ChooseSavePathAsync(string requestId, string filename, string currentPath, string title = "")
    {
        filename = SanitizeFileName(Path.GetFileName(filename));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "KaguyaCanvas_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".kagyv";
        }
        if (!string.Equals(Path.GetExtension(filename), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            filename = Path.ChangeExtension(filename, ".kagyv");
        }

        string dialogTitle = string.IsNullOrWhiteSpace(title) ? "\u4fdd\u5b58\u753b\u5e03" : title.Trim();
        using SaveFileDialog dialog = new()
        {
            Title = dialogTitle,
            Filter = "Kagyv Canvas (*.kagyv;*.kagy)|*.kagyv;*.kagy|All Files (*.*)|*.*",
            FileName = filename,
            AddExtension = true,
            DefaultExt = "kagyv",
            OverwritePrompt = true
        };

        try
        {
            string expandedPath = string.IsNullOrWhiteSpace(currentPath) ? "" : Environment.ExpandEnvironmentVariables(currentPath.Trim());
            if (!string.IsNullOrWhiteSpace(expandedPath))
            {
                if (Directory.Exists(expandedPath))
                {
                    dialog.InitialDirectory = expandedPath;
                }
                else
                {
                    string? parentDir = Path.GetDirectoryName(expandedPath);
                    if (!string.IsNullOrWhiteSpace(parentDir) && Directory.Exists(parentDir))
                    {
                        dialog.InitialDirectory = parentDir;
                    }
                }
            }
        }
        catch {}

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        string chosenPath = dialog.FileName;
        string fileVersion = await Task.Run(() => WorkspaceFileCommit.Version(chosenPath));
        SendNativeSuccess(requestId, new { path = chosenPath, fileVersion });
    }

    private void CheckFilesExist(string requestId, JsonElement root)
    {
        Dictionary<string, bool> exists = new(StringComparer.Ordinal);
        if (root.TryGetProperty("paths", out JsonElement pathsElement) && pathsElement.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement elem in pathsElement.EnumerateArray())
            {
                if (elem.ValueKind != JsonValueKind.String) continue;
                string key = (elem.GetString() ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(key) || exists.ContainsKey(key)) continue;
                bool found = false;
                try
                {
                    string expanded = Environment.ExpandEnvironmentVariables(key);
                    string norm = NormalizeFilePath(expanded);
                    found = !string.IsNullOrWhiteSpace(norm) && File.Exists(norm);
                }
                catch
                {
                    found = false;
                }
                exists[key] = found;
            }
        }
        SendNativeSuccess(requestId, new { exists });
    }

    private void ReadLocalFont(string requestId, JsonElement root)
    {
        string filePath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
        if (string.IsNullOrWhiteSpace(filePath) || !Path.IsPathFullyQualified(filePath))
        {
            throw new InvalidOperationException("Please enter a full font path.");
        }

        string fullPath = Path.GetFullPath(filePath);
        if (!File.Exists(fullPath))
        {
            throw new FileNotFoundException("Font file does not exist: " + fullPath);
        }

        string ext = Path.GetExtension(fullPath).ToLower();
        if (ext != ".ttf" && ext != ".otf" && ext != ".woff" && ext != ".woff2")
        {
            throw new InvalidOperationException("Unsupported font file type.");
        }

        byte[] bytes = File.ReadAllBytes(fullPath);
        string mimeType = "font/ttf";
        if (ext == ".otf") mimeType = "font/otf";
        else if (ext == ".woff") mimeType = "font/woff";
        else if (ext == ".woff2") mimeType = "font/woff2";

        SendNativeSuccess(requestId, new
        {
            name = Path.GetFileName(fullPath),
            path = fullPath,
            mimeType = mimeType,
            dataBase64 = Convert.ToBase64String(bytes)
        });
    }

    private void GetSystemFonts(string requestId)
    {
        var fonts = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        
        try
        {
            string fontsKeyPath = @"Software\Microsoft\Windows NT\CurrentVersion\Fonts";
            
            using (var hklmKey = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(fontsKeyPath))
            {
                if (hklmKey != null)
                {
                    foreach (var valueName in hklmKey.GetValueNames())
                    {
                        AddCleanFontFamily(valueName, fonts);
                    }
                }
            }
            
            using (var hkcuKey = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(fontsKeyPath))
            {
                if (hkcuKey != null)
                {
                    foreach (var valueName in hkcuKey.GetValueNames())
                    {
                        AddCleanFontFamily(valueName, fonts);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Debug.WriteLine("Error reading fonts from registry: " + ex.Message);
        }

        try
        {
            using (var installedFonts = new System.Drawing.Text.InstalledFontCollection())
            {
                foreach (var family in installedFonts.Families)
                {
                    if (!string.IsNullOrWhiteSpace(family.Name))
                    {
                        fonts.Add(family.Name.Trim());
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Debug.WriteLine("Error loading system fonts: " + ex.Message);
        }

        var fontList = new System.Collections.Generic.List<string>(fonts);
        fontList.Sort();
        SendNativeSuccess(requestId, new { fonts = fontList });
    }

    private void AddCleanFontFamily(string valueName, System.Collections.Generic.HashSet<string> fonts)
    {
        if (string.IsNullOrWhiteSpace(valueName)) return;

        string fontName = valueName;
        int index = fontName.IndexOf(" (");
        if (index > 0)
        {
            fontName = fontName.Substring(0, index);
        }

        string[] suffixes = new[] { " Bold Italic", " Bold", " Italic", " Regular", " Light", " Semibold", " Medium", " Black", " Thin" };
        foreach (var suffix in suffixes)
        {
            if (fontName.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
            {
                fontName = fontName.Substring(0, fontName.Length - suffix.Length);
            }
        }

        fontName = fontName.Trim();
        if (!string.IsNullOrEmpty(fontName))
        {
            fonts.Add(fontName);
        }
    }

    private static string GetHostSettingsFilePath()
    {
        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            BuildConfig.AppDataSubdirectoryName,
            "host-settings.json");
    }

    private static string GetTempHostSettingsFilePath()
    {
        return Path.Combine(
            Path.GetTempPath(),
            BuildConfig.AppDataSubdirectoryName,
            "temp-host-settings.json");
    }


    private static string GetDefaultMainDataDirectory()
    {
        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrWhiteSpace(appData))
        {
            appData = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        }
        if (string.IsNullOrWhiteSpace(appData))
        {
            appData = Path.GetTempPath();
        }
        return Path.Combine(appData, DefaultDataDirectoryName);
    }

    private static string GetDefaultTempDirectory()
    {
        return Path.Combine(Path.GetTempPath(), DefaultTempDirectoryName);
    }

    private static string ResolveAppDirectory(string configuredDirectory, string kind)
    {
        string directory = Environment.ExpandEnvironmentVariables((configuredDirectory ?? string.Empty).Trim());
        if (string.IsNullOrWhiteSpace(directory))
        {
            directory = string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase)
                ? GetDefaultMainDataDirectory()
                : GetDefaultTempDirectory();
        }
        if (!Path.IsPathFullyQualified(directory))
        {
            throw new InvalidOperationException("Please enter a full directory path.");
        }
        string fullPath = Path.GetFullPath(directory);
        if (fullPath.IndexOfAny(Path.GetInvalidPathChars()) >= 0)
        {
            throw new InvalidOperationException("Directory contains invalid path characters. Please choose a different directory in Settings.");
        }
        return fullPath;
    }

    private static bool IsSystemRuntimeCacheDirectory(string dirPath)
    {
        if (string.IsNullOrWhiteSpace(dirPath)) return false;
        string name = Path.GetFileName(dirPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
        return string.Equals(name, "WebView2Cache", StringComparison.OrdinalIgnoreCase)
            || name.StartsWith("WebView2Instance_", StringComparison.OrdinalIgnoreCase);
    }

    private static long CalculateDirectorySize(string directory)
    {
        if (!Directory.Exists(directory)) return 0;
        long total = 0;
        Stack<string> pending = new();
        pending.Push(directory);
        while (pending.Count > 0)
        {
            string current = pending.Pop();
            try
            {
                foreach (string file in Directory.EnumerateFiles(current))
                {
                    try { total += new FileInfo(file).Length; } catch { }
                }
                foreach (string child in Directory.EnumerateDirectories(current))
                {
                    if (IsSystemRuntimeCacheDirectory(child) || (File.GetAttributes(child) & FileAttributes.ReparsePoint) != 0) continue;
                    pending.Push(child);
                }
            }
            catch { }
        }
        return total;
    }

    private static object CreateDirectoryInfoPayload(string configuredDirectory, string kind, bool ensureExists, long? measured = null)
    {
        string directory = ResolveAppDirectory(configuredDirectory, kind);
        if (ensureExists) Directory.CreateDirectory(directory);
        return new
        {
            path = directory,
            exists = Directory.Exists(directory),
            sizeBytes = measured ?? CalculateDirectorySize(directory)
        };
    }

    private object GetAppDirectoriesPayload(JsonElement root)
    {
        string requestedMainDataDirectory = ReadJsonString(root, "mainDataDirectory");
        string requestedTempDirectory = ReadJsonString(root, "tempDirectory");
        string resolvedMain = ResolveAppDirectory(string.IsNullOrWhiteSpace(requestedMainDataDirectory) ? mainDataDirectory : requestedMainDataDirectory, "mainDataDirectory");
        string resolvedTemp = ResolveAppDirectory(string.IsNullOrWhiteSpace(requestedTempDirectory) ? tempDirectory : requestedTempDirectory, "tempDirectory");
        string stagingDir = Path.Combine(resolvedTemp, "staging");

        long stagingSize = Directory.Exists(stagingDir) ? CalculateDirectorySize(stagingDir) : 0;
        long totalTempSize = Directory.Exists(resolvedTemp) ? CalculateDirectorySize(resolvedTemp) : 0;
        string resources = Path.Combine(resolvedTemp, "AppFiles");
        long localAssets = Directory.Exists(resources) && (File.GetAttributes(resources) & FileAttributes.ReparsePoint) == 0
            ? CalculateDirectorySize(resources) : 0;
        string versionHistoryDir = Path.Combine(resolvedTemp, "VersionHistory");
        long versionHistorySize = Directory.Exists(versionHistoryDir) && (File.GetAttributes(versionHistoryDir) & FileAttributes.ReparsePoint) == 0
            ? CalculateDirectorySize(versionHistoryDir) : 0;
        var cache = ProgramCache.Sweep(resolvedTemp, false, protectedVersion: desktopUpdates?.ProtectedVersion ?? "");
        long historyImageSize = Math.Max(0, totalTempSize - stagingSize - localAssets - versionHistorySize);

        return new
        {
            mainDataDirectory = CreateDirectoryInfoPayload(resolvedMain, "mainDataDirectory", true),
            tempDirectory = CreateDirectoryInfoPayload(resolvedTemp, "tempDirectory", true, totalTempSize),
            breakdown = new
            {
                stagingSizeBytes = stagingSize,
                historySizeBytes = historyImageSize,
                programSizeBytes = localAssets + versionHistorySize + cache.Outside,
                programAvailableBytes = cache.Available,
                tempSizeBytes = totalTempSize
            }
        };
    }

    private void OpenFolder(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        string requestedPath = ReadJsonString(root, "path");
        string directory = ResolveAppDirectory(string.IsNullOrWhiteSpace(requestedPath) && string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase) ? mainDataDirectory : requestedPath, kind);
        Directory.CreateDirectory(directory);
        SafeOpenDirectoryOrUrl(directory);
        SendNativeSuccess(requestId, new { path = directory });
    }


    private async Task CleanManagedImageCache(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        string temp = GetConfiguredTempDirectory();
        string requested = ReadJsonString(root, "path");
        if (kind is not ("history" or "staging" or "all") || string.IsNullOrWhiteSpace(requested) ||
            !string.Equals(Path.TrimEndingDirectorySeparator(ResolveAppDirectory(requested, "tempDirectory")),
                Path.TrimEndingDirectorySeparator(temp), StringComparison.OrdinalIgnoreCase) ||
            !root.TryGetProperty("protectPaths", out JsonElement paths) || paths.ValueKind != JsonValueKind.Array ||
            !root.TryGetProperty("maxAgeDays", out JsonElement age) || !age.TryGetInt32(out int days) || days is not (0 or 1 or 7 or 30))
            throw new InvalidOperationException("Invalid image cache cleanup request.");

        HashSet<string> keep = new(StringComparer.OrdinalIgnoreCase);
        foreach (var item in paths.EnumerateArray())
        {
            string value = item.GetString() ?? "";
            if (!string.IsNullOrWhiteSpace(value)) keep.Add(Path.IsPathFullyQualified(value) ? Path.GetFullPath(value) : value);
        }
        // Leave recently staged images alone while their references are being bound.
        var cutoff = days == 0 ? DateTime.UtcNow.AddMinutes(-1) : DateTime.UtcNow.AddDays(-days);
        string data = mainDataDirectory;
        if (_imageCleanupPending || !HasExclusiveProfile())
            throw new IOException("正在清理或有其他画布实例使用该目录，已暂停清理。");
        _imageCleanupPending = true;
        try
        {
            var result = await Task.Run(() => ManagedImageCache.Clean(data, temp, kind, cutoff, keep, HasExclusiveProfile));
            SendNativeSuccess(requestId, new { ok = true, deletedCount = result.Deleted, freedBytes = result.Bytes, failedCount = result.Failed });
        }
        finally { _imageCleanupPending = false; }
    }

    private void OpenWorkspaceFile(string requestId)
    {
        using OpenFileDialog dialog = new()
        {
            Title = "\u5bfc\u5165\u753b\u5e03",
            Filter = "Kagyv Canvas (*.kagyv;*.kagy)|*.kagyv;*.kagy|All Files (*.*)|*.*",
            DefaultExt = "kagyv",
            CheckFileExists = true,
            Multiselect = false
        };

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        string path = NormalizeInitialCanvasPath(dialog.FileName);
        if (string.IsNullOrWhiteSpace(path))
        {
            throw new InvalidOperationException("Invalid canvas file path.");
        }
        SendNativeSuccess(requestId, CreateWorkspaceFilePayload(path));
    }

    private void ReadWorkspaceFile(string requestId, JsonElement root)
    {
        string path = NormalizeInitialCanvasPath(ReadJsonString(root, "path"));
        if (string.IsNullOrWhiteSpace(path))
        {
            throw new InvalidOperationException("Invalid canvas file path.");
        }

        FileInfo info = new(path);
        if (!info.Exists)
        {
            throw new FileNotFoundException("Canvas file does not exist.", path);
        }

        SendNativeSuccess(requestId, new
        {
            name = Path.GetFileName(path),
            path,
            totalLength = info.Length,
            size = info.Length
        });
    }

    private static void ReadExactBytes(Stream stream, byte[] buffer, int count)
    {
        int offset = 0;
        while (offset < count)
        {
            int read = stream.Read(buffer, offset, count - offset);
            if (read <= 0)
            {
                throw new InvalidDataException("Unexpected end of archive file.");
            }
            offset += read;
        }
    }

    private async Task ReadWorkspaceArchiveIndexAsync(string requestId, JsonElement root)
    {
        string path = NormalizeInitialCanvasPath(ReadJsonString(root, "path"));
        if (string.IsNullOrWhiteSpace(path))
        {
            throw new InvalidOperationException("Invalid canvas file path.");
        }

        var result = await Task.Run(() =>
        {
            FileInfo info = new(path);
            if (!info.Exists)
            {
                throw new FileNotFoundException("Canvas file does not exist.", path);
            }

            using FileStream fs = new(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            long fileLength = fs.Length;
            if (fileLength < 10)
            {
                throw new InvalidDataException("Invalid .kagyv file.");
            }

            byte[] header = new byte[10];
            ReadExactBytes(fs, header, 10);
            if (header[0] != (byte)'K' || header[1] != (byte)'G' || header[2] != (byte)'Y' || header[3] != (byte)'V')
            {
                throw new InvalidDataException("Invalid .kagyv file.");
            }

            ushort version = (ushort)(header[4] | (header[5] << 8));
            if (version != 1)
            {
                throw new InvalidDataException("Unsupported .kagyv version: " + version);
            }

            uint metaLength = (uint)(header[6] | (header[7] << 8) | (header[8] << 16) | (header[9] << 24));
            if (metaLength == 0 || metaLength > fileLength - 10)
            {
                throw new InvalidDataException("Invalid .kagyv metadata length.");
            }

            byte[] metaBytes = new byte[metaLength];
            ReadExactBytes(fs, metaBytes, (int)metaLength);
            string metaJson = Encoding.UTF8.GetString(metaBytes);

            byte[] countBuf = new byte[2];
            ReadExactBytes(fs, countBuf, 2);
            ushort imageCount = (ushort)(countBuf[0] | (countBuf[1] << 8));

            var images = new List<object>(imageCount);
            byte[] lenBuf = new byte[4];
            byte[] scratchBuf = new byte[256];

            for (int i = 0; i < imageCount; i++)
            {
                int idLenByte = fs.ReadByte();
                if (idLenByte < 0) throw new InvalidDataException("Corrupted .kagyv image index.");
                if (idLenByte > scratchBuf.Length) scratchBuf = new byte[idLenByte];
                ReadExactBytes(fs, scratchBuf, idLenByte);
                string id = Encoding.UTF8.GetString(scratchBuf, 0, idLenByte);

                int mimeLenByte = fs.ReadByte();
                if (mimeLenByte < 0) throw new InvalidDataException("Corrupted .kagyv image index.");
                if (mimeLenByte > scratchBuf.Length) scratchBuf = new byte[mimeLenByte];
                ReadExactBytes(fs, scratchBuf, mimeLenByte);
                string mime = mimeLenByte > 0 ? Encoding.UTF8.GetString(scratchBuf, 0, mimeLenByte) : "image/png";
                if (string.IsNullOrWhiteSpace(mime)) mime = "image/png";

                ReadExactBytes(fs, lenBuf, 4);
                uint dataLength = (uint)(lenBuf[0] | (lenBuf[1] << 8) | (lenBuf[2] << 16) | (lenBuf[3] << 24));
                long dataOffset = fs.Position;
                if (dataOffset + dataLength > fileLength)
                {
                    throw new InvalidDataException("Corrupted .kagyv image payload.");
                }

                fs.Seek(dataLength, SeekOrigin.Current);
                images.Add(new
                {
                    id,
                    mime,
                    offset = dataOffset,
                    length = (long)dataLength
                });
            }

            return new
            {
                name = Path.GetFileName(path),
                path,
                size = fileLength,
                fileVersion = WorkspaceFileCommit.Version(path),
                metaJson,
                images
            };
        });

        SendNativeSuccess(requestId, result);
    }

    sealed class BoundedStream : Stream
    {
        private readonly Stream _baseStream;
        private readonly long _startOffset;
        private readonly long _length;
        private long _position;

        public BoundedStream(Stream baseStream, long length, long startOffset = 0)
        {
            _baseStream = baseStream ?? throw new ArgumentNullException(nameof(baseStream));
            _startOffset = Math.Max(0, startOffset);
            _length = Math.Max(0, length);
            _position = 0;
            if (_baseStream.CanSeek && _startOffset > 0)
            {
                _baseStream.Seek(_startOffset, SeekOrigin.Begin);
            }
        }

        public override bool CanRead => _baseStream.CanRead;
        public override bool CanSeek => _baseStream.CanSeek;
        public override bool CanWrite => false;
        public override long Length => _length;
        public override long Position
        {
            get => _position;
            set => Seek(value, SeekOrigin.Begin);
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_position >= _length) return 0;
            int toRead = (int)Math.Min(count, _length - _position);
            int read = _baseStream.Read(buffer, offset, toRead);
            if (read > 0) _position += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            if (!_baseStream.CanSeek) throw new NotSupportedException();
            long targetPos = origin switch
            {
                SeekOrigin.Begin => offset,
                SeekOrigin.Current => _position + offset,
                SeekOrigin.End => _length + offset,
                _ => throw new ArgumentOutOfRangeException(nameof(origin))
            };
            if (targetPos < 0) targetPos = 0;
            if (targetPos > _length) targetPos = _length;
            _position = targetPos;
            _baseStream.Seek(_startOffset + _position, SeekOrigin.Begin);
            return _position;
        }

        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override void Flush() => _baseStream.Flush();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _baseStream.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    private void HandleWebResourceRequested(object? sender, Microsoft.Web.WebView2.Core.CoreWebView2WebResourceRequestedEventArgs args)
    {
        string uri = args.Request.Uri;
        if (!uri.StartsWith("http://localhost/local-file/read", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        try
        {
            // 提取 query 中的 path 参数
            string? path = null;
            int pathIdx = uri.IndexOf("path=", StringComparison.OrdinalIgnoreCase);
            if (pathIdx >= 0)
            {
                string encodedPath = uri[(pathIdx + 5)..];
                int ampIdx = encodedPath.IndexOf('&');
                if (ampIdx >= 0)
                {
                    encodedPath = encodedPath[..ampIdx];
                }
                path = Uri.UnescapeDataString(encodedPath);
            }

            if (string.IsNullOrWhiteSpace(path))
            {
                throw new InvalidOperationException("Path parameter is empty.");
            }

            string targetPath = NormalizeReadableLocalFilePath(path);
            FileInfo info = new(targetPath);
            if (!info.Exists)
            {
                throw new FileNotFoundException("Local file does not exist.", targetPath);
            }

            string? queryMime = null;
            int mimeIdx = uri.IndexOf("mime=", StringComparison.OrdinalIgnoreCase);
            if (mimeIdx >= 0)
            {
                string mStr = uri[(mimeIdx + 5)..];
                int amp = mStr.IndexOf('&');
                if (amp >= 0) mStr = mStr[..amp];
                queryMime = Uri.UnescapeDataString(mStr).Trim();
            }

            string ext = info.Extension.ToLowerInvariant();
            string contentType = !string.IsNullOrWhiteSpace(queryMime) ? queryMime : ext switch
            {
                ".png" => "image/png",
                ".jpg" or ".jpeg" => "image/jpeg",
                ".webp" => "image/webp",
                ".gif" => "image/gif",
                ".svg" => "image/svg+xml",
                ".mp4" => "video/mp4",
                ".webm" => "video/webm",
                ".pdf" => "application/pdf",
                _ => "application/octet-stream"
            };

            long fileLength = info.Length;
            string? rangeHeader = null;
            try
            {
                if (args.Request.Headers.Contains("Range"))
                {
                    rangeHeader = args.Request.Headers.GetHeader("Range");
                }
            }
            catch {}

            // 提取 query 中的 offset 与 length 参数作为显式切片双保险
            long? queryOffset = null;
            long? queryLength = null;
            int offIdx = uri.IndexOf("offset=", StringComparison.OrdinalIgnoreCase);
            if (offIdx >= 0)
            {
                string offStr = uri[(offIdx + 7)..];
                int amp = offStr.IndexOf('&');
                if (amp >= 0) offStr = offStr[..amp];
                if (long.TryParse(offStr, out long parsedOff)) queryOffset = parsedOff;
            }
            int lenIdx = uri.IndexOf("length=", StringComparison.OrdinalIgnoreCase);
            if (lenIdx >= 0)
            {
                string lenStr = uri[(lenIdx + 7)..];
                int amp = lenStr.IndexOf('&');
                if (amp >= 0) lenStr = lenStr[..amp];
                if (long.TryParse(lenStr, out long parsedLen)) queryLength = parsedLen;
            }

            bool hasRangeHeader = !string.IsNullOrWhiteSpace(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase);
            bool hasQuerySlice = queryOffset.HasValue && queryLength.HasValue && queryLength.Value > 0;

            if (hasRangeHeader || hasQuerySlice)
            {
                long start = 0;
                long end = Math.Max(0, fileLength - 1);
                bool isPartial = false;

                if (hasQuerySlice)
                {
                    long sliceStart = Math.Max(0, queryOffset!.Value);
                    long sliceEnd = Math.Min(fileLength - 1, sliceStart + queryLength!.Value - 1);
                    long sliceLen = fileLength > 0 ? Math.Max(0, sliceEnd - sliceStart + 1) : 0;

                    start = sliceStart;
                    end = sliceEnd;

                    if (hasRangeHeader && sliceLen > 0)
                    {
                        string rangeSpec = rangeHeader!["bytes=".Length..].Trim();
                        string[] parts = rangeSpec.Split('-');
                        long? rStart = null;
                        long? rEnd = null;
                        if (parts.Length > 0 && long.TryParse(parts[0], out long ps)) rStart = ps;
                        if (parts.Length > 1 && !string.IsNullOrWhiteSpace(parts[1]) && long.TryParse(parts[1], out long pe)) rEnd = pe;

                        if (rStart.HasValue)
                        {
                            if (rStart.Value >= sliceStart && rStart.Value <= sliceEnd)
                            {
                                start = rStart.Value;
                                if (rEnd.HasValue) end = Math.Min(sliceEnd, rEnd.Value);
                            }
                            else if (rStart.Value < sliceLen)
                            {
                                start = sliceStart + rStart.Value;
                                if (rEnd.HasValue) end = Math.Min(sliceEnd, sliceStart + rEnd.Value);
                            }
                        }

                        if (start == sliceStart && end == sliceEnd)
                        {
                            isPartial = false;
                        }
                        else
                        {
                            isPartial = true;
                        }
                    }
                }
                else if (hasRangeHeader)
                {
                    isPartial = true;
                    string rangeSpec = rangeHeader!["bytes=".Length..].Trim();
                    string[] parts = rangeSpec.Split('-');
                    if (parts.Length > 0 && long.TryParse(parts[0], out long parsedStart))
                    {
                        start = Math.Max(0, parsedStart);
                    }
                    if (parts.Length > 1 && !string.IsNullOrWhiteSpace(parts[1]) && long.TryParse(parts[1], out long parsedEnd))
                    {
                        end = Math.Min(fileLength - 1, parsedEnd);
                    }
                }

                if (start >= fileLength)
                {
                    start = Math.Max(0, fileLength - 1);
                }
                if (end >= fileLength)
                {
                    end = fileLength - 1;
                }
                if (end < start)
                {
                    end = start;
                }

                long sliceLength = fileLength > 0 ? (end - start + 1) : 0;

                FileStream fs = WorkspaceFileCommit.OpenRead(targetPath, WorkspaceFileCommit.QueryVersion(uri));
                Stream sliceStream = (sliceLength == fileLength && start == 0) ? (Stream)fs : new BoundedStream(fs, sliceLength, start);

                int statusCode = isPartial ? 206 : 200;
                string statusText = isPartial ? "Partial Content" : "OK";
                string rangeHeaderResp = "";
                if (isPartial)
                {
                    if (hasQuerySlice)
                    {
                        long sliceStart = Math.Max(0, queryOffset!.Value);
                        long sliceEnd = Math.Min(fileLength - 1, sliceStart + queryLength!.Value - 1);
                        long sliceLen = fileLength > 0 ? Math.Max(0, sliceEnd - sliceStart + 1) : 0;
                        rangeHeaderResp = $"Content-Range: bytes {start - sliceStart}-{end - sliceStart}/{sliceLen}\r\n";
                    }
                    else
                    {
                        rangeHeaderResp = $"Content-Range: bytes {start}-{end}/{fileLength}\r\n";
                    }
                }

                args.Response = webView.CoreWebView2.Environment.CreateWebResourceResponse(
                    sliceStream,
                    statusCode,
                    statusText,
                    $"Content-Type: {contentType}\r\n{rangeHeaderResp}Content-Length: {sliceLength}\r\nAccess-Control-Allow-Origin: http://localhost\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length\r\nCache-Control: no-cache"
                );
            }
            else
            {
                FileStream fs = WorkspaceFileCommit.OpenRead(targetPath, WorkspaceFileCommit.QueryVersion(uri));
                args.Response = webView.CoreWebView2.Environment.CreateWebResourceResponse(
                    fs,
                    200,
                    "OK",
                    $"Content-Type: {contentType}\r\nContent-Length: {fileLength}\r\nAccess-Control-Allow-Origin: http://localhost\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length\r\nCache-Control: public, max-age=31536000, immutable"
                );
            }
        }
        catch (Exception ex)
        {
            byte[] errorBytes = System.Text.Encoding.UTF8.GetBytes(ex.Message);
            MemoryStream ms = new(errorBytes);
            args.Response = webView.CoreWebView2.Environment.CreateWebResourceResponse(
                ms,
                500,
                "Internal Server Error",
                "Content-Type: text/plain\r\nAccess-Control-Allow-Origin: http://localhost"
            );
        }
    }

    private static int GetFreeTcpPort()
    {
        using TcpListener l = new(IPAddress.Loopback, 0);
        l.Start();
        int port = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return port;
    }

    private void StartLocalHttpServer()
    {
        try
        {
            _httpServerPort = GetFreeTcpPort();
            _httpServerToken = Guid.NewGuid().ToString("N");
            _httpServer = new HttpListener();
            _httpServer.Prefixes.Add($"http://127.0.0.1:{_httpServerPort}/");
            _httpServer.Start();
            _httpServer.BeginGetContext(new AsyncCallback(OnHttpRequestReceived), null);
            StartLocalHttpProxyPool();
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Failed to start local HTTP server: {ex.Message}", "Kaguya.Canvas Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private void StartLocalHttpProxyPool()
    {
        int[] attemptCounts = { HttpProxyPoolPortCount, 16 };
        foreach (int targetCount in attemptCounts)
        {
            HttpListener? listener = null;
            try
            {
                var used = new HashSet<int> { _httpServerPort };
                var ports = new List<int>(targetCount);
                for (int i = 0; i < targetCount * 3 && ports.Count < targetCount; i++)
                {
                    int port = GetFreeTcpPort();
                    if (port > 0 && used.Add(port))
                    {
                        ports.Add(port);
                    }
                }
                if (ports.Count == 0) continue;

                listener = new HttpListener();
                foreach (int port in ports)
                {
                    listener.Prefixes.Add($"http://127.0.0.1:{port}/");
                }
                listener.Start();
                _httpProxyServer = listener;
                _httpProxyPorts = ports.ToArray();
                for (int i = 0; i < 8; i++)
                {
                    listener.BeginGetContext(new AsyncCallback(OnHttpProxyRequestReceived), listener);
                }
                return;
            }
            catch
            {
                try { listener?.Stop(); } catch { }
                try { listener?.Close(); } catch { }
            }
        }
        _httpProxyServer = null;
        _httpProxyPorts = _httpServerPort > 0 ? new[] { _httpServerPort } : Array.Empty<int>();
    }

    private void ApplyLocalHttpCorsHeaders(HttpListenerRequest request, HttpListenerResponse response)
    {
        string? reqOrigin = request.Headers["Origin"];
        string allowOrigin = (!string.IsNullOrWhiteSpace(reqOrigin) &&
            (reqOrigin.Equals("http://localhost", StringComparison.OrdinalIgnoreCase) ||
             reqOrigin.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase) ||
             reqOrigin.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase)))
            ? reqOrigin
            : "http://localhost";
        response.Headers.Add("Access-Control-Allow-Origin", allowOrigin);
        response.Headers.Add("Access-Control-Allow-Headers", "X-Kaguya-Token, Content-Type, Range, Authorization, X-Kaguya-Target-Url, X-Kaguya-Method, X-Kaguya-Headers, X-Kaguya-Timeout");
        response.Headers.Add("Access-Control-Expose-Headers", "X-Kaguya-Upstream-Status, X-Kaguya-Upstream-Content-Type");
        response.Headers.Add("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS, HEAD");
        response.Headers.Add("Access-Control-Max-Age", "86400");
    }

    private void OnHttpProxyRequestReceived(IAsyncResult result)
    {
        if (result.AsyncState is not HttpListener listener || !listener.IsListening) return;

        HttpListenerContext context;
        try
        {
            context = listener.EndGetContext(result);
        }
        catch
        {
            return;
        }

        try
        {
            if (listener.IsListening)
            {
                listener.BeginGetContext(new AsyncCallback(OnHttpProxyRequestReceived), listener);
            }
        }
        catch { }

        HttpListenerRequest request = context.Request;
        HttpListenerResponse response = context.Response;
        ApplyLocalHttpCorsHeaders(request, response);

        if (request.HttpMethod == "OPTIONS")
        {
            response.StatusCode = 200;
            response.Close();
            return;
        }

        try
        {
            string? token = request.Headers["X-Kaguya-Token"];
            if (token != _httpServerToken)
            {
                response.StatusCode = 403;
                using (var sw = new StreamWriter(response.OutputStream))
                {
                    sw.Write("Forbidden: Invalid security token.");
                }
                response.Close();
                return;
            }

            string path = request.Url?.AbsolutePath ?? string.Empty;
            if (path.StartsWith("/http-proxy", StringComparison.OrdinalIgnoreCase))
            {
                _ = HandleHttpProxyAsync(request, response);
                return;
            }

            response.StatusCode = 404;
            response.Close();
        }
        catch (Exception ex)
        {
            try
            {
                response.StatusCode = 500;
                using (var sw = new StreamWriter(response.OutputStream))
                {
                    sw.Write($"Internal Server Error: {ex.Message}");
                }
                response.Close();
            }
            catch { }
        }
    }

    private void OnHttpRequestReceived(IAsyncResult result)
    {
        if (_httpServer == null || !_httpServer.IsListening) return;

        HttpListenerContext context;
        try
        {
            context = _httpServer.EndGetContext(result);
        }
        catch
        {
            return;
        }

        try
        {
            _httpServer.BeginGetContext(new AsyncCallback(OnHttpRequestReceived), null);
        }
        catch {}

        HttpListenerRequest request = context.Request;
        HttpListenerResponse response = context.Response;

        string? reqOrigin = request.Headers["Origin"];
        string allowOrigin = (!string.IsNullOrWhiteSpace(reqOrigin) &&
            (reqOrigin.Equals("http://localhost", StringComparison.OrdinalIgnoreCase) ||
             reqOrigin.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase) ||
             reqOrigin.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase)))
            ? reqOrigin
            : "http://localhost";
        response.Headers.Add("Access-Control-Allow-Origin", allowOrigin);
        response.Headers.Add("Access-Control-Allow-Headers", "X-Kaguya-Token, Content-Type, Range, Authorization, X-Kaguya-Target-Url, X-Kaguya-Method, X-Kaguya-Headers, X-Kaguya-Timeout");
        response.Headers.Add("Access-Control-Expose-Headers", "X-Kaguya-Upstream-Status, X-Kaguya-Upstream-Content-Type");
        response.Headers.Add("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS, HEAD");
        response.Headers.Add("Access-Control-Max-Age", "86400");

        if (request.HttpMethod == "OPTIONS")
        {
            response.StatusCode = 200;
            response.Close();
            return;
        }

        try
        {
            string? token = request.Headers["X-Kaguya-Token"];
            if (token != _httpServerToken)
            {
                response.StatusCode = 403;
                using (var sw = new StreamWriter(response.OutputStream))
                {
                    sw.Write("Forbidden: Invalid security token.");
                }
                response.Close();
                return;
            }

            string rawUrl = request.RawUrl ?? "";
            Uri uri = new Uri($"http://127.0.0.1:{_httpServerPort}{rawUrl}");
            
            if (uri.AbsolutePath.StartsWith("/local-file/read", StringComparison.OrdinalIgnoreCase))
            {
                HandleHttpFileRead(request, response, uri);
            }
            else if (uri.AbsolutePath.StartsWith("/local-file/write", StringComparison.OrdinalIgnoreCase))
            {
                HandleHttpFileWrite(request, response, uri);
            }
            else if (uri.AbsolutePath.StartsWith("/local-image", StringComparison.OrdinalIgnoreCase))
            {
                HandleHttpImageRead(request, response, uri);
            }
            else if (uri.AbsolutePath.StartsWith("/http-proxy", StringComparison.OrdinalIgnoreCase))
            {
                _ = HandleHttpProxyAsync(request, response);
                return;
            }
            else
            {
                response.StatusCode = 404;
                response.Close();
            }
        }
        catch (Exception ex)
        {
            try
            {
                response.StatusCode = 500;
                using (var sw = new StreamWriter(response.OutputStream))
                {
                    sw.Write($"Internal Server Error: {ex.Message}");
                }
                response.Close();
            }
            catch {}
        }
    }

    private async Task HandleHttpProxyAsync(HttpListenerRequest request, HttpListenerResponse response)
    {
        try
        {
            string targetUrl = (request.Headers["X-Kaguya-Target-Url"] ?? string.Empty).Trim();
            if (!Uri.TryCreate(targetUrl, UriKind.Absolute, out Uri? uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                await WriteHttpProxyErrorAsync(response, 400, "Invalid HTTP request URL.").ConfigureAwait(false);
                return;
            }

            string methodText = (request.Headers["X-Kaguya-Method"] ?? "POST").Trim();
            if (string.IsNullOrWhiteSpace(methodText))
            {
                methodText = "POST";
            }

            int timeoutMs = 1000000;
            if (int.TryParse(request.Headers["X-Kaguya-Timeout"], out int parsedTimeout))
            {
                timeoutMs = Math.Clamp(parsedTimeout, 1000, 3600000);
            }

            using HttpRequestMessage upstreamRequest = new(new HttpMethod(methodText.ToUpperInvariant()), uri);
            string contentType = string.Empty;
            List<KeyValuePair<string, string>> contentHeaders = new();

            string headersB64 = request.Headers["X-Kaguya-Headers"] ?? string.Empty;
            if (!string.IsNullOrWhiteSpace(headersB64))
            {
                string headersJson = Encoding.UTF8.GetString(Convert.FromBase64String(headersB64));
                using JsonDocument headersDoc = JsonDocument.Parse(headersJson);
                if (headersDoc.RootElement.ValueKind == JsonValueKind.Object)
                {
                    foreach (JsonProperty header in headersDoc.RootElement.EnumerateObject())
                    {
                        string headerName = header.Name;
                        string headerValue = header.Value.ValueKind == JsonValueKind.String
                            ? header.Value.GetString() ?? string.Empty
                            : header.Value.ToString();
                        if (string.IsNullOrWhiteSpace(headerName) || string.IsNullOrEmpty(headerValue))
                        {
                            continue;
                        }
                        if (headerName.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
                        {
                            contentType = headerValue;
                            continue;
                        }
                        if (!upstreamRequest.Headers.TryAddWithoutValidation(headerName, headerValue))
                        {
                            contentHeaders.Add(new KeyValuePair<string, string>(headerName, headerValue));
                        }
                    }
                }
            }

            using CancellationTokenSource cts = new(TimeSpan.FromMilliseconds(timeoutMs));
            if (upstreamRequest.Method != HttpMethod.Get && upstreamRequest.Method != HttpMethod.Head && request.HasEntityBody)
            {
                using MemoryStream bodyBuffer = new();
                await request.InputStream.CopyToAsync(bodyBuffer, 81920, cts.Token).ConfigureAwait(false);
                if (bodyBuffer.Length > 0)
                {
                    byte[] rawBytes = bodyBuffer.ToArray();
                    upstreamRequest.Content = new ByteArrayContent(rawBytes);
                    if (!string.IsNullOrWhiteSpace(contentType))
                    {
                        upstreamRequest.Content.Headers.TryAddWithoutValidation("Content-Type", contentType);
                    }
                    foreach (KeyValuePair<string, string> header in contentHeaders)
                    {
                        if (!header.Key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                        {
                            upstreamRequest.Content.Headers.TryAddWithoutValidation(header.Key, header.Value);
                        }
                    }
                }
            }

            try
            {
                using HttpResponseMessage upstreamResp = await HttpClient.SendAsync(
                    upstreamRequest,
                    HttpCompletionOption.ResponseHeadersRead,
                    cts.Token).ConfigureAwait(false);

                string upstreamContentType = upstreamResp.Content.Headers.ContentType?.ToString() ?? string.Empty;
                response.StatusCode = 200;
                response.Headers["X-Kaguya-Upstream-Status"] = ((int)upstreamResp.StatusCode).ToString();
                if (!string.IsNullOrWhiteSpace(upstreamContentType))
                {
                    response.Headers["X-Kaguya-Upstream-Content-Type"] = upstreamContentType;
                    response.ContentType = upstreamContentType;
                }
                else
                {
                    response.ContentType = "application/octet-stream";
                }

                using Stream upstreamStream = await upstreamResp.Content.ReadAsStreamAsync(cts.Token).ConfigureAwait(false);
                await upstreamStream.CopyToAsync(response.OutputStream, 81920, cts.Token).ConfigureAwait(false);
                response.Close();
            }
            catch (TaskCanceledException)
            {
                await WriteHttpProxyErrorAsync(response, 504, $"Native HTTP request timed out after {Math.Round(timeoutMs / 1000.0)} seconds").ConfigureAwait(false);
            }
        }
        catch (Exception ex)
        {
            await WriteHttpProxyErrorAsync(response, 502, ex.Message).ConfigureAwait(false);
        }
    }

    private static async Task WriteHttpProxyErrorAsync(HttpListenerResponse response, int statusCode, string message)
    {
        try
        {
            response.StatusCode = statusCode;
            response.ContentType = "application/json; charset=utf-8";
            byte[] errBytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { error = message ?? "Proxy request failed" }));
            response.ContentLength64 = errBytes.Length;
            await response.OutputStream.WriteAsync(errBytes, 0, errBytes.Length).ConfigureAwait(false);
            response.Close();
        }
        catch {}
    }

    private void HandleHttpFileRead(HttpListenerRequest request, HttpListenerResponse response, Uri uri)
    {
        string? path = null;
        int pathIdx = uri.Query.IndexOf("path=", StringComparison.OrdinalIgnoreCase);
        if (pathIdx >= 0)
        {
            string encodedPath = uri.Query[(pathIdx + 5)..];
            int ampIdx = encodedPath.IndexOf('&');
            if (ampIdx >= 0)
            {
                encodedPath = encodedPath[..ampIdx];
            }
            path = Uri.UnescapeDataString(encodedPath);
        }

        if (string.IsNullOrWhiteSpace(path))
        {
            response.StatusCode = 400;
            using (var sw = new StreamWriter(response.OutputStream)) sw.Write("Path is empty.");
            response.Close();
            return;
        }

        string targetPath = NormalizeReadableLocalFilePath(path);
        if (!File.Exists(targetPath))
        {
            response.StatusCode = 404;
            using (var sw = new StreamWriter(response.OutputStream)) sw.Write("File not found.");
            response.Close();
            return;
        }

        string? queryMime = null;
        int mimeIdx = uri.Query.IndexOf("mime=", StringComparison.OrdinalIgnoreCase);
        if (mimeIdx >= 0)
        {
            string mStr = uri.Query[(mimeIdx + 5)..];
            int amp = mStr.IndexOf('&');
            if (amp >= 0) mStr = mStr[..amp];
            queryMime = Uri.UnescapeDataString(mStr).Trim();
        }

        string ext = Path.GetExtension(targetPath).ToLowerInvariant();
        response.ContentType = !string.IsNullOrWhiteSpace(queryMime) ? queryMime : ext switch
        {
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".bmp" => "image/bmp",
            ".avif" => "image/avif",
            ".svg" => "image/svg+xml",
            ".mp4" => "video/mp4",
            ".webm" => "video/webm",
            ".pdf" => "application/pdf",
            _ => "application/octet-stream"
        };
        
        string? rangeHeader = request.Headers["Range"];

        // 提取 query 中的 offset 与 length 参数作为显式切片双保险
        long? queryOffset = null;
        long? queryLength = null;
        int offIdx = uri.Query.IndexOf("offset=", StringComparison.OrdinalIgnoreCase);
        if (offIdx >= 0)
        {
            string offStr = uri.Query[(offIdx + 7)..];
            int amp = offStr.IndexOf('&');
            if (amp >= 0) offStr = offStr[..amp];
            if (long.TryParse(offStr, out long parsedOff)) queryOffset = parsedOff;
        }
        int lenIdx = uri.Query.IndexOf("length=", StringComparison.OrdinalIgnoreCase);
        if (lenIdx >= 0)
        {
            string lenStr = uri.Query[(lenIdx + 7)..];
            int amp = lenStr.IndexOf('&');
            if (amp >= 0) lenStr = lenStr[..amp];
            if (long.TryParse(lenStr, out long parsedLen)) queryLength = parsedLen;
        }

        bool hasRangeHeader = !string.IsNullOrWhiteSpace(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase);
        bool hasQuerySlice = queryOffset.HasValue && queryLength.HasValue && queryLength.Value > 0;

        using (FileStream fs = WorkspaceFileCommit.OpenRead(targetPath, WorkspaceFileCommit.QueryVersion(uri.Query)))
        {
            long fileLength = fs.Length;
            if (hasRangeHeader || hasQuerySlice)
            {
                long start = 0;
                long end = Math.Max(0, fileLength - 1);
                bool isPartial = false;

                if (hasQuerySlice)
                {
                    long sliceStart = Math.Max(0, queryOffset!.Value);
                    long sliceEnd = Math.Min(fileLength - 1, sliceStart + queryLength!.Value - 1);
                    long sliceLen = fileLength > 0 ? Math.Max(0, sliceEnd - sliceStart + 1) : 0;

                    start = sliceStart;
                    end = sliceEnd;

                    if (hasRangeHeader && sliceLen > 0)
                    {
                        string rangeSpec = rangeHeader!["bytes=".Length..].Trim();
                        string[] parts = rangeSpec.Split('-');
                        long? rStart = null;
                        long? rEnd = null;
                        if (parts.Length > 0 && long.TryParse(parts[0], out long ps)) rStart = ps;
                        if (parts.Length > 1 && !string.IsNullOrWhiteSpace(parts[1]) && long.TryParse(parts[1], out long pe)) rEnd = pe;

                        if (rStart.HasValue)
                        {
                            if (rStart.Value >= sliceStart && rStart.Value <= sliceEnd)
                            {
                                start = rStart.Value;
                                if (rEnd.HasValue) end = Math.Min(sliceEnd, rEnd.Value);
                            }
                            else if (rStart.Value < sliceLen)
                            {
                                start = sliceStart + rStart.Value;
                                if (rEnd.HasValue) end = Math.Min(sliceEnd, sliceStart + rEnd.Value);
                            }
                        }

                        if (start == sliceStart && end == sliceEnd)
                        {
                            isPartial = false;
                        }
                        else
                        {
                            isPartial = true;
                        }
                    }
                }
                else if (hasRangeHeader)
                {
                    isPartial = true;
                    string rangeSpec = rangeHeader!["bytes=".Length..].Trim();
                    string[] parts = rangeSpec.Split('-');
                    if (parts.Length > 0 && long.TryParse(parts[0], out long parsedStart))
                    {
                        start = Math.Max(0, parsedStart);
                    }
                    if (parts.Length > 1 && !string.IsNullOrWhiteSpace(parts[1]) && long.TryParse(parts[1], out long parsedEnd))
                    {
                        end = Math.Min(fileLength - 1, parsedEnd);
                    }
                }

                if (start < 0 || start >= fileLength || end < start)
                {
                    response.StatusCode = 416;
                    response.Headers.Add("Content-Range", $"bytes */{fileLength}");
                    response.Close();
                    return;
                }

                if (end >= fileLength)
                {
                    end = fileLength - 1;
                }

                long count = end - start + 1;
                response.StatusCode = isPartial ? 206 : 200;
                if (isPartial)
                {
                    if (hasQuerySlice)
                    {
                        long sliceStart = Math.Max(0, queryOffset!.Value);
                        long sliceEnd = Math.Min(fileLength - 1, sliceStart + queryLength!.Value - 1);
                        long sliceLen = fileLength > 0 ? Math.Max(0, sliceEnd - sliceStart + 1) : 0;
                        response.Headers.Add("Content-Range", $"bytes {start - sliceStart}-{end - sliceStart}/{sliceLen}");
                    }
                    else
                    {
                        response.Headers.Add("Content-Range", $"bytes {start}-{end}/{fileLength}");
                    }
                }
                response.ContentLength64 = count;

                fs.Seek(start, SeekOrigin.Begin);
                
                byte[] buffer = new byte[64 * 1024];
                long remaining = count;
                while (remaining > 0)
                {
                    int readSize = (int)Math.Min(buffer.Length, remaining);
                    int read = fs.Read(buffer, 0, readSize);
                    if (read <= 0) break;
                    response.OutputStream.Write(buffer, 0, read);
                    remaining -= read;
                }
            }
            else
            {
                response.StatusCode = 200;
                response.ContentLength64 = fileLength;
                fs.CopyTo(response.OutputStream);
            }
        }
        response.Close();
    }

    private void HandleHttpFileWrite(HttpListenerRequest request, HttpListenerResponse response, Uri uri)
    {
        string? path = null;
        int pathIdx = uri.Query.IndexOf("path=", StringComparison.OrdinalIgnoreCase);
        if (pathIdx >= 0)
        {
            string encodedPath = uri.Query[(pathIdx + 5)..];
            int ampIdx = encodedPath.IndexOf('&');
            if (ampIdx >= 0)
            {
                encodedPath = encodedPath[..ampIdx];
            }
            path = Uri.UnescapeDataString(encodedPath);
        }

        if (string.IsNullOrWhiteSpace(path))
        {
            response.StatusCode = 400;
            using (var sw = new StreamWriter(response.OutputStream)) sw.Write("Path is empty.");
            response.Close();
            return;
        }

        string targetPath = NormalizeFilePath(path);
        string targetExt = Path.GetExtension(targetPath).ToLowerInvariant();
        bool allowedExt = targetExt is ".kagyv" or ".kagy" or ".png" or ".jpg" or ".jpeg" or ".webp" or ".gif" or ".bmp" or ".json" or ".txt";
        if (string.IsNullOrWhiteSpace(targetPath) || !Path.IsPathRooted(targetPath) || !allowedExt)
        {
            response.StatusCode = 403;
            using (var sw = new StreamWriter(response.OutputStream)) sw.Write("Invalid or unsupported target path.");
            response.Close();
            return;
        }
        string? directory = Path.GetDirectoryName(targetPath);
        if (!string.IsNullOrWhiteSpace(directory))
        {
            Directory.CreateDirectory(directory);
        }

        string tempWritePath = targetPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (FileStream fs = new(tempWritePath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite))
            {
                request.InputStream.CopyTo(fs, 2 * 1024 * 1024);
                fs.Flush(true);
            }

            string cacheKind = request.QueryString["cacheKind"] ?? "";
            if (ManagedImageCache.IsCacheKind(cacheKind))
            {
                File.Move(tempWritePath, targetPath);
                ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), targetPath, cacheKind);
            }
            // 通用写入没有读档版本，工程只允许新建。覆盖由带版本的工程保存接口处理。
            else if (targetExt is ".kagyv" or ".kagy") WorkspaceFileCommit.Replace(tempWritePath, targetPath, "missing");
            else SafeReplaceFile(tempWritePath, targetPath);

            response.StatusCode = 200;
            response.ContentType = "application/json";
            using (var sw = new StreamWriter(response.OutputStream))
            {
                sw.Write(JsonSerializer.Serialize(new { 
                    ok = true, 
                    path = targetPath, 
                    name = Path.GetFileName(targetPath), 
                    size = new FileInfo(targetPath).Length 
                }));
            }
        }
        catch (Exception ex)
        {
            try { if (File.Exists(tempWritePath)) File.Delete(tempWritePath); } catch {}
            throw;
        }
        response.Close();
    }

    private void HandleHttpImageRead(HttpListenerRequest request, HttpListenerResponse response, Uri uri)
    {
        string? path = null;
        int pathIdx = uri.Query.IndexOf("path=", StringComparison.OrdinalIgnoreCase);
        if (pathIdx >= 0)
        {
            string encodedPath = uri.Query[(pathIdx + 5)..];
            int ampIdx = encodedPath.IndexOf('&');
            if (ampIdx >= 0)
            {
                encodedPath = encodedPath[..ampIdx];
            }
            path = Uri.UnescapeDataString(encodedPath);
        }

        if (string.IsNullOrWhiteSpace(path))
        {
            response.StatusCode = 400;
            response.Close();
            return;
        }

        string targetPath = NormalizeImageFilePath(path);
        if (!File.Exists(targetPath))
        {
            response.StatusCode = 404;
            response.Close();
            return;
        }

        string ext = Path.GetExtension(targetPath).ToLower();
        string contentType = "image/jpeg";
        if (ext == ".png") contentType = "image/png";
        else if (ext == ".webp") contentType = "image/webp";
        else if (ext == ".gif") contentType = "image/gif";
        else if (ext == ".svg") contentType = "image/svg+xml";

        response.ContentType = contentType;
        using (FileStream fs = new(targetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        {
            response.ContentLength64 = fs.Length;
            fs.CopyTo(response.OutputStream);
        }
        response.Close();
    }

    private void ReadWorkspaceFileSlice(string requestId, JsonElement root)
    {
        string path = NormalizeInitialCanvasPath(ReadJsonString(root, "path"));
        if (string.IsNullOrWhiteSpace(path))
        {
            throw new InvalidOperationException("Invalid canvas file path.");
        }

        long offset = ReadJsonLong(root, "offset", 0L);
        int requestedLength = Math.Clamp(ReadJsonInt(root, "length", 256 * 1024), 1, 4 * 1024 * 1024);
        FileInfo info = new(path);
        if (!info.Exists)
        {
            throw new FileNotFoundException("Canvas file does not exist.", path);
        }

        long totalLength = info.Length;
        if (offset < 0 || offset > totalLength)
        {
            throw new InvalidOperationException("Invalid canvas file offset.");
        }

        int bytesToRead = (int)Math.Min(requestedLength, totalLength - offset);
        byte[] buffer = new byte[bytesToRead];
        int readBytes = 0;
        using (FileStream stream = WorkspaceFileCommit.OpenRead(path, ReadJsonString(root, "archiveVersion")))
        {
            stream.Seek(offset, SeekOrigin.Begin);
            while (readBytes < bytesToRead)
            {
                int count = stream.Read(buffer, readBytes, bytesToRead - readBytes);
                if (count <= 0) break;
                readBytes += count;
            }
        }

        SendNativeSuccess(requestId, new
        {
            name = Path.GetFileName(path),
            totalLength,
            size = totalLength,
            offset,
            readBytes,
            hasMore = offset + readBytes < totalLength,
            base64 = Convert.ToBase64String(buffer, 0, readBytes)
        });
    }

    private static string GetDesktopDirectory()
    {
        string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        if (!string.IsNullOrWhiteSpace(desktop)) return desktop;

        desktop = Environment.GetFolderPath(Environment.SpecialFolder.Desktop);
        if (!string.IsNullOrWhiteSpace(desktop)) return desktop;

        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders");
            string? raw = key?.GetValue("Desktop", null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
            if (!string.IsNullOrWhiteSpace(raw))
            {
                string expanded = Environment.ExpandEnvironmentVariables(raw.Trim());
                if (!string.IsNullOrWhiteSpace(expanded)) return expanded;
            }
        }
        catch { }

        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Desktop");
    }

    private static string GetDefaultAutoDownloadDirectory() =>
        Path.Combine(GetDesktopDirectory(), "\u753b\u5e03\u81ea\u52a8\u4e0b\u8f7d");

    private static string DownloadsDirectory() =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

    private void SavePresetPackage(string requestId, string content, string filename)
    {
        if (string.IsNullOrWhiteSpace(content))
            throw new InvalidDataException("Preset package content is empty.");
        using var parsed = JsonDocument.Parse(content);
        if (parsed.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Invalid preset package.");

        string safeName = SanitizeFileName(Path.GetFileName(filename ?? string.Empty));
        if (string.IsNullOrWhiteSpace(safeName))
        {
            safeName = "KaguyaPreset_" + DateTime.Now.ToString("yyyyMMdd_HHmm") + ".kagycfg";
        }
        if (!string.Equals(Path.GetExtension(safeName), ".kagycfg", StringComparison.OrdinalIgnoreCase))
        {
            safeName = Path.ChangeExtension(safeName, ".kagycfg");
        }

        using SaveFileDialog dialog = new()
        {
            Title = "\u5bfc\u51fa\u9884\u8bbe\u5305",
            Filter = "Kaguya Preset Package (*.kagycfg)|*.kagycfg|All Files (*.*)|*.*",
            FileName = safeName,
            AddExtension = true,
            DefaultExt = "kagycfg",
            OverwritePrompt = true
        };

        try
        {
            string downloadsDir = DownloadsDirectory();
            if (Directory.Exists(downloadsDir))
            {
                dialog.InitialDirectory = downloadsDir;
            }
        }
        catch { }

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        string targetPath = Path.GetFullPath(dialog.FileName);
        if (!string.Equals(Path.GetExtension(targetPath), ".kagycfg", StringComparison.OrdinalIgnoreCase))
        {
            targetPath += ".kagycfg";
        }
        string targetDir = Path.GetDirectoryName(targetPath) ?? string.Empty;
        if (!string.IsNullOrWhiteSpace(targetDir))
        {
            Directory.CreateDirectory(targetDir);
        }
        string pendingPath = Path.Combine(targetDir, $".kagycfg_{Guid.NewGuid():N}.tmp");
        byte[] bytes = Encoding.UTF8.GetBytes(content);
        bool tempCreated = false;
        try
        {
            using (var stream = new FileStream(pendingPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                tempCreated = true;
                stream.Write(bytes, 0, bytes.Length);
                stream.Flush(true);
            }
            if (File.ReadAllText(pendingPath, Encoding.UTF8) != content)
            {
                throw new IOException("Preset package verification failed.");
            }
            File.Move(pendingPath, targetPath, overwrite: true);
            tempCreated = false;
        }
        finally
        {
            if (tempCreated)
            {
                try { File.Delete(pendingPath); } catch { }
            }
        }

        SendNativeSuccess(requestId, new
        {
            path = targetPath,
            name = Path.GetFileName(targetPath)
        });
    }

    private void OpenPresetPackage(string requestId)
    {
        using OpenFileDialog dialog = new()
        {
            Title = "\u5bfc\u5165\u9884\u8bbe\u5305",
            Filter = "Kaguya Preset Package (*.kagycfg)|*.kagycfg|All Files (*.*)|*.*",
            CheckFileExists = true,
            Multiselect = false
        };

        try
        {
            string downloadsDir = DownloadsDirectory();
            if (Directory.Exists(downloadsDir))
            {
                dialog.InitialDirectory = downloadsDir;
            }
        }
        catch { }

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        string targetPath = Path.GetFullPath(dialog.FileName);
        FileInfo info = new(targetPath);
        if (!info.Exists)
        {
            throw new FileNotFoundException("Preset package file does not exist.", targetPath);
        }
        const long maxPresetBytes = 10L * 1024L * 1024L;
        if (info.Length > maxPresetBytes)
        {
            throw new InvalidDataException("Preset package file exceeds 10 MB limit.");
        }

        string content = File.ReadAllText(targetPath, Encoding.UTF8);
        SendNativeSuccess(requestId, new
        {
            path = targetPath,
            name = Path.GetFileName(targetPath),
            content
        });
    }

    private void ExportConfigBackupDialog(string requestId, string json)
    {
        using var parsed = JsonDocument.Parse(json);
        if (parsed.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Invalid settings backup.");

        using SaveFileDialog dialog = new()
        {
            Title = "\u5bfc\u51fa\u914d\u7f6e\u5907\u4efd",
            Filter = "JSON Config (*.json)|*.json|All Files (*.*)|*.*",
            FileName = "canvas_ai_config.json",
            AddExtension = true,
            DefaultExt = "json",
            OverwritePrompt = true
        };

        try
        {
            string desktopDir = GetDesktopDirectory();
            if (Directory.Exists(desktopDir))
            {
                dialog.InitialDirectory = desktopDir;
            }
            else
            {
                string downloadsDir = DownloadsDirectory();
                if (Directory.Exists(downloadsDir)) dialog.InitialDirectory = downloadsDir;
            }
        }
        catch { }

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return;
        }

        string targetPath = Path.GetFullPath(dialog.FileName);
        if (!string.Equals(Path.GetExtension(targetPath), ".json", StringComparison.OrdinalIgnoreCase))
        {
            targetPath += ".json";
        }
        string directory = Path.GetDirectoryName(targetPath) ?? string.Empty;
        if (!string.IsNullOrWhiteSpace(directory)) Directory.CreateDirectory(directory);
        string pending = Path.Combine(directory, $".canvas_ai_config_{Guid.NewGuid():N}.tmp");
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        bool created = false;
        try
        {
            using (var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                stream.Write(bytes, 0, bytes.Length);
                stream.Flush(true);
            }
            if (File.ReadAllText(pending, Encoding.UTF8) != json)
                throw new IOException("Settings backup verification failed.");

            File.Move(pending, targetPath, overwrite: true);
            created = false;
        }
        finally
        {
            if (created)
            {
                try { File.Delete(pending); } catch { }
            }
        }

        SendNativeSuccess(requestId, new
        {
            path = targetPath,
            name = Path.GetFileName(targetPath)
        });
    }

    private void SaveFile(string requestId, JsonElement root)
    {
        string directory = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "directory").Trim());
        if (string.IsNullOrWhiteSpace(directory) || !Path.IsPathFullyQualified(directory))
        {
            throw new InvalidOperationException("Please enter a full save directory path.");
        }

        string fullDirectory = Path.GetFullPath(directory);
        Directory.CreateDirectory(fullDirectory);

        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "AI_Gen_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".png";
        }
        if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
        {
            filename += ".png";
        }

        string dataBase64 = ReadJsonString(root, "dataBase64");
        int commaIndex = dataBase64.IndexOf(',');
        if (commaIndex >= 0)
        {
            dataBase64 = dataBase64[(commaIndex + 1)..];
        }
        byte[] bytes = Convert.FromBase64String(dataBase64);

        string outputPath = GetUniqueFilePath(Path.Combine(fullDirectory, filename));
        using (var stream = new FileStream(outputPath, FileMode.CreateNew, FileAccess.Write)) stream.Write(bytes);
        string cacheKind = ReadJsonString(root, "cacheKind");
        if (ManagedImageCache.IsCacheKind(cacheKind))
            ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), outputPath, cacheKind);
        SendNativeSuccess(requestId, new { path = outputPath });
    }

    private async Task CompressPngAsync(string requestId, JsonElement root)
    {
        string dataBase64 = ReadJsonString(root, "dataBase64");
        int commaIndex = dataBase64.IndexOf(',');
        if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];
        if (string.IsNullOrWhiteSpace(dataBase64)) throw new InvalidOperationException("PNG image data is missing.");

        int quality = Math.Clamp(ReadJsonInt(root, "quality", 100), 1, 100);
        byte[] inputBytes = Convert.FromBase64String(dataBase64);
        var result = await Task.Run(() =>
        {
            byte[] outputBytes = CompressPngWithNative(inputBytes, quality, out int width, out int height);
            return new
            {
                outputBytes,
                width,
                height
            };
        });
        SendNativeSuccess(requestId, new
        {
            mimeType = "image/png",
            dataBase64 = Convert.ToBase64String(result.outputBytes),
            bytes = result.outputBytes.LongLength,
            width = result.width,
            height = result.height,
            quality,
            codec = "pngcompress-lib"
        });
    }

    private byte[] CompressPngWithNative(byte[] imageBytes, int quality, out int width, out int height)
    {
        if (!Environment.Is64BitProcess || RuntimeInformation.ProcessArchitecture != Architecture.X64)
        {
            throw new PlatformNotSupportedException("Native PNG compression currently requires the win-x64 build.");
        }

        using MemoryStream input = new(imageBytes);
        using Bitmap original = new(input);
        width = original.Width;
        height = original.Height;
        if (width <= 0 || height <= 0) throw new InvalidOperationException("PNG image dimensions are invalid.");

        using Bitmap bitmap = new(width, height, PixelFormat.Format32bppArgb);
        using (Graphics graphics = Graphics.FromImage(bitmap))
        {
            graphics.CompositingMode = System.Drawing.Drawing2D.CompositingMode.SourceCopy;
            graphics.DrawImage(original, new Rectangle(0, 0, width, height));
        }

        byte[] rgbaBytes = BitmapToRgbaBytes(bitmap);
        PngQuantDelegate pngquant = GetPngQuantDelegate();
        IntPtr outputPointer = IntPtr.Zero;
        int outputLength;
        lock (pngCompressorLock)
        {
            outputLength = pngquant(rgbaBytes, width, height, quality, out outputPointer);
        }
        if (outputLength <= 0 || outputPointer == IntPtr.Zero)
        {
            throw new InvalidOperationException("Native PNG compressor returned no data.");
        }

        byte[] outputBytes = new byte[outputLength];
        Marshal.Copy(outputPointer, outputBytes, 0, outputLength);
        return outputBytes;
    }

    private PngQuantDelegate GetPngQuantDelegate()
    {
        lock (pngCompressorLock)
        {
            if (pngQuantDelegate != null) return pngQuantDelegate;
            string libraryPath = Path.Combine(appFilesDirectory, "native", "pngcompress-lib.dll");
            if (!File.Exists(libraryPath))
            {
                throw new FileNotFoundException("Native PNG compressor DLL is missing.", libraryPath);
            }
            pngCompressorLibraryHandle = NativeLibrary.Load(libraryPath);
            IntPtr export = NativeLibrary.GetExport(pngCompressorLibraryHandle, "pngquant");
            pngQuantDelegate = Marshal.GetDelegateForFunctionPointer<PngQuantDelegate>(export);
            return pngQuantDelegate;
        }
    }

    private static byte[] BitmapToRgbaBytes(Bitmap bitmap)
    {
        int width = bitmap.Width;
        int height = bitmap.Height;
        Rectangle rect = new(0, 0, width, height);
        BitmapData data = bitmap.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            int rowBytes = Math.Abs(stride);
            byte[] row = new byte[rowBytes];
            byte[] rgba = new byte[width * height * 4];
            for (int y = 0; y < height; y++)
            {
                Marshal.Copy(IntPtr.Add(data.Scan0, y * stride), row, 0, rowBytes);
                int outputOffset = y * width * 4;
                for (int x = 0; x < width; x++)
                {
                    int inputOffset = x * 4;
                    rgba[outputOffset++] = row[inputOffset + 2];
                    rgba[outputOffset++] = row[inputOffset + 1];
                    rgba[outputOffset++] = row[inputOffset];
                    rgba[outputOffset++] = row[inputOffset + 3];
                }
            }
            return rgba;
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    private void BeginBinaryFileWrite(string requestId, JsonElement root)
    {
        string directory = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "directory").Trim());
        if (string.IsNullOrWhiteSpace(directory) || !Path.IsPathFullyQualified(directory))
        {
            throw new InvalidOperationException("Please enter a full save directory path.");
        }

        string fullDirectory = Path.GetFullPath(directory);
        Directory.CreateDirectory(fullDirectory);

        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "KaguyaBinary_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".bin";
        }

        string outputPath = GetUniqueFilePath(Path.Combine(fullDirectory, filename));
        string sessionId = Guid.NewGuid().ToString("N");
        FileStream stream = new(outputPath, FileMode.CreateNew, FileAccess.Write, FileShare.Read, 1024 * 1024, FileOptions.SequentialScan);
        BinaryWriteSession session = new()
        {
            Id = sessionId,
            Path = outputPath,
            CacheKind = ReadJsonString(root, "cacheKind"),
            Stream = stream
        };
        lock (binaryWriteSessionsLock)
        {
            binaryWriteSessions[sessionId] = session;
        }
        SendNativeSuccess(requestId, new { sessionId, path = outputPath });
    }

    private BinaryWriteSession GetBinaryWriteSession(string sessionId)
    {
        if (string.IsNullOrWhiteSpace(sessionId)) throw new InvalidOperationException("Binary write session is missing.");
        lock (binaryWriteSessionsLock)
        {
            if (binaryWriteSessions.TryGetValue(sessionId, out BinaryWriteSession? session)) return session;
        }
        throw new InvalidOperationException("Binary write session is not available.");
    }

    private void AppendBinaryFileChunk(string requestId, JsonElement root)
    {
        BinaryWriteSession session = GetBinaryWriteSession(ReadJsonString(root, "sessionId"));
        string dataBase64 = ReadJsonString(root, "dataBase64");
        if (string.IsNullOrWhiteSpace(dataBase64))
        {
            SendNativeSuccess(requestId, new { sessionId = session.Id, session.BytesWritten });
            return;
        }
        int commaIndex = dataBase64.IndexOf(',');
        if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];
        byte[] bytes = Convert.FromBase64String(dataBase64);
        session.Stream.Write(bytes, 0, bytes.Length);
        session.BytesWritten += bytes.Length;
        SendNativeSuccess(requestId, new { sessionId = session.Id, session.BytesWritten });
    }


    private static void SafeReplaceFile(string sourcePath, string targetPath)
    {
        WorkspaceFileCommit.Replace(sourcePath, targetPath);
    }

    private void EndBinaryFileWrite(string requestId, JsonElement root)
    {
        string sessionId = ReadJsonString(root, "sessionId");
        BinaryWriteSession session = GetBinaryWriteSession(sessionId);
        session.Stream.Flush(true);
        long bytesWritten = session.BytesWritten;
        string path = session.Path;
        string finalPath = session.FinalPath;
        bool replaceOnEnd = session.ReplaceOnEnd && !string.IsNullOrWhiteSpace(finalPath);
        session.Dispose();
        if (replaceOnEnd && !string.Equals(path, finalPath, StringComparison.OrdinalIgnoreCase))
        {
            string? finalDirectory = Path.GetDirectoryName(finalPath);
            if (!string.IsNullOrWhiteSpace(finalDirectory))
            {
                Directory.CreateDirectory(finalDirectory);
            }
            WorkspaceFileCommit.Replace(path, finalPath, session.ExpectedVersion);
            path = finalPath;
        }
        lock (binaryWriteSessionsLock)
        {
            binaryWriteSessions.Remove(sessionId);
        }
        if (ManagedImageCache.IsCacheKind(session.CacheKind))
            ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), path, session.CacheKind);
        SendNativeSuccess(requestId, new { path, name = Path.GetFileName(path), bytesWritten });
    }

    private void AbortBinaryFileWrite(string requestId, JsonElement root)
    {
        string sessionId = ReadJsonString(root, "sessionId");
        BinaryWriteSession? session = null;
        lock (binaryWriteSessionsLock)
        {
            if (!string.IsNullOrWhiteSpace(sessionId) && binaryWriteSessions.TryGetValue(sessionId, out session))
            {
                binaryWriteSessions.Remove(sessionId);
            }
        }
        if (session != null)
        {
            string path = session.Path;
            session.Dispose();
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }
        SendNativeSuccess(requestId, new { aborted = true });
    }

    private void CreatePhotoshopImportDirectoryRequest(string requestId, JsonElement root)
    {
        string cacheDirectory = ResolvePhotoshopCacheDirectory(ReadJsonString(root, "cacheDirectory"));
        string importDirectory = CreatePhotoshopImportDirectory(cacheDirectory);
        SendNativeSuccess(requestId, new { cacheDirectory, importDirectory });
    }

    private void BeginWorkspaceFileWrite(string requestId, JsonElement root)
    {
        string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
        string expectedVersion = ReadJsonString(root, "expectedVersion");
        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "KaguyaCanvas_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".kagyv";
        }
        if (!string.Equals(Path.GetExtension(filename), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            filename = Path.ChangeExtension(filename, ".kagyv");
        }

        if (string.IsNullOrWhiteSpace(targetPath))
        {
            using SaveFileDialog dialog = new()
            {
                Title = "\u4fdd\u5b58\u753b\u5e03",
                Filter = "Kagyv Canvas (*.kagyv;*.kagy)|*.kagyv;*.kagy|All Files (*.*)|*.*",
                FileName = filename,
                AddExtension = true,
                DefaultExt = "kagyv",
                OverwritePrompt = true
            };

            if (dialog.ShowDialog(this) != DialogResult.OK)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            targetPath = dialog.FileName;
            expectedVersion = WorkspaceFileCommit.Version(targetPath);
        }
        if (string.IsNullOrEmpty(expectedVersion) || ReadJsonBool(root, "copyOnly", false)) expectedVersion = "missing";

        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            throw new IOException("请另存为扩展名为 .kagyv 的新文件。");
        }
        string? directory = Path.GetDirectoryName(fullPath);
        if (string.IsNullOrWhiteSpace(directory))
        {
            throw new InvalidOperationException("Invalid save path.");
        }
        Directory.CreateDirectory(directory);

        string sessionId = Guid.NewGuid().ToString("N");
        string tempPath = fullPath + "." + sessionId + ".tmp";
        FileStream stream = new(tempPath, FileMode.Create, FileAccess.Write, FileShare.Read, 1024 * 1024, FileOptions.SequentialScan);
        BinaryWriteSession session = new()
        {
            Id = sessionId,
            Path = tempPath,
            FinalPath = fullPath,
            ReplaceOnEnd = true,
            ExpectedVersion = expectedVersion,
            Stream = stream
        };
        lock (binaryWriteSessionsLock)
        {
            binaryWriteSessions[sessionId] = session;
        }
        SendNativeSuccess(requestId, new { sessionId, path = fullPath, name = Path.GetFileName(fullPath) });
    }

    private void SaveWorkspaceFile(string requestId, JsonElement root)
    {
        string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
        string expectedVersion = ReadJsonString(root, "expectedVersion");
        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "KaguyaCanvas_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".kagyv";
        }
        if (!string.Equals(Path.GetExtension(filename), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            filename = Path.ChangeExtension(filename, ".kagyv");
        }

        if (string.IsNullOrWhiteSpace(targetPath))
        {
            using SaveFileDialog dialog = new()
            {
                Title = "\u4fdd\u5b58\u753b\u5e03",
                Filter = "Kagyv Canvas (*.kagyv;*.kagy)|*.kagyv;*.kagy|All Files (*.*)|*.*",
                FileName = filename,
                AddExtension = true,
                DefaultExt = "kagyv",
                OverwritePrompt = true
            };

            if (dialog.ShowDialog(this) != DialogResult.OK)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            targetPath = dialog.FileName;
            expectedVersion = WorkspaceFileCommit.Version(targetPath);
        }
        if (string.IsNullOrEmpty(expectedVersion) || ReadJsonBool(root, "copyOnly", false)) expectedVersion = "missing";

        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            throw new IOException("请另存为扩展名为 .kagyv 的新文件。");
        }
        string? directory = Path.GetDirectoryName(fullPath);
        if (string.IsNullOrWhiteSpace(directory))
        {
            throw new InvalidOperationException("Invalid save path.");
        }
        Directory.CreateDirectory(directory);

        string dataBase64 = ReadJsonString(root, "dataBase64");
        int commaIndex = dataBase64.IndexOf(',');
        if (commaIndex >= 0)
        {
            dataBase64 = dataBase64[(commaIndex + 1)..];
        }
        byte[] bytes = Convert.FromBase64String(dataBase64);
        string tempPath = fullPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(tempPath, bytes);
            WorkspaceFileCommit.Replace(tempPath, fullPath, expectedVersion);
        }
        catch
        {
            try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
            throw;
        }
        SendNativeSuccess(requestId, new { path = fullPath, name = Path.GetFileName(fullPath) });
    }

    private void StageLocalImageFile(string requestId, JsonElement root)
    {
        string sourcePath = NormalizeFilePath(ReadJsonString(root, "sourcePath"));
        if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
        {
            throw new FileNotFoundException("Source image file not found: " + sourcePath, sourcePath);
        }

        string hintFilename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(hintFilename))
        {
            hintFilename = Path.GetFileName(sourcePath);
        }

        string stagingDir = Path.Combine(GetConfiguredTempDirectory(), "staging");
        Directory.CreateDirectory(stagingDir);

        string ext = Path.GetExtension(hintFilename);
        if (string.IsNullOrWhiteSpace(ext)) ext = Path.GetExtension(sourcePath);
        if (string.IsNullOrWhiteSpace(ext)) ext = ".png";

        string uniqueName = Path.GetFileNameWithoutExtension(hintFilename) + "_" + Guid.NewGuid().ToString("N")[..8] + ext;
        string targetPath = Path.Combine(stagingDir, uniqueName);

        File.Copy(sourcePath, targetPath, false);
        File.SetLastWriteTimeUtc(targetPath, DateTime.UtcNow);
        ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), targetPath, "staging");

        FileInfo info = new(targetPath);
        string mime = ext.ToLowerInvariant() switch
        {
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".bmp" => "image/bmp",
            ".avif" => "image/avif",
            _ => "image/png"
        };

        SendNativeSuccess(requestId, new
        {
            ok = true,
            stagedPath = targetPath,
            name = Path.GetFileName(targetPath),
            size = info.Length,
            mimeType = mime
        });
    }

    private static string CopyToAvailablePath(string source, string target, bool overwrite)
    {
        // A second writer may claim the path after name selection. Let the file system decide.
        for (int attempt = 0; ; attempt++)
        {
            string path = overwrite ? target : GetUniqueFilePath(target);
            try
            {
                File.Copy(source, path, overwrite);
                return path;
            }
            catch (IOException ex) when (!overwrite && attempt < 8 && (ex.HResult & 0xffff) is 80 or 183)
            {
                // ERROR_FILE_EXISTS / ERROR_ALREADY_EXISTS. Recheck the original name and its suffixes.
            }
        }
    }

    private void CopyLocalFile(string requestId, JsonElement root)
    {
        string sourcePath = NormalizeFilePath(ReadJsonString(root, "sourcePath"));
        if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
        {
            throw new FileNotFoundException("Source file not found: " + sourcePath, sourcePath);
        }

        string directory = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "targetDirectory").Trim());
        string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "targetPath").Trim());
        bool overwrite = ReadJsonBool(root, "overwrite", true);

        string finalDestination;
        if (!string.IsNullOrWhiteSpace(targetPath))
        {
            finalDestination = NormalizeFilePath(targetPath);
            string? dir = Path.GetDirectoryName(finalDestination);
            if (!string.IsNullOrWhiteSpace(dir)) Directory.CreateDirectory(dir);
        }
        else if (!string.IsNullOrWhiteSpace(directory))
        {
            Directory.CreateDirectory(directory);
            string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
            if (string.IsNullOrWhiteSpace(filename))
            {
                filename = Path.GetFileName(sourcePath);
            }
            if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
            {
                filename += Path.GetExtension(sourcePath);
            }
            finalDestination = Path.Combine(directory, filename);
        }
        else
        {
            throw new InvalidOperationException("Please specify targetDirectory or targetPath.");
        }

        finalDestination = CopyToAvailablePath(sourcePath, finalDestination, overwrite);
        FileInfo info = new(finalDestination);
        SendNativeSuccess(requestId, new
        {
            ok = true,
            path = finalDestination,
            name = Path.GetFileName(finalDestination),
            size = info.Length
        });
    }

    private void BatchCopyLocalFiles(string requestId, JsonElement root)
    {
        string defaultDir = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "targetDirectory").Trim());
        bool defaultOverwrite = ReadJsonBool(root, "overwrite", true);
        var results = new List<object>();
        int copied = 0;
        int failed = 0;

        if (root.TryGetProperty("tasks", out JsonElement tasksProp) && tasksProp.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement task in tasksProp.EnumerateArray())
            {
                try
                {
                    string sourcePath = NormalizeFilePath(ReadJsonString(task, "sourcePath"));
                    if (string.IsNullOrWhiteSpace(sourcePath) || !File.Exists(sourcePath))
                    {
                        results.Add(new { ok = false, error = "Source not found: " + sourcePath });
                        failed++;
                        continue;
                    }

                    string taskDir = Environment.ExpandEnvironmentVariables(ReadJsonString(task, "targetDirectory").Trim());
                    string dir = !string.IsNullOrWhiteSpace(taskDir) ? taskDir : defaultDir;
                    string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(task, "targetPath").Trim());
                    bool overwrite = ReadJsonBool(task, "overwrite", defaultOverwrite);

                    string finalDestination;
                    if (!string.IsNullOrWhiteSpace(targetPath))
                    {
                        finalDestination = NormalizeFilePath(targetPath);
                        string? d = Path.GetDirectoryName(finalDestination);
                        if (!string.IsNullOrWhiteSpace(d)) Directory.CreateDirectory(d);
                    }
                    else if (!string.IsNullOrWhiteSpace(dir))
                    {
                        Directory.CreateDirectory(dir);
                        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(task, "filename")));
                        if (string.IsNullOrWhiteSpace(filename))
                        {
                            filename = Path.GetFileName(sourcePath);
                        }
                        if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
                        {
                            filename += Path.GetExtension(sourcePath);
                        }
                        finalDestination = Path.Combine(dir, filename);
                    }
                    else
                    {
                        results.Add(new { ok = false, error = "Target directory is missing" });
                        failed++;
                        continue;
                    }

                    finalDestination = CopyToAvailablePath(sourcePath, finalDestination, overwrite);
                    FileInfo info = new(finalDestination);
                    results.Add(new
                    {
                        ok = true,
                        sourcePath,
                        path = finalDestination,
                        name = Path.GetFileName(finalDestination),
                        size = info.Length
                    });
                    copied++;
                }
                catch (Exception ex)
                {
                    results.Add(new { ok = false, error = ex.Message });
                    failed++;
                }
            }
        }

        SendNativeSuccess(requestId, new
        {
            ok = true,
            copied,
            failed,
            results
        });
    }

    private void CopyFilesToClipboard(string requestId, JsonElement root)
    {
        try
        {
            var fileList = new System.Collections.Specialized.StringCollection();
            if (root.TryGetProperty("paths", out JsonElement pathsProp) && pathsProp.ValueKind == JsonValueKind.Array)
            {
                foreach (JsonElement item in pathsProp.EnumerateArray())
                {
                    string p = NormalizeFilePath(item.GetString() ?? string.Empty);
                    if (!string.IsNullOrWhiteSpace(p) && File.Exists(p) && !fileList.Contains(p))
                    {
                        fileList.Add(p);
                    }
                }
            }

            if (fileList.Count == 0)
            {
                SendNativeError(requestId, "No valid local image files found for clipboard.");
                return;
            }

            string customBitmapPath = NormalizeFilePath(ReadJsonString(root, "bitmapPath"));
            string? clipError = null;

            Invoke(new Action(() =>
            {
                try
                {
                    var dataObj = new System.Windows.Forms.DataObject();
                    dataObj.SetFileDropList(fileList);

                    if (fileList.Count == 1)
                    {
                        try
                        {
                            string bmpSource = (!string.IsNullOrWhiteSpace(customBitmapPath) && File.Exists(customBitmapPath))
                                ? customBitmapPath
                                : fileList[0]!;
                            using var fs = new FileStream(bmpSource, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                            using var origBmp = new System.Drawing.Bitmap(fs);
                            var copyBmp = new System.Drawing.Bitmap(origBmp);
                            dataObj.SetImage(copyBmp);
                        }
                        catch { }
                    }

                    System.Windows.Forms.Clipboard.SetDataObject(dataObj, true, 5, 50);
                }
                catch (Exception clipEx)
                {
                    clipError = clipEx.Message;
                }
            }));

            if (!string.IsNullOrEmpty(clipError))
            {
                SendNativeError(requestId, "Clipboard write failed: " + clipError);
                return;
            }

            SendNativeSuccess(requestId, new
            {
                ok = true,
                count = fileList.Count
            });
        }
        catch (Exception ex)
        {
            SendNativeError(requestId, ex.Message);
        }
    }

    private async Task GetClipboardImageFilesAsync(string requestId)
    {
        try
        {
            int[] retryDelaysMs = { 0, 60, 100, 150, 220, 320 };
            var results = new List<object>();
            bool sawLocked = false;
            bool sawImageHint = false;
            string lastFormats = string.Empty;

            for (int attemptIndex = 0; attemptIndex < retryDelaysMs.Length; attemptIndex++)
            {
                if (IsDisposed || Disposing) return;

                int delay = retryDelaysMs[attemptIndex];
                if (delay > 0)
                {
                    await Task.Delay(delay);
                    if (IsDisposed || Disposing) return;
                }

                ClipboardReadAttempt? attempt = null;
                try
                {
                    Invoke(new Action(() =>
                    {
                        attempt = ClipboardImageReader.CaptureOnStaThread(FolderImageExtensions);
                    }));
                }
                catch
                {
                    sawLocked = true;
                    sawImageHint = true;
                    continue;
                }

                if (attempt == null)
                {
                    sawLocked = true;
                    sawImageHint = true;
                    continue;
                }

                lastFormats = attempt.FormatSummary;
                if (attempt.OpenFailed) sawLocked = true;
                if (attempt.HasImageHint) sawImageHint = true;

                if (attempt.ImageFilePaths.Count > 0)
                {
                    foreach (string rawPath in attempt.ImageFilePaths)
                    {
                        try
                        {
                            string p = NormalizeFilePath(rawPath);
                            if (string.IsNullOrWhiteSpace(p) || !File.Exists(p)) continue;
                            FileInfo fi = new(p);
                            results.Add(new
                            {
                                path = p,
                                name = fi.Name,
                                size = fi.Length
                            });
                        }
                        catch { }
                    }
                    if (results.Count > 0)
                    {
                        SendNativeSuccess(requestId, new
                        {
                            ok = true,
                            files = results,
                            source = "files",
                            hasImageHint = true,
                            errorReason = "",
                            formats = lastFormats
                        });
                        return;
                    }
                }

                if (attempt.RawPngBytes != null || attempt.RawDibBytes != null)
                {
                    byte[]? pngBytes = await Task.Run(() =>
                    {
                        if (attempt.RawPngBytes != null && ClipboardImageReader.IsValidPng(attempt.RawPngBytes))
                        {
                            return attempt.RawPngBytes;
                        }
                        if (attempt.RawDibBytes != null && ClipboardImageReader.TryConvertDibToPng(attempt.RawDibBytes, out byte[]? converted))
                        {
                            return converted;
                        }
                        return null;
                    });

                    if (pngBytes == null)
                    {
                        byte[]? gdiPng = null;
                        bool gdiBusy = false;
                        try
                        {
                            Invoke(new Action(() =>
                            {
                                ClipboardImageReader.TryCaptureGdiBitmapPngOnSta(out gdiPng, out gdiBusy);
                            }));
                        }
                        catch
                        {
                            gdiBusy = true;
                        }
                        if (gdiBusy) sawLocked = true;
                        pngBytes = gdiPng;
                    }

                    if (pngBytes != null && pngBytes.Length > 0)
                    {
                        string configuredTempDir = GetConfiguredTempDirectory();
                        string stagingDir = Path.Combine(configuredTempDir, "staging");
                        Directory.CreateDirectory(stagingDir);
                        string fileName = "clipboard_paste_" + DateTime.Now.ToString("yyyyMMdd_HHmmss_fff") + "_" + Guid.NewGuid().ToString("N")[..8] + ".png";
                        string targetPath = Path.Combine(stagingDir, fileName);
                        await File.WriteAllBytesAsync(targetPath, pngBytes);
                        ManagedImageCache.Record(mainDataDirectory, configuredTempDir, targetPath, "clipboard");

                        FileInfo fi = new(targetPath);
                        results.Add(new
                        {
                            path = targetPath,
                            name = fi.Name,
                            size = fi.Length
                        });

                        SendNativeSuccess(requestId, new
                        {
                            ok = true,
                            files = results,
                            source = "bitmap",
                            hasImageHint = true,
                            errorReason = "",
                            formats = lastFormats
                        });
                        return;
                    }
                }

                if (!attempt.OpenFailed && !attempt.HasImageHint)
                {
                    SendNativeSuccess(requestId, new
                    {
                        ok = true,
                        files = results,
                        source = "none",
                        hasImageHint = false,
                        errorReason = "",
                        formats = lastFormats
                    });
                    return;
                }
            }

            SendNativeSuccess(requestId, new
            {
                ok = true,
                files = results,
                source = "none",
                hasImageHint = sawImageHint,
                errorReason = sawLocked ? "locked" : (sawImageHint ? "decode-failed" : ""),
                formats = lastFormats
            });
        }
        catch (Exception ex)
        {
            SendNativeError(requestId, ex.Message);
        }
    }


    private string ChooseWorkspaceArchiveTarget(string requestId, JsonElement root)
    {
        string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(root, "filename")));
        if (string.IsNullOrWhiteSpace(filename))
        {
            filename = "KaguyaCanvas_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".kagyv";
        }
        if (!string.Equals(Path.GetExtension(filename), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            filename = Path.ChangeExtension(filename, ".kagyv");
        }

        using SaveFileDialog dialog = new()
        {
            Title = "\u4fdd\u5b58\u753b\u5e03",
            Filter = "Kagyv Canvas (*.kagyv;*.kagy)|*.kagyv;*.kagy|All Files (*.*)|*.*",
            FileName = filename,
            AddExtension = true,
            DefaultExt = "kagyv",
            OverwritePrompt = true
        };

        if (dialog.ShowDialog(this) != DialogResult.OK)
        {
            SendNativeError(requestId, "cancelled");
            return string.Empty;
        }
        return dialog.FileName;
    }

    private void ListFolderImages(string requestId, JsonElement root)
    {
        string directory = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "directory").Trim());
        if (string.IsNullOrWhiteSpace(directory) || !Path.IsPathFullyQualified(directory))
        {
            throw new InvalidOperationException("Please enter a full folder path.");
        }

        string fullDirectory = Path.GetFullPath(directory);
        if (!Directory.Exists(fullDirectory))
        {
            throw new DirectoryNotFoundException("Folder does not exist: " + fullDirectory);
        }

        bool recursive = ReadJsonBool(root, "recursive", false);
        EnumerationOptions options = new()
        {
            RecurseSubdirectories = recursive,
            IgnoreInaccessible = true,
            ReturnSpecialDirectories = false,
            AttributesToSkip = FileAttributes.System | FileAttributes.ReparsePoint
        };

        List<object> files = new();
        int skipped = 0;
        foreach (string filePath in Directory.EnumerateFiles(fullDirectory, "*", options)
            .Where(path => FolderImageExtensions.Contains(Path.GetExtension(path)))
            .OrderBy(path => path, StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                FileInfo info = new(filePath);
                files.Add(new
                {
                    name = Path.GetFileName(filePath),
                    path = filePath,
                    relativePath = Path.GetRelativePath(fullDirectory, filePath),
                    mimeType = GetImageMimeType(filePath),
                    size = info.Length
                });
            }
            catch
            {
                skipped++;
            }
        }

        SendNativeSuccess(requestId, new { files, skipped });
    }

    private void ReadFolderImage(string requestId, JsonElement root)
    {
        string filePath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
        if (string.IsNullOrWhiteSpace(filePath) || !Path.IsPathFullyQualified(filePath))
        {
            throw new InvalidOperationException("Please enter a full image path.");
        }

        string fullPath = Path.GetFullPath(filePath);
        if (!File.Exists(fullPath))
        {
            throw new FileNotFoundException("Image file does not exist: " + fullPath);
        }
        if (!FolderImageExtensions.Contains(Path.GetExtension(fullPath)))
        {
            throw new InvalidOperationException("Unsupported folder image type.");
        }

        byte[] bytes = File.ReadAllBytes(fullPath);
        SendNativeSuccess(requestId, new
        {
            name = Path.GetFileName(fullPath),
            path = fullPath,
            mimeType = GetImageMimeType(fullPath),
            dataBase64 = Convert.ToBase64String(bytes)
        });
    }


    private async Task SendHttpRequestAsync(string requestId, JsonElement root)
    {
        string url = ReadJsonString(root, "url").Trim();
        if (!Uri.TryCreate(url, UriKind.Absolute, out Uri? uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new InvalidOperationException("Invalid HTTP request URL.");
        }

        string methodText = ReadJsonString(root, "method").Trim();
        if (string.IsNullOrWhiteSpace(methodText))
        {
            methodText = "GET";
        }

        using HttpRequestMessage request = new(new HttpMethod(methodText.ToUpperInvariant()), uri);
        string body = ReadJsonString(root, "body");
        string contentType = string.Empty;
        List<KeyValuePair<string, string>> contentHeaders = new();

        if (root.TryGetProperty("headers", out JsonElement headers) && headers.ValueKind == JsonValueKind.Object)
        {
            foreach (JsonProperty header in headers.EnumerateObject())
            {
                string headerName = header.Name;
                string headerValue = header.Value.ValueKind == JsonValueKind.String
                    ? header.Value.GetString() ?? string.Empty
                    : header.Value.ToString();
                if (string.IsNullOrWhiteSpace(headerName) || string.IsNullOrEmpty(headerValue))
                {
                    continue;
                }

                if (headerName.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
                {
                    contentType = headerValue;
                    continue;
                }

                if (!request.Headers.TryAddWithoutValidation(headerName, headerValue))
                {
                    contentHeaders.Add(new KeyValuePair<string, string>(headerName, headerValue));
                }
            }
        }

        if (!string.IsNullOrEmpty(body) && request.Method != HttpMethod.Get && request.Method != HttpMethod.Head)
        {
            request.Content = new StringContent(body, Encoding.UTF8);
            request.Content.Headers.Remove("Content-Type");
            if (!string.IsNullOrWhiteSpace(contentType))
            {
                request.Content.Headers.TryAddWithoutValidation("Content-Type", contentType);
            }

            foreach (KeyValuePair<string, string> header in contentHeaders)
            {
                if (!header.Key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                {
                    request.Content.Headers.TryAddWithoutValidation(header.Key, header.Value);
                }
            }
        }

        int timeoutMs = Math.Clamp(ReadJsonInt(root, "timeoutMs", 1000000), 1000, 3600000);
        try
        {
            using CancellationTokenSource cts = new(TimeSpan.FromMilliseconds(timeoutMs));
            using HttpResponseMessage response = await HttpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                cts.Token).ConfigureAwait(false);
            byte[] bytes = await response.Content.ReadAsByteArrayAsync(cts.Token).ConfigureAwait(false);

            Dictionary<string, string> responseHeaders = new(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, IEnumerable<string>> header in response.Headers)
            {
                responseHeaders[header.Key] = string.Join(", ", header.Value);
            }
            foreach (KeyValuePair<string, IEnumerable<string>> header in response.Content.Headers)
            {
                responseHeaders[header.Key] = string.Join(", ", header.Value);
            }

            string mediaType = response.Content.Headers.ContentType?.MediaType ?? string.Empty;
            string fullContentType = response.Content.Headers.ContentType?.ToString() ?? string.Empty;
            bool isText = IsTextResponse(mediaType, fullContentType);
            SendNativeSuccess(requestId, new
            {
                status = (int)response.StatusCode,
                ok = response.IsSuccessStatusCode,
                headers = responseHeaders,
                bodyText = isText ? Encoding.UTF8.GetString(bytes) : string.Empty,
                bodyBase64 = isText ? string.Empty : Convert.ToBase64String(bytes)
            });
        }
        catch (TaskCanceledException ex)
        {
            throw new TimeoutException($"Native HTTP request timed out after {Math.Round(timeoutMs / 1000.0)} seconds", ex);
        }
    }


    private static string SanitizeFileName(string filename)
    {
        foreach (char invalidChar in Path.GetInvalidFileNameChars())
        {
            filename = filename.Replace(invalidChar, '_');
        }
        return filename.Trim();
    }

    private static string GetImageMimeType(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".bmp" => "image/bmp",
            ".avif" => "image/avif",
            _ => "image/png"
        };
    }

    private static string GetImageExtensionFromMime(string mimeType)
    {
        string value = (mimeType ?? string.Empty).ToLowerInvariant();
        if (value.Contains("jpeg") || value.Contains("jpg")) return ".jpg";
        if (value.Contains("webp")) return ".webp";
        if (value.Contains("gif")) return ".gif";
        if (value.Contains("bmp")) return ".bmp";
        if (value.Contains("avif")) return ".avif";
        return ".png";
    }

    private static string EscapeJsxLiteral(string value)
    {
        return (value ?? string.Empty)
            .Replace("\\", "\\\\")
            .Replace("\"", "\\\"")
            .Replace("\r", "\\r")
            .Replace("\n", "\\n");
    }

    private static string GetUniqueFilePath(string path)
    {
        if (!File.Exists(path)) return path;

        string? directory = Path.GetDirectoryName(path);
        string name = Path.GetFileNameWithoutExtension(path);
        string extension = Path.GetExtension(path);
        int index = 1;
        string candidate;
        do
        {
            candidate = Path.Combine(directory ?? string.Empty, $"{name}_{index}{extension}");
            index++;
        }
        while (File.Exists(candidate));

        return candidate;
    }

    private static string ReadJsonString(JsonElement root, string propertyName)
    {
        if (!root.TryGetProperty(propertyName, out JsonElement value))
        {
            return string.Empty;
        }
        return value.ValueKind == JsonValueKind.String ? value.GetString() ?? string.Empty : value.ToString();
    }

    private static bool ReadJsonBool(JsonElement root, string propertyName, bool fallback)
    {
        if (!root.TryGetProperty(propertyName, out JsonElement value))
        {
            return fallback;
        }

        if (value.ValueKind == JsonValueKind.True) return true;
        if (value.ValueKind == JsonValueKind.False) return false;
        if (value.ValueKind == JsonValueKind.String && bool.TryParse(value.GetString(), out bool parsed)) return parsed;
        return fallback;
    }

    private static long ReadJsonLong(JsonElement root, string propertyName, long fallback)
    {
        if (!root.TryGetProperty(propertyName, out JsonElement value))
        {
            return fallback;
        }

        if (value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out long number))
        {
            return number;
        }

        return long.TryParse(ReadJsonString(root, propertyName), out long parsed) ? parsed : fallback;
    }

    private static int ReadJsonInt(JsonElement root, string propertyName, int fallback)
    {
        if (!root.TryGetProperty(propertyName, out JsonElement value))
        {
            return fallback;
        }

        if (value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out int number))
        {
            return number;
        }

        return int.TryParse(ReadJsonString(root, propertyName), out int parsed) ? parsed : fallback;
    }

    private static bool IsTextResponse(string mediaType, string contentType)
    {
        string value = ((mediaType ?? string.Empty) + ";" + (contentType ?? string.Empty)).ToLowerInvariant();
        return value.StartsWith("text/") ||
            value.Contains("json") ||
            value.Contains("xml") ||
            value.Contains("javascript") ||
            value.Contains("event-stream");
    }

    private void SendNativeSuccess(string requestId, object payload)
    {
        SendNativeResponse(requestId, true, payload, string.Empty);
    }

    private void SendNativeError(string requestId, string error)
    {
        SendNativeResponse(requestId, false, null, error);
    }

    private void SendNativeEvent(string eventName, object? payload)
    {
        try
        {
            string json = JsonSerializer.Serialize(new
            {
                type = "nativeEvent",
                eventName,
                payload
            });
            if (InvokeRequired)
            {
                BeginInvoke(() =>
                {
                    try { if (webView?.CoreWebView2 != null) webView.CoreWebView2.PostWebMessageAsJson(json); } catch {}
                });
            }
            else
            {
                if (webView?.CoreWebView2 != null) webView.CoreWebView2.PostWebMessageAsJson(json);
            }
        }
        catch {}
    }

    private void SendNativeResponse(string requestId, bool ok, object? payload, string error)
    {
        if (string.IsNullOrWhiteSpace(requestId))
        {
            return;
        }

        try
        {
            string json = JsonSerializer.Serialize(new
            {
                type = "nativeResponse",
                requestId,
                ok,
                payload,
                error
            });
            if (InvokeRequired)
            {
                BeginInvoke(() =>
                {
                    try { if (webView?.CoreWebView2 != null) webView.CoreWebView2.PostWebMessageAsJson(json); } catch {}
                });
            }
            else
            {
                if (webView?.CoreWebView2 != null) webView.CoreWebView2.PostWebMessageAsJson(json);
            }
        }
        catch {}
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            try { pipeListenerCancellation?.Cancel(); } catch { }
            localAgentJobs.CancelAll();
            try { pipeListenerCancellation?.Dispose(); } catch { }
            try { trayFlashTimer.Stop(); } catch { }
            try { trayFlashTimer.Dispose(); } catch { }
            try { emptyTrayIcon?.Dispose(); } catch { }
            emptyTrayIcon = null;
            try { trayContextMenu.Dispose(); } catch { }
            try { notifyIcon.Visible = false; } catch { }
            try { notifyIcon.Dispose(); } catch { }
            if (pngCompressorLibraryHandle != IntPtr.Zero)
            {
                try { NativeLibrary.Free(pngCompressorLibraryHandle); } catch { }
                pngCompressorLibraryHandle = IntPtr.Zero;
                pngQuantDelegate = null;
            }
            if (_httpProxyServer != null)
            {
                try { _httpProxyServer.Stop(); } catch { }
                try { _httpProxyServer.Close(); } catch { }
                _httpProxyServer = null;
            }
            if (_httpServer != null)
            {
                try { _httpServer.Stop(); } catch { }
                try { _httpServer.Close(); } catch { }
                _httpServer = null;
            }
            try { webView.Dispose(); } catch { }
            _secondaryProfile?.Dispose();
            if (!(updateClose && closeConfirmed)) _instanceLockStream?.Dispose();
        }
        base.Dispose(disposing);
    }
}

internal sealed class GoogleTokenState
{
    public string UserEmail { get; set; } = string.Empty;
    public string AutoBackupAccount { get; set; } = string.Empty;
    public string RefreshTokenProtected { get; set; } = string.Empty;
    public string AccessTokenProtected { get; set; } = string.Empty;
    public long ExpiresAtUnixMs { get; set; }
    public string FileId { get; set; } = string.Empty;
    public long LastSyncUnixMs { get; set; }
}

internal static class AssetExtractor
{
    private static string GetAppResourceVersion(Assembly assembly)
    {
        string baseVersion = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
            ?? assembly.GetName().Version?.ToString()
            ?? "unknown";
        string[] appResources = assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith("app/", StringComparison.OrdinalIgnoreCase))
            .OrderBy(name => name, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        using IncrementalHash hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        foreach (string resourceName in appResources)
        {
            byte[] nameBytes = Encoding.UTF8.GetBytes(resourceName);
            hasher.AppendData(nameBytes);
            hasher.AppendData(new byte[] { 0 });

            using Stream input = assembly.GetManifestResourceStream(resourceName)
                ?? throw new InvalidOperationException("Missing embedded asset: " + resourceName);
            byte[] buffer = new byte[81920];
            int read;
            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
            {
                hasher.AppendData(buffer, 0, read);
            }
            hasher.AppendData(new byte[] { 0 });
        }

        string resourceHash = Convert.ToHexString(hasher.GetHashAndReset()).ToLowerInvariant()[..16];
        return baseVersion + "+assets." + resourceHash;
    }

    private static string GetAssetDirectoryName(string assetVersion)
    {
        byte[] hash = SHA256.HashData(Encoding.UTF8.GetBytes(assetVersion));
        return "assets-" + Convert.ToHexString(hash).ToLowerInvariant()[..16];
    }

    public static string Extract()
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        string version = GetAppResourceVersion(assembly);
        return ProgramCache.Extract(CanvasForm.GetConfiguredTempDirectory(), GetAssetDirectoryName(version), version, assembly);
    }
}
'@

$programSource | Set-Content -LiteralPath $ProgramFile -Encoding UTF8

# 只复制清单内的宿主源码。构建变量仅写入本次编译目录。
$HostSourceNames = @('WorkspaceFileCommit.cs', 'ManagedImageCache.cs', 'ClipboardImage.cs', 'Directories.cs', 'WorkspaceArchive.cs', 'Photoshop.cs', 'GoogleDrive.cs', 'McpBridge.cs', 'ComfyRelayBridge.cs', 'VersionStore.cs', 'DesktopLaunch.cs', 'UpdateFeed.cs', 'DesktopUpdates.cs', 'UpdateBridge.cs', 'ManagedFiles.cs', 'ResourceCache.cs', 'CacheBridge.cs', 'Maintenance.cs', 'LocalAgent.cs', 'ChatAgentClient.cs', 'AgentDrawing.cs', 'LovartClient.cs')
foreach ($name in $HostSourceNames) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host' $name) -Destination $BuildSessionRoot
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'update/Launcher.cs') -Destination $BuildSessionRoot
$updateBuild = & (Join-Path $PSScriptRoot 'update/Build.ps1') -Session $BuildSessionRoot -Version $CanvasVersion -Runtime $Runtime -Official:$OfficialUpdate
@"
namespace KaguyaCanvasHost;
internal static class BuildConfig
{
    internal const string WindowTitle = "$windowTitleLiteral";
    internal const string SingleInstanceMutexName = "$singleInstanceMutexNameLiteral";
    internal const string SingleInstancePipeName = "$singleInstancePipeNameLiteral";
    internal const string AppDataSubdirectoryName = "$appDataSubdirectoryNameLiteral";
    internal const string GoogleTokenFileName = "$googleTokenFileNameLiteral";
    internal const string GoogleClientId = "$googleClientIdLiteral";
    internal const string GoogleClientSecret = "$googleClientSecretLiteral";
    internal const string CanvasVersion = "$CleanVersion";
    internal const string Edition = "$HostEditionKey";
    internal const string UpdateKey = "$($updateBuild.Key)";
    internal const string History = "$($updateBuild.History)";
}
"@ | Set-Content -LiteralPath (Join-Path $BuildSessionRoot 'BuildConfig.g.cs') -Encoding UTF8

Write-Step "Publishing $Edition edition"
$targetExeName = $AppName
$testTarget = Join-Path $OutputDir "$targetExeName.exe"
$isLocked = $false
if (Test-Path -LiteralPath $testTarget) {
    try {
        $stream = [System.IO.File]::Open($testTarget, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        if ($null -ne $stream) { $stream.Close() }
    } catch {
        $isLocked = $true
    }
}

if ($isLocked) {
    $targetExeName = "${AppName}.V${CleanVersion}"
    Write-Host "Notice: Existing executable is running. Creating new binary: ${targetExeName}.exe" -ForegroundColor Yellow
    $projectFileContent = Get-Content -LiteralPath $ProjectFile -Raw -Encoding UTF8
    $projectFileContent = $projectFileContent.Replace("<AssemblyName>$AppName</AssemblyName>", "<AssemblyName>$targetExeName</AssemblyName>")
    $projectFileContent | Set-Content -LiteralPath $ProjectFile -Encoding UTF8
}

$exePath = Join-Path $OutputDir "$targetExeName.exe"
$builtExe = Join-Path $PublishDir "$targetExeName.exe"

$publishArgs = @(
    'publish', $ProjectFile,
    '-c', 'Release',
    '-r', $Runtime,
    '-o', $PublishDir,
    '-m',
    '-p:BuildInParallel=true',
    '-p:PublishSingleFile=true',
    '-p:IncludeNativeLibrariesForSelfExtract=true',
    '-p:ProduceReferenceAssembly=false',
    '-p:GenerateDocumentationFile=false',
    '-p:CopyOutputSymbolsToPublishDirectory=false',
    '-p:DebugType=none',
    '-p:DebugSymbols=false',
    '-p:MSBuildWarningsAsMessages=MSB3277',
    '--nologo'
)
if ($IsLiteEdition) {
    $publishArgs += @(
        '--no-self-contained',
        '-p:SelfContained=false'
    )
} else {
    $publishArgs += @(
        '--self-contained',
        '-p:SelfContained=true',
        '-p:EnableCompressionInSingleFile=true'
    )
}

Push-Location -LiteralPath $ProjectRoot
try {
    dotnet @publishArgs
    if ($LASTEXITCODE -ne 0) {
        throw "dotnet publish failed with exit code $LASTEXITCODE"
    }
} finally { Pop-Location }

if (-not (Test-Path $builtExe)) {
    throw "Expected exe was not produced: $builtExe"
}
if ($IsLiteEdition) {
    # 缺少 .NET 时，让启动器直接提示安装桌面运行时，避免先引导安装普通运行时。
    $runtimeConfig = Join-Path $BuildSessionRoot "bin/Release/net10.0-windows/$Runtime/$targetExeName.runtimeconfig.json"
    $framework = (Get-Content -LiteralPath $runtimeConfig -Raw | ConvertFrom-Json).runtimeOptions.framework
    if ($framework.name -ne 'Microsoft.WindowsDesktop.App' -or $framework.version -notmatch '^10\.0\.\d+$') {
        throw "Lite must request the .NET 10 Desktop Runtime. No output has been replaced."
    }
}
if ($builtExe -ne $exePath) {
    Move-Item -LiteralPath $builtExe -Destination $exePath -Force
}

Get-ChildItem -LiteralPath $PublishDir -File |
    Where-Object { $_.Extension -in @('.pdb', '.xml') } |
    Remove-Item -Force

# 自动清理历史构建临时 session，保留最近 2 个，保持磁盘干净
try {
    $oldSessions = Get-ChildItem -LiteralPath $BuildRoot -Directory -Filter 'session-*' -ErrorAction SilentlyContinue |
        Sort-Object CreationTimeUtc -Descending |
        Select-Object -Skip 2
    foreach ($old in $oldSessions) {
        Remove-Item -LiteralPath $old.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
} catch {}

Write-Step "Build output"
Get-ChildItem -LiteralPath $OutputDir -File -Filter "*.exe" -Force |
    Sort-Object LastWriteTimeUtc -Descending |
    Select-Object Name, Length, LastWriteTime |
    Format-Table -AutoSize

Write-Host ""
Write-Host "Exe generated: $exePath" -ForegroundColor Green
if ($IsLiteEdition) {
    Write-Host $TargetRequirement
} else {
    Write-Host "Full edition includes the .NET runtime and opens in its own WebView2 app window."
}

if ($Run) {
    Write-Host "Launching application: $exePath" -ForegroundColor Green
    Start-Process -FilePath $exePath
}
