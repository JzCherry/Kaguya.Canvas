[CmdletBinding()]
param(
    [ValidateSet('win-x64', 'win-arm64', 'win-x86')]
    [string]$Runtime = 'win-x64',

    [ValidateSet('Full', 'Lite')]
    [string]$Edition = 'Full',

    [switch]$FrameworkDependent,

    [switch]$Clean,

    [string]$AppName = '',

    [switch]$Run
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
            Write-Warning "Failed to parse Google OAuth file $($file.Name): $($_.Exception.Message)"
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
    'Target PC must already have .NET 8 Desktop Runtime and Microsoft Edge WebView2 Runtime installed.'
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
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw ".NET SDK was not found. Install .NET 8 SDK, then run build-exe.cmd again."
}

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
    <TargetFramework>net8.0-windows</TargetFramework>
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
$googleOAuthConfig = Get-GoogleOAuthConfig -Root $ProjectRoot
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
    private const string SingleInstanceMutexName = "__SINGLE_INSTANCE_MUTEX_NAME__";
    private const string SingleInstancePipeName = "__SINGLE_INSTANCE_PIPE_NAME__";

    [STAThread]
    private static void Main(string[] args)
    {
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
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, _) => { };
        AppDomain.CurrentDomain.UnhandledException += (_, _) => { };
        CanvasForm.CleanupLegacyDirectories();
        Application.Run(new CanvasForm(initialPath, initialImagePaths, isFirstInstance ? SingleInstancePipeName : string.Empty));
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

internal sealed class CanvasForm : Form
{
    private static readonly HttpClient HttpClient = new(new HttpClientHandler { UseProxy = true, DefaultProxyCredentials = CredentialCache.DefaultCredentials }) { Timeout = Timeout.InfiniteTimeSpan };
    private const string AppHostName = "localhost";
    private const int GoogleOAuthLoopbackPort = 38438;
    private const string GoogleClientId = "__GOOGLE_CLIENT_ID__";
    private const string GoogleClientSecret = "__GOOGLE_CLIENT_SECRET__";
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
    private string _httpServerToken = string.Empty;
    private HttpListener? _mcpServer;
    private int _mcpPort = 38439;
    private int _mcpRequestedPort = 38439;
    private bool _mcpEnabled = false;
    private string _mcpStatus = "stopped";
    private string _mcpStatusMessage = string.Empty;
    private string _mcpAuthToken = string.Empty;
    private readonly object _mcpLifecycleLock = new();
    private readonly ConcurrentDictionary<string, TaskCompletionSource<string>> _pendingMcpRequests = new(StringComparer.Ordinal);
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
    private string? activePhotoshopImportSessionId;
    private string? activePhotoshopImportAbortPath;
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
    private string lastGoogleLoginError = string.Empty;
    private bool closeConfirmed;
    private bool closeCheckInProgress;
    private bool nativeDialogOpen;
    private DateTime lastCloseAttemptTime = DateTime.MinValue;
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
    }

    private sealed class BinaryWriteSession : IDisposable
    {
        public string Id { get; init; } = string.Empty;
        public string Path { get; init; } = string.Empty;
        public string FinalPath { get; init; } = string.Empty;
        public bool ReplaceOnEnd { get; init; }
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
        Text = "__WINDOW_TITLE__";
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
            closeConfirmed = true;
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
        if (!e.Cancel)
        {
            StopMcpServer();
            SaveWindowSettings();
        }
        base.OnFormClosing(e);
    }

    private void SaveWindowSettings()
    {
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
            googleTokenFile = Path.Combine(mainDataDirectory, "__GOOGLE_TOKEN_FILE_NAME__");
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
            RegisterKagyvFileAssociation();

            // 启动本地 HTTP 服务器
            StartLocalHttpServer();

            // 注入端口、安全 Token 与临时目录到前端页面（在页面所有的 DOM 加载前注入）
            await webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                $"window.__KAGUYA_HTTP_PORT__ = {_httpServerPort}; window.__KAGUYA_HTTP_TOKEN__ = \"{_httpServerToken}\"; window.__KAGUYA_TEMP_DIR__ = \"{EscapeJsxLiteral(GetConfiguredTempDirectory())}\";"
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
            webView.CoreWebView2.WebMessageReceived += HandleWebMessageReceived;
            webView.CoreWebView2.PermissionRequested += (_, args) =>
            {
                // 自动授权文件系统访问权限，抑制 "http://localhost 将能够编辑 .kagyv" 提示
                args.State = CoreWebView2PermissionState.Allow;
            };
            webView.CoreWebView2.NavigationCompleted += (_, _) => LoadInitialCanvasFile();
            webView.CoreWebView2.DownloadStarting += (sender, args) =>
            {
                args.Handled = true;
                string downloadsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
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

            webView.Source = new Uri($"{virtualHostRoot}index.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Failed to start the app window.\n\n" +
                "Please make sure Microsoft Edge WebView2 Runtime is installed.\n\n" +
                ex.Message,
                "Kaguya.Canvas",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Close();
        }
    }

    private string DetermineUserDataFolder()
    {
        string primaryUdf = Path.Combine(mainDataDirectory, "WebView2Data");
        TryMigrateAndCleanupLegacyWebView2Data(mainDataDirectory, primaryUdf);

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

    private static void TryMigrateAndCleanupLegacyWebView2Data(string mainDataDir, string targetUdfFolder)
    {
        try
        {
            if (!Directory.Exists(mainDataDir)) return;

            string[] rawDirs = Directory.GetDirectories(mainDataDir, "WebView2*");
            List<DirectoryInfo> legacyDirs = new List<DirectoryInfo>();
            foreach (string d in rawDirs)
            {
                if (!string.Equals(d, targetUdfFolder, StringComparison.OrdinalIgnoreCase))
                {
                    legacyDirs.Add(new DirectoryInfo(d));
                }
            }

            if (legacyDirs.Count == 0) return;

            if (!Directory.Exists(targetUdfFolder))
            {
                string? sourceDir = FindBestLegacyUserDataFolder(legacyDirs);
                if (!string.IsNullOrWhiteSpace(sourceDir) && Directory.Exists(sourceDir))
                {
                    CopyDirectoryDirectory(sourceDir, targetUdfFolder);
                }
            }

            foreach (DirectoryInfo legacyDir in legacyDirs)
            {
                try
                {
                    Directory.Delete(legacyDir.FullName, recursive: true);
                }
                catch { }
            }
        }
        catch { }
    }

    private static string? FindBestLegacyUserDataFolder(List<DirectoryInfo> legacyDirs)
    {
        DirectoryInfo? bestDir = null;
        long maxDataSize = -1;

        foreach (DirectoryInfo dir in legacyDirs)
        {
            try
            {
                string storagePath = Path.Combine(dir.FullName, "EBWebView", "Default", "Local Storage");
                if (Directory.Exists(storagePath))
                {
                    long size = Directory.EnumerateFiles(storagePath, "*", SearchOption.AllDirectories)
                        .Sum(f => new FileInfo(f).Length);
                    if (size > maxDataSize)
                    {
                        maxDataSize = size;
                        bestDir = dir;
                    }
                }
            }
            catch { }
        }

        if (bestDir != null && maxDataSize > 0)
        {
            return bestDir.FullName;
        }

        if (legacyDirs.Count > 0)
        {
            legacyDirs.Sort((x, y) => y.LastWriteTime.CompareTo(x.LastWriteTime));
            return legacyDirs[0].FullName;
        }

        return null;
    }

    private static void CopyDirectoryDirectory(string sourceDir, string destDir)
    {
        System.IO.Directory.CreateDirectory(destDir);

        foreach (string file in System.IO.Directory.GetFiles(sourceDir))
        {
            try
            {
                string destFile = System.IO.Path.Combine(destDir, System.IO.Path.GetFileName(file));
                System.IO.File.Copy(file, destFile, true);
            }
            catch { }
        }

        foreach (string subDir in System.IO.Directory.GetDirectories(sourceDir))
        {
            try
            {
                string destSubDir = System.IO.Path.Combine(destDir, System.IO.Path.GetFileName(subDir));
                CopyDirectoryDirectory(subDir, destSubDir);
            }
            catch { }
        }
    }

    private void RegisterKagyvFileAssociation()
    {
        try
        {
            string exePath = Application.ExecutablePath;
            string iconPath = Path.Combine(appFilesDirectory, "assets", "icon_kagyv.ico");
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
        if (closeConfirmed || webView.CoreWebView2 == null || IsDisposed || Disposing)
        {
            return;
        }

        e.Cancel = true;
        
        // 容错双重保险：若 check 卡死（超过 2 秒未清），强制重置，防止永久无法关闭
        if (closeCheckInProgress && (DateTime.Now - lastCloseAttemptTime).TotalSeconds > 2)
        {
            closeCheckInProgress = false;
        }
        
        lastCloseAttemptTime = DateTime.Now;

        if (closeCheckInProgress)
        {
            return;
        }

        closeCheckInProgress = true;
        try
        {
            string? dirtyJson = await webView.CoreWebView2.ExecuteScriptAsync("Boolean(window.canvasDirty)");
            bool isDirty = string.Equals(dirtyJson, "true", StringComparison.OrdinalIgnoreCase);
            if (!isDirty)
            {
                closeConfirmed = true;
                if (!IsDisposed && !Disposing)
                {
                    BeginInvoke(new Action(Close));
                }
                return;
            }

            string? startedJson = await webView.CoreWebView2.ExecuteScriptAsync("Boolean(window.beginNativeCloseConfirm ? window.beginNativeCloseConfirm() : false)");
            if (!string.Equals(startedJson, "true", StringComparison.OrdinalIgnoreCase))
            {
                closeCheckInProgress = false;
            }
        }
        catch
        {
            closeConfirmed = true;
            if (!IsDisposed && !Disposing)
            {
                BeginInvoke(new Action(Close));
            }
        }
    }

    private void HandleNativeCloseConfirmResult(string action)
    {
        if (string.Equals(action, "save", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(action, "discard", StringComparison.OrdinalIgnoreCase))
        {
            closeConfirmed = true;
            closeCheckInProgress = false;
            if (!IsDisposed && !Disposing)
            {
                BeginInvoke(new Action(Close));
            }
            return;
        }

        closeCheckInProgress = false;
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

            using JsonDocument message = JsonDocument.Parse(rawMessageJson);
            JsonElement root = message.RootElement;
            requestId = ReadJsonString(root, "requestId");
            string type = ReadJsonString(root, "type");

            if (type == "nativeCloseConfirmResult")
            {
                HandleNativeCloseConfirmResult(ReadJsonString(root, "action"));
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
                DispatchNativeDialog(requestId, () => ChooseSavePath(requestId, filename, currentPath, title));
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
                SendNativeSuccess(requestId, GetAppDirectoriesPayload(root));
                return;
            }

            if (type == "setMainDataDirectory")
            {
                SaveConfiguredMainDataDirectory(ReadJsonString(root, "path"));
                SendNativeSuccess(requestId, new { restartRequired = true });
                return;
            }

            if (type == "setTempDirectory")
            {
                SaveConfiguredTempDirectory(ReadJsonString(root, "path"));
                SendNativeSuccess(requestId, new { ok = true });
                return;
            }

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

            if (type == "clearDirectory")
            {
                ClearDirectory(requestId, root);
                return;
            }

            if (type == "cleanExpiredFiles")
            {
                CleanExpiredFiles(requestId, root);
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

            if (type == "cleanStagedFiles")
            {
                CleanStagedFiles(requestId, root);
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
                GetClipboardImageFiles(requestId);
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

            if (type == "importToPhotoshop")
            {
                JsonElement rootClone = root.Clone();
                _ = Task.Run(() =>
                {
                    try
                    {
                        ImportToPhotoshop(requestId, rootClone);
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(requestId, ex.Message);
                    }
                });
                return;
            }

            if (type == "importToPhotoshopDocument")
            {
                JsonElement rootClone = root.Clone();
                _ = Task.Run(() =>
                {
                    try
                    {
                        ImportToPhotoshopDocument(requestId, rootClone);
                    }
                    catch (Exception ex)
                    {
                        SendNativeError(requestId, ex.Message);
                    }
                });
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
                SendNativeSuccess(requestId, await UploadGoogleConfigAsync(ReadJsonString(root, "configJson")));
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
                SendNativeSuccess(requestId, await GoogleDriveAutoBackupAsync(json, dateStr, maxDays));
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

    private void ChooseFolder(string requestId, string currentPath)
    {
        using FolderBrowserDialog dialog = new()
        {
            Description = "Choose a folder",
            UseDescriptionForTitle = true,
            InitialDirectory = Directory.Exists(currentPath) ? currentPath : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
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

    private void ChooseSavePath(string requestId, string filename, string currentPath, string title = "")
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

        SendNativeSuccess(requestId, new { path = dialog.FileName });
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
            "__APPDATA_SUBDIRECTORY_NAME__",
            "host-settings.json");
    }

    private static string GetTempHostSettingsFilePath()
    {
        return Path.Combine(
            Path.GetTempPath(),
            "__APPDATA_SUBDIRECTORY_NAME__",
            "temp-host-settings.json");
    }

    private class HostSettings
    {
        public string? mainDataDirectory { get; set; }
        public string? tempDirectory { get; set; }
        public int? windowWidth { get; set; }
        public int? windowHeight { get; set; }
        public int? windowX { get; set; }
        public int? windowY { get; set; }
        public string? windowState { get; set; }
    }

    private static HostSettings LoadHostSettings()
    {
        try
        {
            string settingsPath = GetHostSettingsFilePath();
            if (File.Exists(settingsPath))
            {
                string json = File.ReadAllText(settingsPath, Encoding.UTF8);
                HostSettings? settings = JsonSerializer.Deserialize<HostSettings>(json);
                if (settings != null) return settings;
            }
        }
        catch { }

        try
        {
            string tempPath = GetTempHostSettingsFilePath();
            if (File.Exists(tempPath))
            {
                string json = File.ReadAllText(tempPath, Encoding.UTF8);
                HostSettings? settings = JsonSerializer.Deserialize<HostSettings>(json);
                if (settings != null) return settings;
            }
        }
        catch { }

        return new HostSettings();
    }

    private static void SaveHostSettings(HostSettings settings)
    {
        try
        {
            string settingsPath = GetHostSettingsFilePath();
            Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!);
            string json = JsonSerializer.Serialize(settings, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(settingsPath, json, Encoding.UTF8);

            try
            {
                string tempSettingsPath = GetTempHostSettingsFilePath();
                Directory.CreateDirectory(Path.GetDirectoryName(tempSettingsPath)!);
                File.WriteAllText(tempSettingsPath, json, Encoding.UTF8);
            }
            catch { }

            if (!string.IsNullOrWhiteSpace(settings.mainDataDirectory) && Directory.Exists(settings.mainDataDirectory))
            {
                try
                {
                    string mirrorPath = Path.Combine(settings.mainDataDirectory, "main-data-config.json");
                    File.WriteAllText(mirrorPath, json, Encoding.UTF8);
                }
                catch { }
            }
        }
        catch { }
    }

    private static string GetConfiguredMainDataDirectory()
    {
        try
        {
            HostSettings settings = LoadHostSettings();
            if (!string.IsNullOrWhiteSpace(settings.mainDataDirectory))
            {
                return ResolveAppDirectory(settings.mainDataDirectory, "mainDataDirectory");
            }
        }
        catch { }

        try
        {
            string tempPath = GetTempHostSettingsFilePath();
            if (File.Exists(tempPath))
            {
                string tempJson = File.ReadAllText(tempPath, Encoding.UTF8);
                HostSettings tempSettings = JsonSerializer.Deserialize<HostSettings>(tempJson) ?? new HostSettings();
                if (!string.IsNullOrWhiteSpace(tempSettings.mainDataDirectory))
                {
                    string resolved = ResolveAppDirectory(tempSettings.mainDataDirectory, "mainDataDirectory");
                    SaveConfiguredMainDataDirectory(resolved);
                    return resolved;
                }
            }
        }
        catch { }

        try
        {
            string defaultDir = GetDefaultMainDataDirectory();
            string mirrorPath = Path.Combine(defaultDir, "main-data-config.json");
            if (File.Exists(mirrorPath))
            {
                string mirrorJson = File.ReadAllText(mirrorPath, Encoding.UTF8);
                HostSettings mirrorSettings = JsonSerializer.Deserialize<HostSettings>(mirrorJson) ?? new HostSettings();
                if (!string.IsNullOrWhiteSpace(mirrorSettings.mainDataDirectory))
                {
                    string resolved = ResolveAppDirectory(mirrorSettings.mainDataDirectory, "mainDataDirectory");
                    SaveConfiguredMainDataDirectory(resolved);
                    return resolved;
                }
            }
        }
        catch { }

        return GetDefaultMainDataDirectory();
    }

    private static void SaveConfiguredMainDataDirectory(string configuredDirectory)
    {
        string directory = ResolveAppDirectory(configuredDirectory, "mainDataDirectory");
        Directory.CreateDirectory(directory);
        HostSettings settings = LoadHostSettings();
        settings.mainDataDirectory = directory;
        SaveHostSettings(settings);
    }

    internal static void CleanupLegacyDirectories()
    {
        try
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string targetHostSettings = GetHostSettingsFilePath();

            string[] legacySubdirs = new[] { "KaguyaCanvas", "KaguyaCanvas.Full", "KaguyaCanvas.Lite" };
            foreach (string subdir in legacySubdirs)
            {
                string oldDir = Path.Combine(appData, subdir);
                if (Directory.Exists(oldDir) && !string.Equals(oldDir, Path.GetDirectoryName(targetHostSettings), StringComparison.OrdinalIgnoreCase))
                {
                    string oldSettings = Path.Combine(oldDir, "host-settings.json");
                    if (File.Exists(oldSettings) && !File.Exists(targetHostSettings))
                    {
                        try
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(targetHostSettings)!);
                            File.Copy(oldSettings, targetHostSettings, overwrite: true);
                        }
                        catch { }
                    }
                    try { Directory.Delete(oldDir, recursive: true); } catch { }
                }
            }

            string oldLocalDir = Path.Combine(localAppData, "KaguyaCanvas");
            if (Directory.Exists(oldLocalDir))
            {
                try { Directory.Delete(oldLocalDir, recursive: true); } catch { }
            }
        }
        catch { }
    }

    internal static string GetConfiguredTempDirectory()
    {
        try
        {
            HostSettings settings = LoadHostSettings();
            if (!string.IsNullOrWhiteSpace(settings.tempDirectory))
            {
                return ResolveAppDirectory(settings.tempDirectory, "tempDirectory");
            }
        }
        catch { }
        return GetDefaultTempDirectory();
    }

    private static void SaveConfiguredTempDirectory(string configuredDirectory)
    {
        string directory = ResolveAppDirectory(configuredDirectory, "tempDirectory");
        Directory.CreateDirectory(directory);
        HostSettings settings = LoadHostSettings();
        settings.tempDirectory = directory;
        SaveHostSettings(settings);
    }

    private void MigrateAppDirectory(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        string requestedTargetPath = ReadJsonString(root, "targetPath").Trim();
        string currentPath = ResolveAppDirectory(string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase) ? mainDataDirectory : tempDirectory, kind);
        string targetPath = ResolveAppDirectory(requestedTargetPath, kind);

        if (string.Equals(currentPath, targetPath, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Target directory is identical to the current directory.");
        }

        string currentFull = Path.GetFullPath(currentPath).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string targetFull = Path.GetFullPath(targetPath).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

        if (targetFull.StartsWith(currentFull, StringComparison.OrdinalIgnoreCase) || currentFull.StartsWith(targetFull, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Cannot migrate directory into its own subfolder or parent folder.");
        }

        int movedCount = MoveOrCopyDirectoryContents(currentPath, targetPath);

        if (string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase))
        {
            mainDataDirectory = targetPath;
            SaveConfiguredMainDataDirectory(targetPath);
        }
        else
        {
            tempDirectory = targetPath;
            SaveConfiguredTempDirectory(targetPath);
        }

        SendNativeSuccess(requestId, new
        {
            ok = true,
            kind,
            path = targetPath,
            sourcePath = currentPath,
            movedFiles = movedCount,
            restartRequired = string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase)
        });
    }

    private static int MoveOrCopyDirectoryContents(string sourceDir, string targetDir)
    {
        if (!Directory.Exists(sourceDir)) return 0;
        Directory.CreateDirectory(targetDir);
        int fileCount = 0;

        foreach (string file in Directory.EnumerateFiles(sourceDir, "*", SearchOption.AllDirectories))
        {
            try
            {
                string relativePath = Path.GetRelativePath(sourceDir, file);
                string destFile = Path.Combine(targetDir, relativePath);
                string? destSubDir = Path.GetDirectoryName(destFile);
                if (!string.IsNullOrWhiteSpace(destSubDir))
                {
                    Directory.CreateDirectory(destSubDir);
                }

                File.Copy(file, destFile, overwrite: true);
                fileCount++;

                try
                {
                    File.Delete(file);
                }
                catch { }
            }
            catch { }
        }
        return fileCount;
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
                    if (IsSystemRuntimeCacheDirectory(child)) continue;
                    pending.Push(child);
                }
            }
            catch { }
        }
        return total;
    }

    private static object CreateDirectoryInfoPayload(string configuredDirectory, string kind, bool ensureExists)
    {
        string directory = ResolveAppDirectory(configuredDirectory, kind);
        if (ensureExists) Directory.CreateDirectory(directory);
        return new
        {
            path = directory,
            exists = Directory.Exists(directory),
            sizeBytes = CalculateDirectorySize(directory)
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
        long historyImageSize = Math.Max(0, totalTempSize - stagingSize);

        return new
        {
            mainDataDirectory = CreateDirectoryInfoPayload(resolvedMain, "mainDataDirectory", true),
            tempDirectory = CreateDirectoryInfoPayload(resolvedTemp, "tempDirectory", true),
            breakdown = new
            {
                stagingSizeBytes = stagingSize,
                historySizeBytes = historyImageSize,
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

    private void ClearDirectory(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        string requestedPath = ReadJsonString(root, "path");
        string directory = ResolveAppDirectory(string.IsNullOrWhiteSpace(requestedPath) && string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase) ? mainDataDirectory : requestedPath, kind);
        if (Directory.Exists(directory))
        {
            foreach (string file in Directory.EnumerateFiles(directory))
            {
                try { File.Delete(file); } catch { }
            }
            foreach (string subDir in Directory.EnumerateDirectories(directory))
            {
                if (IsSystemRuntimeCacheDirectory(subDir)) continue;
                try { Directory.Delete(subDir, true); } catch { }
            }
        }
        SendNativeSuccess(requestId, new { path = directory });
    }

    private void CleanExpiredFiles(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        string requestedPath = ReadJsonString(root, "path");
        string directory = ResolveAppDirectory(string.IsNullOrWhiteSpace(requestedPath) && string.Equals(kind, "mainDataDirectory", StringComparison.OrdinalIgnoreCase) ? mainDataDirectory : requestedPath, string.IsNullOrWhiteSpace(kind) ? "tempDirectory" : kind);
        int maxAgeDays = root.TryGetProperty("maxAgeDays", out JsonElement daysProp) && daysProp.TryGetInt32(out int d) ? d : 7;
        HashSet<string> protectedPaths = new(StringComparer.OrdinalIgnoreCase);
        if (root.TryGetProperty("protectPaths", out JsonElement protectProp) && protectProp.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement elem in protectProp.EnumerateArray())
            {
                string p = NormalizeFilePath(elem.GetString() ?? string.Empty);
                if (!string.IsNullOrWhiteSpace(p)) protectedPaths.Add(p);
            }
        }

        int deletedCount = 0;
        long freedBytes = 0;
        DateTime cutoffUtc = DateTime.UtcNow.AddDays(-maxAgeDays);

        if (Directory.Exists(directory))
        {
            Stack<string> pendingDirs = new();
            pendingDirs.Push(directory);
            while (pendingDirs.Count > 0)
            {
                string currentDir = pendingDirs.Pop();
                try
                {
                    foreach (string file in Directory.EnumerateFiles(currentDir))
                    {
                        try
                        {
                            string norm = NormalizeFilePath(file);
                            if (protectedPaths.Contains(norm)) continue;
                            FileInfo fi = new(file);
                            if (maxAgeDays <= 0 || fi.LastWriteTimeUtc < cutoffUtc)
                            {
                                long len = fi.Length;
                                fi.Delete();
                                deletedCount++;
                                freedBytes += len;
                            }
                        }
                        catch { }
                    }
                    foreach (string subDir in Directory.EnumerateDirectories(currentDir))
                    {
                        if (IsSystemRuntimeCacheDirectory(subDir)) continue;
                        pendingDirs.Push(subDir);
                    }
                }
                catch { }
            }
        }
        SendNativeSuccess(requestId, new { ok = true, deletedCount, freedBytes, directory });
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

            using FileStream fs = new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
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

                FileStream fs = new(targetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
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
                FileStream fs = new(targetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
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
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Failed to start local HTTP server: {ex.Message}", "Kaguya.Canvas Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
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

    private object GetMcpStatusPayload()
    {
        lock (_mcpLifecycleLock)
        {
            bool running = _mcpServer != null && _mcpServer.IsListening;
            return new
            {
                enabled = _mcpEnabled,
                running,
                requestedPort = _mcpRequestedPort,
                actualPort = running ? _mcpPort : _mcpRequestedPort,
                status = _mcpStatus,
                message = _mcpStatusMessage,
                authConfigured = !string.IsNullOrWhiteSpace(_mcpAuthToken),
                endpointUrl = running ? $"http://127.0.0.1:{_mcpPort}/mcp" : string.Empty
            };
        }
    }

    private void StopMcpServer()
    {
        lock (_mcpLifecycleLock)
        {
            try
            {
                _mcpServer?.Stop();
                _mcpServer?.Close();
            }
            catch { }
            finally
            {
                _mcpServer = null;
            }
            _mcpStatus = "stopped";
            _mcpStatusMessage = "MCP service stopped";
        }
        foreach (var kvp in _pendingMcpRequests)
        {
            if (_pendingMcpRequests.TryRemove(kvp.Key, out var tcs))
            {
                tcs.TrySetCanceled();
            }
        }
    }

    private object ConfigureMcpServer(bool enabled, int requestedPort, string authToken)
    {
        int clampedPort = Math.Clamp(requestedPort, 1024, 65535);
        lock (_mcpLifecycleLock)
        {
            if (!string.IsNullOrWhiteSpace(authToken))
            {
                _mcpAuthToken = authToken.Trim();
            }
            else if (string.IsNullOrWhiteSpace(_mcpAuthToken))
            {
                _mcpAuthToken = Guid.NewGuid().ToString("N");
            }
            try
            {
                _mcpServer?.Stop();
                _mcpServer?.Close();
            }
            catch { }
            finally
            {
                _mcpServer = null;
            }

            _mcpEnabled = enabled;
            _mcpRequestedPort = clampedPort;

            if (!enabled)
            {
                _mcpPort = clampedPort;
                _mcpStatus = "stopped";
                _mcpStatusMessage = "MCP service disabled";
                return GetMcpStatusPayload();
            }

            string lastError = string.Empty;
            for (int offset = 0; offset <= 20; offset++)
            {
                int candidatePort = clampedPort + offset;
                if (candidatePort > 65535) break;
                HttpListener? listener = null;
                try
                {
                    listener = new HttpListener();
                    listener.Prefixes.Add($"http://127.0.0.1:{candidatePort}/");
                    listener.Start();
                    _mcpServer = listener;
                    _mcpPort = candidatePort;
                    if (offset == 0)
                    {
                        _mcpStatus = "running";
                        _mcpStatusMessage = $"MCP listening on 127.0.0.1:{candidatePort}";
                    }
                    else
                    {
                        _mcpStatus = "fallback";
                        _mcpStatusMessage = $"Port {clampedPort} in use, auto-shifted to {candidatePort}";
                    }
                    _mcpServer.BeginGetContext(new AsyncCallback(OnMcpHttpRequestReceived), listener);
                    return GetMcpStatusPayload();
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                    try { listener?.Close(); } catch { }
                }
            }

            _mcpStatus = "error";
            _mcpStatusMessage = $"Failed to bind MCP port {clampedPort}..{Math.Min(65535, clampedPort + 20)}: {lastError}";
            return GetMcpStatusPayload();
        }
    }

    private static bool IsAllowedMcpHost(string? hostHeader)
    {
        if (string.IsNullOrWhiteSpace(hostHeader)) return false;
        string hostOnly = hostHeader.Trim();
        int colonIdx = hostOnly.LastIndexOf(':');
        if (colonIdx > 0 && !hostOnly.EndsWith("]", StringComparison.Ordinal))
        {
            hostOnly = hostOnly[..colonIdx];
        }
        return hostOnly.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase)
            || hostOnly.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || hostOnly.Equals("[::1]", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsAllowedMcpOrigin(string? originHeader)
    {
        // Reject any browser cross-origin request (including Origin: null from sandboxed iframes).
        // Native MCP clients do not send an Origin header.
        return string.IsNullOrWhiteSpace(originHeader);
    }

    private bool IsValidMcpBearerToken(string? authHeader)
    {
        string expectedToken;
        lock (_mcpLifecycleLock)
        {
            expectedToken = _mcpAuthToken;
        }
        if (string.IsNullOrWhiteSpace(expectedToken) || string.IsNullOrWhiteSpace(authHeader))
        {
            return false;
        }
        string trimmed = authHeader.Trim();
        const string prefix = "Bearer ";
        if (!trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }
        string providedToken = trimmed[prefix.Length..].Trim();
        if (string.IsNullOrEmpty(providedToken))
        {
            return false;
        }
        byte[] providedBytes = Encoding.UTF8.GetBytes(providedToken);
        byte[] expectedBytes = Encoding.UTF8.GetBytes(expectedToken);
        return CryptographicOperations.FixedTimeEquals(providedBytes, expectedBytes);
    }

    private async void OnMcpHttpRequestReceived(IAsyncResult result)
    {
        HttpListener? listener = result.AsyncState as HttpListener;
        if (listener == null || !listener.IsListening) return;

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
                listener.BeginGetContext(new AsyncCallback(OnMcpHttpRequestReceived), listener);
            }
        }
        catch { }

        HttpListenerRequest request = context.Request;
        HttpListenerResponse response = context.Response;

        try
        {
            string? origin = request.Headers["Origin"];
            string? host = request.Headers["Host"];
            if (!IsAllowedMcpHost(host) || !IsAllowedMcpOrigin(origin))
            {
                await WriteMcpJsonResponseAsync(response, 403, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32000,\"message\":\"Forbidden origin or host\"}}");
                return;
            }

            string path = request.Url?.AbsolutePath ?? "/";
            if (request.HttpMethod == "GET" && path.Equals("/health", StringComparison.OrdinalIgnoreCase))
            {
                await WriteMcpJsonResponseAsync(response, 200, JsonSerializer.Serialize(new
                {
                    ok = true,
                    service = "kaguya-canvas-mcp",
                    port = _mcpPort,
                    status = _mcpStatus
                }));
                return;
            }

            if (path.Equals("/mcp", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsValidMcpBearerToken(request.Headers["Authorization"]))
                {
                    response.Headers["WWW-Authenticate"] = "Bearer realm=\"kaguya-canvas-mcp\"";
                    await WriteMcpJsonResponseAsync(response, 401, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32001,\"message\":\"Unauthorized: invalid or missing Bearer token\"}}");
                    return;
                }

                if (request.HttpMethod == "DELETE")
                {
                    response.StatusCode = 200;
                    response.Close();
                    return;
                }

                if (request.HttpMethod == "GET")
                {
                    response.StatusCode = 405;
                    response.Close();
                    return;
                }

                if (request.HttpMethod == "POST")
                {
                    string contentType = request.ContentType ?? string.Empty;
                    if (!contentType.Contains("application/json", StringComparison.OrdinalIgnoreCase))
                    {
                        await WriteMcpJsonResponseAsync(response, 415, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32600,\"message\":\"Unsupported Media Type: expected application/json\"}}");
                        return;
                    }
                    string bodyText;
                using (var reader = new StreamReader(request.InputStream, request.ContentEncoding ?? Encoding.UTF8))
                {
                    bodyText = await reader.ReadToEndAsync();
                }

                if (string.IsNullOrWhiteSpace(bodyText))
                {
                    await WriteMcpJsonResponseAsync(response, 400, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"Empty request body\"}}");
                    return;
                }

                using JsonDocument rpcDoc = JsonDocument.Parse(bodyText);
                JsonElement root = rpcDoc.RootElement;
                if (root.ValueKind != JsonValueKind.Object)
                {
                    await WriteMcpJsonResponseAsync(response, 400, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32600,\"message\":\"Invalid Request: expected JSON object\"}}");
                    return;
                }

                bool hasId = root.TryGetProperty("id", out JsonElement idElem);
                string idJson = hasId ? idElem.GetRawText() : "null";
                string method = ReadJsonString(root, "method");

                if (!hasId)
                {
                    // JSON-RPC notification (e.g. notifications/initialized)
                    response.StatusCode = 202;
                    response.Close();
                    return;
                }

                if (method == "initialize")
                {
                    string initResult = JsonSerializer.Serialize(new
                    {
                        protocolVersion = "2024-11-05",
                        capabilities = new
                        {
                            tools = new { listChanged = false }
                        },
                        serverInfo = new
                        {
                            name = "kaguya-canvas",
                            version = "__CANVAS_VERSION_SUFFIX__"
                        }
                    });
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{initResult}}}");
                    return;
                }

                if (method == "ping")
                {
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{{}}}}");
                    return;
                }

                if (method == "tools/list")
                {
                    string bridgeResult = await SendMcpBridgeRequestAsync("tools_list", "{}", 15000);
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{bridgeResult}}}");
                    return;
                }

                if (method == "tools/call")
                {
                    if (!root.TryGetProperty("params", out JsonElement paramsElem) || paramsElem.ValueKind != JsonValueKind.Object)
                    {
                        await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"error\":{{\"code\":-32602,\"message\":\"Invalid or missing params\"}}}}");
                        return;
                    }
                    string toolName = ReadJsonString(paramsElem, "name");
                    string argsJson = (paramsElem.TryGetProperty("arguments", out JsonElement argsElem) && argsElem.ValueKind == JsonValueKind.Object)
                        ? argsElem.GetRawText()
                        : "{}";

                    if (toolName == "capture_canvas_screenshot")
                    {
                        string screenshotResultJson = await CaptureMcpScreenshotResultAsync();
                        // Record in frontend MCP operation log asynchronously (swallow errors safely)
                        _ = SendMcpBridgeRequestAsync("record_external_log", JsonSerializer.Serialize(new
                        {
                            toolName = "capture_canvas_screenshot",
                            summary = "Capture canvas WebView2 screenshot",
                            status = "success"
                        }), 5000).ContinueWith(_ => { }, TaskContinuationOptions.OnlyOnFaulted);
                        await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{screenshotResultJson}}}");
                        return;
                    }

                    string callPayloadJson;
                    using (JsonDocument argsDoc = JsonDocument.Parse(argsJson))
                    {
                        callPayloadJson = JsonSerializer.Serialize(new
                        {
                            name = toolName,
                            arguments = argsDoc.RootElement
                        });
                    }
                    string toolResultJson = await SendMcpBridgeRequestAsync("tools_call", callPayloadJson, 120000);
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{toolResultJson}}}");
                    return;
                }

                    string errMsg = JsonSerializer.Serialize($"Method not found: {method}");
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"error\":{{\"code\":-32601,\"message\":{errMsg}}}}}");
                    return;
                }
            }

            response.StatusCode = 404;
            response.Close();
        }
        catch (Exception ex)
        {
            try
            {
                string errMsg = JsonSerializer.Serialize(ex.Message);
                await WriteMcpJsonResponseAsync(response, 500, $"{{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{{\"code\":-32603,\"message\":{errMsg}}}}}");
            }
            catch
            {
                try { response.Close(); } catch { }
            }
        }
    }

    private static async Task WriteMcpJsonResponseAsync(HttpListenerResponse response, int statusCode, string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        response.StatusCode = statusCode;
        response.ContentType = "application/json; charset=utf-8";
        response.ContentLength64 = bytes.Length;
        await response.OutputStream.WriteAsync(bytes, 0, bytes.Length);
        response.Close();
    }

    private async Task<string> SendMcpBridgeRequestAsync(string kind, string payloadJson, int timeoutMs)
    {
        string callId = "mcp_" + Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingMcpRequests[callId] = tcs;

        try
        {
            using var doc = JsonDocument.Parse(payloadJson);
            JsonElement cloned = doc.RootElement.Clone();
            if (IsDisposed || Disposing || !IsHandleCreated)
            {
                throw new InvalidOperationException("Canvas window is not ready.");
            }

            BeginInvoke(new Action(() =>
            {
                if (IsDisposed || Disposing || webView.CoreWebView2 == null)
                {
                    tcs.TrySetException(new InvalidOperationException("Canvas WebView2 is not ready."));
                    return;
                }
                SendNativeEvent("mcpBridgeRequest", new
                {
                    callId,
                    kind,
                    payload = cloned
                });
            }));

            using var cts = new CancellationTokenSource(timeoutMs);
            using (cts.Token.Register(() => tcs.TrySetException(new TimeoutException($"MCP bridge timeout ({timeoutMs}ms)"))))
            {
                return await tcs.Task;
            }
        }
        finally
        {
            _pendingMcpRequests.TryRemove(callId, out _);
        }
    }

    private async Task<string> CaptureMcpScreenshotResultAsync()
    {
        if (IsDisposed || Disposing || !IsHandleCreated)
        {
            return JsonSerializer.Serialize(new
            {
                isError = true,
                content = new object[] { new { type = "text", text = "Canvas window is not available." } }
            });
        }

        string callId = "mcp_shot_" + Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingMcpRequests[callId] = tcs;
        try
        {
            BeginInvoke(new Action(async () =>
            {
                try
                {
                    if (IsDisposed || Disposing || webView.IsDisposed || webView.CoreWebView2 == null)
                    {
                        tcs.TrySetResult(JsonSerializer.Serialize(new
                        {
                            isError = true,
                            content = new object[] { new { type = "text", text = "WebView2 is not initialized." } }
                        }));
                        return;
                    }
                    using var ms = new MemoryStream();
                    await webView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                    string base64 = Convert.ToBase64String(ms.ToArray());
                    tcs.TrySetResult(JsonSerializer.Serialize(new
                    {
                        content = new object[]
                        {
                            new { type = "image", data = base64, mimeType = "image/png" },
                            new { type = "text", text = $"Captured canvas screenshot ({webView.Width}x{webView.Height})" }
                        }
                    }));
                }
                catch (Exception ex)
                {
                    tcs.TrySetResult(JsonSerializer.Serialize(new
                    {
                        isError = true,
                        content = new object[] { new { type = "text", text = $"Screenshot failed: {ex.Message}" } }
                    }));
                }
            }));

            using var cts = new CancellationTokenSource(15000);
            using (cts.Token.Register(() => tcs.TrySetResult(JsonSerializer.Serialize(new
            {
                isError = true,
                content = new object[] { new { type = "text", text = "Screenshot capture timed out (15000ms)." } }
            }))))
            {
                return await tcs.Task;
            }
        }
        finally
        {
            _pendingMcpRequests.TryRemove(callId, out _);
        }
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

        using (FileStream fs = new(targetPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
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

            SafeReplaceFile(tempWritePath, targetPath);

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
        using (FileStream stream = new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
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
        File.WriteAllBytes(outputPath, bytes);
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
        if (string.Equals(sourcePath, targetPath, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        Exception? lastEx = null;
        for (int attempt = 1; attempt <= 6; attempt++)
        {
            try
            {
                if (File.Exists(targetPath))
                {
                    File.Copy(sourcePath, targetPath, true);
                    try { File.Delete(sourcePath); } catch { }
                }
                else
                {
                    File.Move(sourcePath, targetPath);
                }
                return;
            }
            catch (Exception ex)
            {
                lastEx = ex;
                if (File.Exists(targetPath))
                {
                    try
                    {
                        string backupPath = targetPath + "." + Guid.NewGuid().ToString("N") + ".bak";
                        File.Move(targetPath, backupPath);
                        File.Move(sourcePath, targetPath);
                        try { File.Delete(backupPath); } catch { }
                        return;
                    }
                    catch (Exception ex2)
                    {
                        lastEx = ex2;
                    }
                }
            }
            System.Threading.Thread.Sleep(200);
        }
        throw lastEx ?? new IOException("Failed to replace file after multiple retries.");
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
            SafeReplaceFile(path, finalPath);
            path = finalPath;
        }
        lock (binaryWriteSessionsLock)
        {
            binaryWriteSessions.Remove(sessionId);
        }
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
                OverwritePrompt = false
            };

            if (dialog.ShowDialog(this) != DialogResult.OK)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            targetPath = dialog.FileName;
        }

        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            fullPath = Path.ChangeExtension(fullPath, ".kagyv");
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
                OverwritePrompt = false
            };

            if (dialog.ShowDialog(this) != DialogResult.OK)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            targetPath = dialog.FileName;
        }

        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            fullPath = Path.ChangeExtension(fullPath, ".kagyv");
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
            SafeReplaceFile(tempPath, fullPath);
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

        File.Copy(sourcePath, targetPath, true);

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

    private void CleanStagedFiles(string requestId, JsonElement root)
    {
        int deletedCount = 0;
        if (root.TryGetProperty("paths", out JsonElement pathsProp) && pathsProp.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement pathElement in pathsProp.EnumerateArray())
            {
                try
                {
                    string p = NormalizeFilePath(pathElement.GetString() ?? string.Empty);
                    if (!string.IsNullOrWhiteSpace(p) && File.Exists(p))
                    {
                        File.Delete(p);
                        deletedCount++;
                    }
                }
                catch {}
            }
        }
        SendNativeSuccess(requestId, new { ok = true, deletedCount });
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

        if (!overwrite && File.Exists(finalDestination))
        {
            finalDestination = GetUniqueFilePath(finalDestination);
        }

        File.Copy(sourcePath, finalDestination, overwrite: true);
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

                    if (!overwrite && File.Exists(finalDestination))
                    {
                        finalDestination = GetUniqueFilePath(finalDestination);
                    }

                    File.Copy(sourcePath, finalDestination, overwrite: true);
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

    private void GetClipboardImageFiles(string requestId)
    {
        try
        {
            var results = new List<object>();
            Invoke(new Action(() =>
            {
                try
                {
                    if (System.Windows.Forms.Clipboard.ContainsFileDropList())
                    {
                        var dropList = System.Windows.Forms.Clipboard.GetFileDropList();
                        if (dropList != null)
                        {
                            foreach (string? rawPath in dropList)
                            {
                                string p = NormalizeFilePath(rawPath ?? string.Empty);
                                if (string.IsNullOrWhiteSpace(p) || !File.Exists(p)) continue;
                                string ext = Path.GetExtension(p);
                                if (!FolderImageExtensions.Contains(ext)) continue;
                                FileInfo fi = new(p);
                                results.Add(new
                                {
                                    path = p,
                                    name = fi.Name,
                                    size = fi.Length
                                });
                            }
                        }
                    }
                }
                catch { }
            }));

            SendNativeSuccess(requestId, new
            {
                ok = true,
                files = results
            });
        }
        catch (Exception ex)
        {
            SendNativeError(requestId, ex.Message);
        }
    }

    private sealed class NativeArchiveResourceItem
    {
        public string Id { get; set; } = string.Empty;
        public string Mime { get; set; } = string.Empty;
        public string SourceType { get; set; } = string.Empty;
        public string SourcePath { get; set; } = string.Empty;
        public long Offset { get; set; }
        public long Length { get; set; }
        public string DataBase64 { get; set; } = string.Empty;
    }

    private async Task SaveWorkspaceNativeAsync(string requestId, JsonElement root)
    {
        string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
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
                OverwritePrompt = false
            };

            if (dialog.ShowDialog(this) != DialogResult.OK)
            {
                SendNativeError(requestId, "cancelled");
                return;
            }
            targetPath = dialog.FileName;
        }

        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            fullPath = Path.ChangeExtension(fullPath, ".kagyv");
        }
        string? directory = Path.GetDirectoryName(fullPath);
        if (string.IsNullOrWhiteSpace(directory))
        {
            throw new InvalidOperationException("Invalid save path.");
        }
        Directory.CreateDirectory(directory);

        string metaJsonText = "{}";
        if (root.TryGetProperty("metaJson", out JsonElement metaProp))
        {
            metaJsonText = metaProp.ValueKind == JsonValueKind.String ? (metaProp.GetString() ?? "{}") : metaProp.GetRawText();
        }

        List<NativeArchiveResourceItem> resources = new();
        if (root.TryGetProperty("resources", out JsonElement resourcesElement) && resourcesElement.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement item in resourcesElement.EnumerateArray())
            {
                resources.Add(new NativeArchiveResourceItem
                {
                    Id = ReadJsonString(item, "id"),
                    Mime = ReadJsonString(item, "mime"),
                    SourceType = ReadJsonString(item, "sourceType").ToLowerInvariant(),
                    SourcePath = ReadJsonString(item, "sourcePath"),
                    Offset = ReadJsonLong(item, "offset", 0),
                    Length = ReadJsonLong(item, "length", 0),
                    DataBase64 = ReadJsonString(item, "dataBase64")
                });
            }
        }

        if (resources.Count > 0xffff)
        {
            throw new InvalidOperationException("Too many images for .kagyv archive format (max 65535).");
        }

        await Task.Run(() =>
        {
            string tempPath = fullPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
            List<object> savedResourceIndices = new();
            try
            {
                byte[] metaBytes = System.Text.Encoding.UTF8.GetBytes(metaJsonText);
                if (metaBytes.Length == 0) throw new InvalidOperationException("Invalid workspace metadata.");

                using (FileStream fs = new(tempPath, FileMode.Create, FileAccess.Write, FileShare.None, 1024 * 1024, FileOptions.SequentialScan))
                using (BinaryWriter writer = new(fs, System.Text.Encoding.UTF8, leaveOpen: true))
                {
                    // 1. Magic Header: KGYV (4 Bytes)
                    writer.Write((byte)0x4B);
                    writer.Write((byte)0x47);
                    writer.Write((byte)0x59);
                    writer.Write((byte)0x56);

                    // 2. Version: uint16 LE (1)
                    writer.Write((ushort)1);

                    // 3. metaLength: uint32 LE
                    writer.Write((uint)metaBytes.Length);

                    // 4. metaBytes
                    writer.Write(metaBytes);

                    // 5. imageCount: uint16 LE
                    writer.Write((ushort)resources.Count);

                    // 6. Resources 流式直写（支持句柄复用与 1MB 高吞吐传输）
                    byte[] copyBuffer = new byte[1024 * 1024];
                    Dictionary<string, FileStream> openSourceStreams = new(StringComparer.OrdinalIgnoreCase);
                    long lastProgressReportTick = Environment.TickCount64;

                    try
                    {
                        for (int i = 0; i < resources.Count; i++)
                        {
                            NativeArchiveResourceItem resItem = resources[i];
                            string id = resItem.Id;
                            string mime = string.IsNullOrWhiteSpace(resItem.Mime) ? "image/png" : resItem.Mime;

                            byte[] idBytes = System.Text.Encoding.UTF8.GetBytes(id);
                            byte[] mimeBytes = System.Text.Encoding.UTF8.GetBytes(mime);
                            if (idBytes.Length > 255) throw new InvalidOperationException($"Image resource ID is too long: {id}");
                            if (mimeBytes.Length > 255) throw new InvalidOperationException($"Image resource MIME is too long: {mime}");

                            uint payloadLength = 0;
                            byte[]? inlineBytes = null;

                            if (resItem.SourceType == "slice")
                            {
                                if (string.IsNullOrWhiteSpace(resItem.SourcePath))
                                {
                                    throw new InvalidOperationException($"Archive slice sourcePath is empty for image: {id}");
                                }
                                string normSlicePath = NormalizeFilePath(resItem.SourcePath);
                                if (string.IsNullOrWhiteSpace(normSlicePath) || !File.Exists(normSlicePath))
                                {
                                    throw new FileNotFoundException($"Archive slice source file not found: {resItem.SourcePath}", resItem.SourcePath);
                                }
                                if (resItem.Length < 0 || resItem.Length > 0xffffffff) throw new InvalidOperationException($"Invalid slice length for {id}");
                                payloadLength = (uint)resItem.Length;
                            }
                            else if (resItem.SourceType == "file")
                            {
                                if (string.IsNullOrWhiteSpace(resItem.SourcePath))
                                {
                                    throw new InvalidOperationException($"File sourcePath is empty for image: {id}");
                                }
                                string normPath = NormalizeFilePath(resItem.SourcePath);
                                if (string.IsNullOrWhiteSpace(normPath))
                                {
                                    throw new InvalidOperationException($"Normalized file path is empty for image: {id}");
                                }
                                FileInfo fi = new(normPath);
                                if (!fi.Exists) throw new FileNotFoundException($"Resource file not found: {resItem.SourcePath}", resItem.SourcePath);
                                if (fi.Length > 0xffffffff) throw new InvalidOperationException($"Resource file exceeds .kagyv 4GB limit: {resItem.SourcePath}");
                                payloadLength = (uint)fi.Length;
                            }
                            else if (resItem.SourceType == "base64" || !string.IsNullOrWhiteSpace(resItem.DataBase64))
                            {
                                string rawBase64 = resItem.DataBase64;
                                int commaIdx = rawBase64.IndexOf(',');
                                if (commaIdx >= 0) rawBase64 = rawBase64[(commaIdx + 1)..];
                                inlineBytes = Convert.FromBase64String(rawBase64);
                                payloadLength = (uint)inlineBytes.Length;
                            }

                            // 写入资源头: idLen (1B), idBytes, mimeLen (1B), mimeBytes, payloadLength (4B)
                            writer.Write((byte)idBytes.Length);
                            writer.Write(idBytes);
                            writer.Write((byte)mimeBytes.Length);
                            writer.Write(mimeBytes);
                            writer.Write(payloadLength);
                            writer.Flush();

                            long dataOffset = fs.Position;
                            savedResourceIndices.Add(new
                            {
                                id,
                                offset = dataOffset,
                                length = (long)payloadLength,
                                archivePath = fullPath
                            });

                            // 流式追加资源体
                            if (payloadLength > 0)
                            {
                                if (resItem.SourceType == "slice")
                                {
                                    string normSlicePath = NormalizeFilePath(resItem.SourcePath);
                                    if (!openSourceStreams.TryGetValue(normSlicePath, out FileStream? srcFs))
                                    {
                                        srcFs = new FileStream(normSlicePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1024 * 1024, FileOptions.SequentialScan);
                                        openSourceStreams[normSlicePath] = srcFs;
                                    }
                                    srcFs.Seek(resItem.Offset, SeekOrigin.Begin);
                                    long remaining = resItem.Length;
                                    while (remaining > 0)
                                    {
                                        int readBytes = (int)Math.Min(copyBuffer.Length, remaining);
                                        int read = srcFs.Read(copyBuffer, 0, readBytes);
                                        if (read <= 0) break;
                                        fs.Write(copyBuffer, 0, read);
                                        remaining -= read;
                                    }
                                    if (remaining != 0)
                                    {
                                        throw new EndOfStreamException($"Archive slice truncated for resource {id}: {remaining} bytes remaining.");
                                    }
                                }
                                else if (resItem.SourceType == "file")
                                {
                                    string normFilePath = NormalizeFilePath(resItem.SourcePath);
                                    if (!openSourceStreams.TryGetValue(normFilePath, out FileStream? srcFs))
                                    {
                                        srcFs = new FileStream(normFilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1024 * 1024, FileOptions.SequentialScan);
                                        openSourceStreams[normFilePath] = srcFs;
                                    }
                                    srcFs.Seek(0, SeekOrigin.Begin);
                                    long remaining = payloadLength;
                                    while (remaining > 0)
                                    {
                                        int readBytes = (int)Math.Min(copyBuffer.Length, remaining);
                                        int read = srcFs.Read(copyBuffer, 0, readBytes);
                                        if (read <= 0) break;
                                        fs.Write(copyBuffer, 0, read);
                                        remaining -= read;
                                    }
                                    if (remaining != 0)
                                    {
                                        throw new EndOfStreamException($"Source file truncated for resource {id}: {remaining} bytes remaining.");
                                    }
                                }
                                else if (inlineBytes != null && inlineBytes.Length > 0)
                                {
                                    fs.Write(inlineBytes, 0, inlineBytes.Length);
                                }
                            }

                            // 进度通知
                            long nowTick = Environment.TickCount64;
                            if (nowTick - lastProgressReportTick > 60 || i == resources.Count - 1)
                            {
                                lastProgressReportTick = nowTick;
                                SendNativeEvent("saveProgress", new
                                {
                                    index = i + 1,
                                    total = resources.Count,
                                    bytesWritten = fs.Position,
                                    currentId = id
                                });
                            }
                        }
                    }
                    finally
                    {
                        foreach (FileStream s in openSourceStreams.Values)
                        {
                            try { s.Dispose(); } catch {}
                        }
                        openSourceStreams.Clear();
                    }

                    fs.Flush(true);
                }

                SafeReplaceFile(tempPath, fullPath);

                // 保存成功后，安全清理已落盘进 .kagyv 的暂存临时文件（严格限定在应用 staging 临时目录内）
                if (root.TryGetProperty("cleanStagedPaths", out JsonElement cleanPathsElement) && cleanPathsElement.ValueKind == JsonValueKind.Array)
                {
                    string stagingRoot = Path.GetFullPath(Path.Combine(GetConfiguredTempDirectory(), "staging"))
                        .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                        + Path.DirectorySeparatorChar;
                    foreach (JsonElement pathEl in cleanPathsElement.EnumerateArray())
                    {
                        try
                        {
                            string p = NormalizeFilePath(pathEl.GetString() ?? string.Empty);
                            if (string.IsNullOrWhiteSpace(p)) continue;
                            string fullCandidate = Path.GetFullPath(p);
                            if (!fullCandidate.StartsWith(stagingRoot, StringComparison.OrdinalIgnoreCase)) continue;
                            if (File.Exists(fullCandidate))
                            {
                                File.Delete(fullCandidate);
                            }
                        }
                        catch {}
                    }
                }

                long finalSize = new FileInfo(fullPath).Length;
                SendNativeSuccess(requestId, new
                {
                    ok = true,
                    path = fullPath,
                    name = Path.GetFileName(fullPath),
                    size = finalSize,
                    resourceIndices = savedResourceIndices
                });
            }
            catch (Exception ex)
            {
                try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch {}
                SendNativeError(requestId, FormatExceptionDetails(ex));
            }
        });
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

    private void CancelPhotoshopImport(string requestId, JsonElement root)
    {
        string requestedSessionId = ReadJsonString(root, "sessionId");
        bool aborted = false;
        lock (photoshopImportLock)
        {
            if (!string.IsNullOrWhiteSpace(activePhotoshopImportAbortPath) &&
                (string.IsNullOrWhiteSpace(requestedSessionId) || string.Equals(requestedSessionId, activePhotoshopImportSessionId, StringComparison.Ordinal)))
            {
                try
                {
                    File.WriteAllText(activePhotoshopImportAbortPath, "abort");
                    aborted = true;
                }
                catch { }
            }
        }
        SendNativeSuccess(requestId, new { ok = true, cancelled = aborted });
    }

    private static string ResolvePhotoshopCacheDirectory(string configuredDirectory)
    {
        return ResolveAppDirectory(configuredDirectory, "tempDirectory");
    }

    private static string CreatePhotoshopImportDirectory(string cacheDirectory)
    {
        Directory.CreateDirectory(cacheDirectory);
        string importRoot = Path.Combine(
            cacheDirectory,
            "PhotoshopImport",
            DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"));
        Directory.CreateDirectory(importRoot);
        return importRoot;
    }

    private void ImportToPhotoshop(string requestId, JsonElement root)
    {
        if (!root.TryGetProperty("files", out JsonElement filesElement) || filesElement.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidOperationException("No images were provided for Photoshop import.");
        }

        string cacheDirectory = ResolvePhotoshopCacheDirectory(ReadJsonString(root, "cacheDirectory"));
        string importRoot = CreatePhotoshopImportDirectory(cacheDirectory);
        bool openPhotoshopAfterImport = ReadJsonBool(root, "openPhotoshopAfterImport", ReadJsonBool(root, "openPhotoshop", true));

        List<PhotoshopImportItem> imageItems = new();
        int index = 0;
        foreach (JsonElement fileElement in filesElement.EnumerateArray())
        {
            string customLayerName = ReadJsonString(fileElement, "layerName").Trim();
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                string fn = ReadJsonString(fileElement, "filename").Trim();
                if (!string.IsNullOrWhiteSpace(fn))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(fn);
                }
            }

            string existingPath = Environment.ExpandEnvironmentVariables(ReadJsonString(fileElement, "path").Trim());
            if (!string.IsNullOrWhiteSpace(existingPath) && Path.IsPathFullyQualified(existingPath))
            {
                string fullExistingPath = Path.GetFullPath(existingPath);
                if (File.Exists(fullExistingPath) && FolderImageExtensions.Contains(Path.GetExtension(fullExistingPath)))
                {
                    if (string.IsNullOrWhiteSpace(customLayerName))
                    {
                        customLayerName = Path.GetFileNameWithoutExtension(fullExistingPath);
                    }
                    imageItems.Add(new PhotoshopImportItem { path = fullExistingPath, layerName = customLayerName });
                    index++;
                    continue;
                }
            }

            string dataBase64 = ReadJsonString(fileElement, "dataBase64");
            if (string.IsNullOrWhiteSpace(dataBase64)) continue;
            int commaIndex = dataBase64.IndexOf(',');
            if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];

            string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(fileElement, "filename")));
            if (string.IsNullOrWhiteSpace(filename))
            {
                filename = "AI_Gen_" + index.ToString("000") + ".png";
            }
            if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
            {
                filename += GetImageExtensionFromMime(ReadJsonString(fileElement, "mimeType"));
            }

            string outputPath = GetUniqueFilePath(Path.Combine(importRoot, filename));
            File.WriteAllBytes(outputPath, Convert.FromBase64String(dataBase64));
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                customLayerName = Path.GetFileNameWithoutExtension(filename);
            }
            imageItems.Add(new PhotoshopImportItem { path = outputPath, layerName = customLayerName });
            index++;
        }

        if (imageItems.Count == 0)
        {
            throw new InvalidOperationException("No valid image data was provided for Photoshop import.");
        }

        string templatePath = Path.Combine(appFilesDirectory, "assets", "import-to-ps.jsx");
        if (!File.Exists(templatePath))
        {
            throw new FileNotFoundException("Photoshop import script is missing.", templatePath);
        }

        string sessionId = ReadJsonString(root, "sessionId");
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            sessionId = Guid.NewGuid().ToString("N");
        }

        string resultPath = Path.Combine(importRoot, "import-result.txt");
        string progressPath = Path.Combine(importRoot, "import-progress.txt");
        string abortPath = Path.Combine(importRoot, "import-abort.txt");

        lock (photoshopImportLock)
        {
            activePhotoshopImportSessionId = sessionId;
            activePhotoshopImportAbortPath = abortPath;
        }

        string scriptText = File.ReadAllText(templatePath, Encoding.UTF8);

        List<string> jsxItems = new();
        string firstImagePath = "";
        foreach (PhotoshopImportItem item in imageItems)
        {
            string p = item.path;
            string l = item.layerName;
            if (string.IsNullOrEmpty(firstImagePath)) firstImagePath = p;
            string pathJson = JsonSerializer.Serialize(p);
            string layerNameJson = JsonSerializer.Serialize(l);
            jsxItems.Add($"{{ path: {pathJson}, layerName: {layerNameJson} }}");
        }
        string pathList = string.Join(",\n", jsxItems);
        scriptText = scriptText
            .Replace("__KAGUYA_IMAGE_PATH__", EscapeJsxLiteral(firstImagePath))
            .Replace("__KAGUYA_IMAGE_PATH_LIST__", pathList)
            .Replace("__KAGUYA_RESULT_PATH__", EscapeJsxLiteral(resultPath))
            .Replace("__KAGUYA_PROGRESS_PATH__", EscapeJsxLiteral(progressPath))
            .Replace("__KAGUYA_ABORT_PATH__", EscapeJsxLiteral(abortPath));
        if (ContainsPhotoshopTemplatePlaceholder(scriptText))
        {
            throw new InvalidOperationException("Photoshop import script placeholders were not replaced. Please rebuild with the latest package script.");
        }

        string scriptPath = Path.Combine(importRoot, "import-to-ps-run.jsx");
        File.WriteAllText(scriptPath, scriptText, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        FileInfo scriptInfo = new(scriptPath);
        if (!scriptInfo.Exists || scriptInfo.Length <= 0)
        {
            throw new InvalidOperationException("Photoshop import script was not written correctly.");
        }

        StartPhotoshopScript(scriptPath);

        DateTime deadline = DateTime.Now.AddSeconds(180);
        while (DateTime.Now < deadline)
        {
            if (File.Exists(resultPath))
            {
                string resultText = "";
                try
                {
                    using FileStream fs = new(resultPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    using StreamReader sr = new(fs, Encoding.UTF8);
                    resultText = sr.ReadToEnd();
                }
                catch { }

                if (!string.IsNullOrWhiteSpace(resultText))
                {
                    lock (photoshopImportLock)
                    {
                        if (string.Equals(activePhotoshopImportSessionId, sessionId, StringComparison.Ordinal))
                        {
                            activePhotoshopImportSessionId = null;
                            activePhotoshopImportAbortPath = null;
                        }
                    }

                    if (resultText.StartsWith("error:", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(resultText[6..]);
                    }

                    bool isAborted = resultText.StartsWith("aborted:", StringComparison.OrdinalIgnoreCase);
                    int importedCount = imageItems.Count;
                    JsonElement parsedResultElement = default;
                    string payloadJson = isAborted ? resultText[8..] : (resultText.StartsWith("success:", StringComparison.OrdinalIgnoreCase) ? resultText[8..] : "");
                    if (!string.IsNullOrWhiteSpace(payloadJson))
                    {
                        try
                        {
                            using JsonDocument resultDocument = JsonDocument.Parse(payloadJson);
                            parsedResultElement = resultDocument.RootElement.Clone();
                            if (parsedResultElement.TryGetProperty("imported", out JsonElement importedElement) &&
                                importedElement.TryGetInt32(out int parsedImported))
                            {
                                importedCount = parsedImported;
                            }
                        }
                        catch
                        {
                            importedCount = imageItems.Count;
                        }
                    }

                    // 关键时序：所有图片完全导入成功之后，才根据配置唤醒激活 Photoshop 窗口
                    if (!isAborted && openPhotoshopAfterImport)
                    {
                        TryActivatePhotoshopWindow();
                    }

                    SendNativeSuccess(requestId, new {
                        sessionId,
                        cancelled = isAborted,
                        imported = importedCount,
                        requested = imageItems.Count,
                        result = resultText,
                        details = parsedResultElement.ValueKind != JsonValueKind.Undefined ? parsedResultElement : (object)null,
                        cacheDirectory,
                        importDirectory = importRoot
                    });
                    return;
                }
            }
            Thread.Sleep(50);
        }
        lock (photoshopImportLock)
        {
            if (string.Equals(activePhotoshopImportSessionId, sessionId, StringComparison.Ordinal))
            {
                activePhotoshopImportSessionId = null;
                activePhotoshopImportAbortPath = null;
            }
        }
        throw new TimeoutException("Photoshop import timed out (no completion signal received within 180 seconds). Please check if Photoshop is unresponsive or blocked by a dialog.");
    }

    private void ImportToPhotoshopDocument(string requestId, JsonElement root)
    {
        if (!root.TryGetProperty("files", out JsonElement filesElement) || filesElement.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidOperationException("No images were provided for Photoshop document import.");
        }

        string cacheDirectory = ResolvePhotoshopCacheDirectory(ReadJsonString(root, "cacheDirectory"));
        string importRoot = CreatePhotoshopImportDirectory(cacheDirectory);
        bool openPhotoshopAfterImport = ReadJsonBool(root, "openPhotoshopAfterImport", ReadJsonBool(root, "openPhotoshop", true));

        List<PhotoshopImportItem> fileItems = new();
        int index = 0;
        foreach (JsonElement fileElement in filesElement.EnumerateArray())
        {
            string customLayerName = ReadJsonString(fileElement, "layerName").Trim();
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                string fn = ReadJsonString(fileElement, "filename").Trim();
                if (!string.IsNullOrWhiteSpace(fn))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(fn);
                }
            }

            string existingPath = Environment.ExpandEnvironmentVariables(ReadJsonString(fileElement, "path").Trim());
            string documentName = ReadJsonString(fileElement, "documentName").Trim();
            string finalPath = "";

            if (!string.IsNullOrWhiteSpace(existingPath) && Path.IsPathFullyQualified(existingPath))
            {
                string fullExistingPath = Path.GetFullPath(existingPath);
                if (File.Exists(fullExistingPath) && FolderImageExtensions.Contains(Path.GetExtension(fullExistingPath)))
                {
                    finalPath = fullExistingPath;
                    if (string.IsNullOrWhiteSpace(customLayerName))
                    {
                        customLayerName = Path.GetFileNameWithoutExtension(fullExistingPath);
                    }
                }
            }

            if (string.IsNullOrWhiteSpace(finalPath))
            {
                string dataBase64 = ReadJsonString(fileElement, "dataBase64");
                if (string.IsNullOrWhiteSpace(dataBase64))
                {
                    index++;
                    continue;
                }
                int commaIndex = dataBase64.IndexOf(',');
                if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];

                string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(fileElement, "filename")));
                if (string.IsNullOrWhiteSpace(filename))
                {
                    filename = "AI_Gen_" + index.ToString("000") + ".png";
                }
                if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
                {
                    filename += GetImageExtensionFromMime(ReadJsonString(fileElement, "mimeType"));
                }

                string outputPath = GetUniqueFilePath(Path.Combine(importRoot, filename));
                File.WriteAllBytes(outputPath, Convert.FromBase64String(dataBase64));
                finalPath = outputPath;
                if (string.IsNullOrWhiteSpace(customLayerName))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(filename);
                }
            }

            if (!string.IsNullOrWhiteSpace(finalPath))
            {
                fileItems.Add(new PhotoshopImportItem { path = finalPath, documentName = documentName, layerName = customLayerName });
            }
            index++;
        }

        if (fileItems.Count == 0)
        {
            throw new InvalidOperationException("No valid image data was provided for Photoshop document import.");
        }

        string templatePath = Path.Combine(appFilesDirectory, "assets", "import-to-ps-document.jsx");
        if (!File.Exists(templatePath))
        {
            throw new FileNotFoundException("Photoshop document import script is missing.", templatePath);
        }

        string sessionId = ReadJsonString(root, "sessionId");
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            sessionId = Guid.NewGuid().ToString("N");
        }

        string resultPath = Path.Combine(importRoot, "import-result.txt");
        string progressPath = Path.Combine(importRoot, "import-progress.txt");
        string abortPath = Path.Combine(importRoot, "import-abort.txt");

        lock (photoshopImportLock)
        {
            activePhotoshopImportSessionId = sessionId;
            activePhotoshopImportAbortPath = abortPath;
        }

        string scriptText = File.ReadAllText(templatePath, Encoding.UTF8);
        
        List<string> jsxItems = new();
        foreach (PhotoshopImportItem item in fileItems)
        {
            string pathJson = JsonSerializer.Serialize(item.path);
            string docNameJson = JsonSerializer.Serialize(item.documentName);
            string layerNameJson = JsonSerializer.Serialize(item.layerName);
            jsxItems.Add($"{{ path: {pathJson}, documentName: {docNameJson}, layerName: {layerNameJson} }}");
        }
        string pathList = string.Join(",\n", jsxItems);
        
        scriptText = scriptText
            .Replace("__KAGUYA_IMAGE_PATH_LIST__", pathList)
            .Replace("__KAGUYA_RESULT_PATH__", EscapeJsxLiteral(resultPath))
            .Replace("__KAGUYA_PROGRESS_PATH__", EscapeJsxLiteral(progressPath))
            .Replace("__KAGUYA_ABORT_PATH__", EscapeJsxLiteral(abortPath));
        
        if (scriptText.Contains("__KAGUYA_", StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Photoshop document import script placeholders were not replaced.");
        }

        string scriptPath = Path.Combine(importRoot, "import-to-ps-document-run.jsx");
        File.WriteAllText(scriptPath, scriptText, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        FileInfo scriptInfo = new(scriptPath);
        if (!scriptInfo.Exists || scriptInfo.Length <= 0)
        {
            throw new InvalidOperationException("Photoshop document import script was not written correctly.");
        }

        StartPhotoshopScript(scriptPath);

        DateTime deadline = DateTime.Now.AddSeconds(180);
        while (DateTime.Now < deadline)
        {
            if (File.Exists(resultPath))
            {
                string resultText = "";
                try
                {
                    using FileStream fs = new(resultPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    using StreamReader sr = new(fs, Encoding.UTF8);
                    resultText = sr.ReadToEnd();
                }
                catch { }

                if (!string.IsNullOrWhiteSpace(resultText))
                {
                    lock (photoshopImportLock)
                    {
                        if (string.Equals(activePhotoshopImportSessionId, sessionId, StringComparison.Ordinal))
                        {
                            activePhotoshopImportSessionId = null;
                            activePhotoshopImportAbortPath = null;
                        }
                    }

                    if (resultText.StartsWith("error:", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(resultText[6..]);
                    }

                    bool isAborted = resultText.StartsWith("aborted:", StringComparison.OrdinalIgnoreCase);
                    int importedCount = fileItems.Count;
                    JsonElement parsedResultElement = default;
                    string payloadJson = isAborted ? resultText[8..] : (resultText.StartsWith("success:", StringComparison.OrdinalIgnoreCase) ? resultText[8..] : "");
                    if (!string.IsNullOrWhiteSpace(payloadJson))
                    {
                        try
                        {
                            using JsonDocument resultDocument = JsonDocument.Parse(payloadJson);
                            parsedResultElement = resultDocument.RootElement.Clone();
                            if (parsedResultElement.TryGetProperty("imported", out JsonElement importedElement) &&
                                importedElement.TryGetInt32(out int parsedImported))
                            {
                                importedCount = parsedImported;
                            }
                        }
                        catch
                        {
                            importedCount = fileItems.Count;
                        }
                    }

                    // 关键时序：所有图片完全导入成功之后，才根据配置唤醒激活 Photoshop 窗口
                    if (!isAborted && openPhotoshopAfterImport)
                    {
                        TryActivatePhotoshopWindow();
                    }

                    SendNativeSuccess(requestId, new {
                        sessionId,
                        cancelled = isAborted,
                        imported = importedCount,
                        requested = fileItems.Count,
                        result = resultText,
                        details = parsedResultElement.ValueKind != JsonValueKind.Undefined ? parsedResultElement : (object)null,
                        cacheDirectory,
                        importDirectory = importRoot
                    });
                    return;
                }
            }
            Thread.Sleep(50);
        }
        lock (photoshopImportLock)
        {
            if (string.Equals(activePhotoshopImportSessionId, sessionId, StringComparison.Ordinal))
            {
                activePhotoshopImportSessionId = null;
                activePhotoshopImportAbortPath = null;
            }
        }
        throw new TimeoutException("Photoshop document import timed out (no completion signal received within 180 seconds). Please check if Photoshop is unresponsive or blocked by a dialog.");
    }

    private static bool ContainsPhotoshopTemplatePlaceholder(string scriptText)
    {
        if (string.IsNullOrEmpty(scriptText)) return false;
        if (scriptText.Contains("__KAGUYA_", StringComparison.Ordinal)) return true;
        string compactText = scriptText.Replace(" ", string.Empty).Replace("\t", string.Empty).Replace("\r", string.Empty).Replace("\n", string.Empty);
        return compactText.Contains("varimagePath=\"{", StringComparison.Ordinal) ||
            compactText.Contains("varresultPath=\"{", StringComparison.Ordinal);
    }

    private static readonly string[] PhotoshopProgIdCandidates = new[]
    {
        "Photoshop.Application",
        "Photoshop.Application.BETA.1",
        "Photoshop.Application.BETA",
        "Photoshop.Application.210.1",
        "Photoshop.Application.200.1",
        "Photoshop.Application.160"
    };

    private static object? GetActiveComObject(string progId)
    {
        try
        {
            CLSIDFromProgID(progId, out Guid clsid);
            GetActiveObject(ref clsid, IntPtr.Zero, out object obj);
            return obj;
        }
        catch
        {
            return null;
        }
    }

    private void StartPhotoshopScript(string scriptPath)
    {
        // 1. 优先尝试从已运行的 Photoshop 实例中通过 COM 纯后台静默派发！
        // 耗时 < 5ms，ROT 命中则直接调用 DoJavaScript 执行，未命中瞬间返回 false，绝不挂起卡死！
        if (RunPhotoshopScriptSilentlyViaCom(scriptPath))
        {
            return;
        }

        // 2. 如果 COM 连接未命中（Photoshop 桌面客户端默认未注册到 ROT），降级通过 ShellExecute 派发给已运行的 Photoshop
        // 必须使用 UseShellExecute = true 配合 WindowStyle = Minimized，Windows Shell 才会利用 DDE/IPC 将脚本参数正确转发给已存在的 Photoshop 窗口，且不会弹出阻断焦点的前台窗口！
        string? photoshopExe = FindPhotoshopExecutable();
        if (!string.IsNullOrWhiteSpace(photoshopExe))
        {
            ProcessStartInfo startInfo = new(photoshopExe)
            {
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Minimized
            };
            startInfo.ArgumentList.Add(scriptPath);
            Process.Start(startInfo);
            return;
        }

        Process.Start(new ProcessStartInfo(scriptPath)
        {
            UseShellExecute = true,
            WindowStyle = ProcessWindowStyle.Minimized
        });
    }

    private static bool RunPhotoshopScriptSilentlyViaCom(string scriptPath)
    {
        try
        {
            // 从 ROT 快速获取已运行的 Photoshop COM 对象实例（几毫秒内返回）
            // 绝不调用 Activator.CreateInstance！当 Photoshop 已在运行或未以管理员提权时，CreateInstance 会在 DCOM 中死锁阻塞 30~90 秒！
            object? photoshopApp = null;
            foreach (string candidate in PhotoshopProgIdCandidates)
            {
                photoshopApp = GetActiveComObject(candidate);
                if (photoshopApp != null) break;
            }

            if (photoshopApp == null)
            {
                return false;
            }

            Type photoshopType = photoshopApp.GetType();
            string evalCommand = $"$.evalFile('{scriptPath.Replace("\\", "/")}')";

            // 在后台任务中调用 Photoshop 标准 COM 接口 DoJavaScript
            Task comTask = Task.Run(() =>
            {
                photoshopType.InvokeMember(
                    "DoJavaScript",
                    BindingFlags.InvokeMethod,
                    null,
                    photoshopApp,
                    new object[] { evalCommand });
            });

            // 快速等待 200ms 检测 COM 调用是否立即抛错（如 RPC 通信失败或方法不支持）
            // 如果 200ms 内出现 Fault 异常，则判定 COM 失败降级走 ShellExecute
            bool waitCompleted = comTask.Wait(200);
            if (waitCompleted && comTask.IsFaulted)
            {
                return false;
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    private static void TryActivatePhotoshopWindow()
    {
        try
        {
            Task.Run(async () =>
            {
                for (int attempt = 0; attempt < 3; attempt++)
                {
                    bool activated = false;
                    foreach (Process process in Process.GetProcessesByName("Photoshop"))
                    {
                        process.Refresh();
                        IntPtr handle = process.MainWindowHandle;
                        if (handle == IntPtr.Zero) continue;
                        if (IsIconic(handle)) ShowWindowAsync(handle, 9);
                        else ShowWindowAsync(handle, 5);
                        SwitchToThisWindow(handle, true);
                        SetForegroundWindow(handle);
                        activated = true;
                        break;
                    }
                    if (activated)
                    {
                        if (attempt == 0) await Task.Delay(120);
                        else break;
                    }
                    else
                    {
                        await Task.Delay(150);
                    }
                }
            });
        }
        catch
        {
            // Best effort only.
        }
    }

    private static string? FindPhotoshopExecutable()
    {
        try
        {
            foreach (Process p in Process.GetProcessesByName("Photoshop"))
            {
                try
                {
                    string? fn = p.MainModule?.FileName;
                    if (!string.IsNullOrWhiteSpace(fn) && File.Exists(fn)) return fn;
                }
                catch {}
            }
        }
        catch {}

        try
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe");
            string? regPath = key?.GetValue("") as string;
            if (!string.IsNullOrWhiteSpace(regPath) && File.Exists(regPath)) return regPath;
        }
        catch {}

        try
        {
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string adobeRoot = Path.Combine(programFiles, "Adobe");
            if (Directory.Exists(adobeRoot))
            {
                foreach (string subDir in Directory.EnumerateDirectories(adobeRoot, "Adobe Photoshop*"))
                {
                    string exe = Path.Combine(subDir, "Photoshop.exe");
                    if (File.Exists(exe)) return exe;
                }
            }
        }
        catch {}

        return null;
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

    private void LoadGoogleTokenState()
    {
        try
        {
            if (!File.Exists(googleTokenFile)) return;
            string text = File.ReadAllText(googleTokenFile, Encoding.UTF8);
            GoogleTokenState? state = JsonSerializer.Deserialize<GoogleTokenState>(text);
            if (state != null)
            {
                googleTokenState = state;
            }
        }
        catch
        {
            googleTokenState = new GoogleTokenState();
        }
    }

    private void SaveGoogleTokenState()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(googleTokenFile)!);
            string json = JsonSerializer.Serialize(googleTokenState, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(googleTokenFile, json, Encoding.UTF8);
        }
        catch
        {
            // Ignore credential cache write failures; the user can still log in again next run.
        }
    }

    private static string ProtectString(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        byte[] bytes = Encoding.UTF8.GetBytes(value);
        byte[] protectedBytes = ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser);
        return Convert.ToBase64String(protectedBytes);
    }

    private static string UnprotectString(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        try
        {
            byte[] bytes = Convert.FromBase64String(value);
            byte[] plain = ProtectedData.Unprotect(bytes, null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(plain);
        }
        catch
        {
            return string.Empty;
        }
    }

    private static long NowMs()
    {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    private static void SafeOpenDirectoryOrUrl(string path)
    {
        try
        {
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        }
        catch
        {
            try
            {
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                {
                    // Escape basic ampersands for cmd.exe
                    string escapedPath = path.Replace("&", "^&");
                    Process.Start(new ProcessStartInfo("cmd", $"/c start \"\" \"{escapedPath}\"") { CreateNoWindow = true });
                }
                else
                {
                    throw;
                }
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException("Failed to open directory or url automatically. Path: " + path, ex);
            }
        }
    }

    private Dictionary<string, object?> GetGoogleDriveStatusPayload()
    {
        bool connected = !string.IsNullOrWhiteSpace(googleTokenState.RefreshTokenProtected);
        return new Dictionary<string, object?>
        {
            ["connected"] = connected,
            ["userEmail"] = googleTokenState.UserEmail ?? string.Empty,
            ["fileId"] = googleTokenState.FileId ?? string.Empty,
            ["lastSync"] = googleTokenState.LastSyncUnixMs > 0 ? googleTokenState.LastSyncUnixMs : null
        };
    }

    private async Task<Dictionary<string, object?>> StartGoogleDriveLoginAsync()
    {
        if (string.IsNullOrWhiteSpace(GoogleClientId) ||
            GoogleClientId.StartsWith("YOUR_GOOGLE_CLIENT_", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(GoogleClientSecret) ||
            GoogleClientSecret.StartsWith("YOUR_GOOGLE_CLIENT_", StringComparison.OrdinalIgnoreCase))
        {
            return new Dictionary<string, object?>
            {
                ["ok"] = false,
                ["error"] = "Google OAuth credentials are not configured in this build. Place client_secret.json in project root and rebuild."
            };
        }

        if (googleOAuthInProgress)
        {
            throw new InvalidOperationException("Google OAuth login is already in progress.");
        }

        googleOAuthInProgress = true;
        try
        {
            string state = CreateRandomBase64Url(32);
            string verifier = CreateRandomBase64Url(64);
            string challenge = ToBase64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

            using HttpListener listener = new();
            listener.Prefixes.Add("http://127.0.0.1:" + GoogleOAuthLoopbackPort + "/");
            try
            {
                listener.Start();
            }
            catch (HttpListenerException ex) when (ex.NativeErrorCode == 32 || ex.NativeErrorCode == 183)
            {
                throw new InvalidOperationException("Google OAuth callback port http://localhost:38438 is already in use. Close any old Kaguya Canvas login window or the app using this port, then try again.", ex);
            }

            string authUrl = "https://accounts.google.com/o/oauth2/v2/auth" +
                "?client_id=" + Uri.EscapeDataString(GoogleClientId) +
                "&redirect_uri=" + Uri.EscapeDataString(GoogleRedirectUri) +
                "&response_type=code" +
                "&scope=" + Uri.EscapeDataString(GoogleScope) +
                "&access_type=offline" +
                "&prompt=consent" +
                "&code_challenge=" + Uri.EscapeDataString(challenge) +
                "&code_challenge_method=S256" +
                "&state=" + Uri.EscapeDataString(state);

            SafeOpenDirectoryOrUrl(authUrl);

            Task<HttpListenerContext> callbackTask = listener.GetContextAsync();
            Task timeoutTask = Task.Delay(TimeSpan.FromMinutes(3));
            Task completed = await Task.WhenAny(callbackTask, timeoutTask);
            if (completed != callbackTask)
            {
                throw new TimeoutException("Google login timed out.");
            }

            HttpListenerContext context = await callbackTask;
            string code = context.Request.QueryString["code"] ?? string.Empty;
            string callbackState = context.Request.QueryString["state"] ?? string.Empty;
            string error = context.Request.QueryString["error"] ?? string.Empty;

            if (!string.IsNullOrWhiteSpace(error))
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization failed. You can close this window and return to Kaguya Canvas.");
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = error };
            }
            if (string.IsNullOrWhiteSpace(code) || callbackState != state)
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization callback is invalid. You can close this window and return to Kaguya Canvas.");
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid Google OAuth callback." };
            }

            bool ok = await ExchangeGoogleCodeForLongLivedTokenAsync(code, verifier);
            string callbackMessage = ok
                ? "Google Drive login is complete. You can close this window and return to Kaguya Canvas."
                : (lastGoogleLoginError == "MISSING_DRIVE_SCOPE"
                    ? "Google Drive permission was not granted. Please close this window, retry login, and check the Google Drive permission box on the consent screen."
                    : "Google login failed. Please confirm the OAuth client can issue offline desktop credentials.");
            await WriteOAuthCallbackPageAsync(context, callbackMessage);

            return new Dictionary<string, object?>
            {
                ["ok"] = ok,
                ["error"] = ok
                    ? string.Empty
                    : (!string.IsNullOrWhiteSpace(lastGoogleLoginError)
                        ? lastGoogleLoginError
                        : "Unable to exchange Google authorization code for long-lived credentials.")
            };
        }
        finally
        {
            googleOAuthInProgress = false;
        }
    }

    private async Task<bool> ExchangeGoogleCodeForLongLivedTokenAsync(string code, string verifier)
    {
        lastGoogleLoginError = string.Empty;
        try
        {
            using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = GoogleClientId,
                    ["client_secret"] = GoogleClientSecret,
                    ["code"] = code,
                    ["code_verifier"] = verifier,
                    ["grant_type"] = "authorization_code",
                    ["redirect_uri"] = GoogleRedirectUri
                })
            };

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                return false;
            }

            using JsonDocument document = JsonDocument.Parse(body);
            JsonElement root = document.RootElement;
            string access = ReadJsonString(root, "access_token");
            string refresh = ReadJsonString(root, "refresh_token");
            string grantedScope = ReadJsonString(root, "scope");
            int expires = ReadJsonInt(root, "expires_in", 3600);
            if (!grantedScope.Split(' ', StringSplitOptions.RemoveEmptyEntries).Contains("https://www.googleapis.com/auth/drive.file", StringComparer.OrdinalIgnoreCase))
            {
                lastGoogleLoginError = "MISSING_DRIVE_SCOPE";
                return false;
            }
            if (string.IsNullOrWhiteSpace(refresh) && string.IsNullOrWhiteSpace(googleTokenState.RefreshTokenProtected))
            {
                return false;
            }

            if (!string.IsNullOrWhiteSpace(refresh))
            {
                googleTokenState.RefreshTokenProtected = ProtectString(refresh);
            }
            googleTokenState.AccessTokenProtected = ProtectString(access);
            googleTokenState.ExpiresAtUnixMs = NowMs() + Math.Max(60, expires - 60) * 1000L;
            await FillGoogleUserInfoAsync(access);
            SaveGoogleTokenState();
            return true;
        }
        catch
        {
            return false;
        }
    }

    private async Task FillGoogleUserInfoAsync(string accessToken)
    {
        if (string.IsNullOrWhiteSpace(accessToken)) return;
        try
        {
            using HttpRequestMessage request = new(HttpMethod.Get, "https://www.googleapis.com/oauth2/v2/userinfo");
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + accessToken);
            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            if (!response.IsSuccessStatusCode) return;
            string body = await response.Content.ReadAsStringAsync();
            using JsonDocument document = JsonDocument.Parse(body);
            googleTokenState.UserEmail = ReadJsonString(document.RootElement, "email");
        }
        catch
        {
            // Email is nice to show but not required for Drive sync.
        }
    }

    private async Task<string> EnsureGoogleAccessTokenAsync()
    {
        string access = UnprotectString(googleTokenState.AccessTokenProtected ?? string.Empty);
        if (!string.IsNullOrWhiteSpace(access) && googleTokenState.ExpiresAtUnixMs > NowMs() + 2 * 60 * 1000)
        {
            return access;
        }

        string refresh = UnprotectString(googleTokenState.RefreshTokenProtected ?? string.Empty);
        if (string.IsNullOrWhiteSpace(refresh)) return string.Empty;

        try
        {
            using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = GoogleClientId,
                    ["client_secret"] = GoogleClientSecret,
                    ["refresh_token"] = refresh,
                    ["grant_type"] = "refresh_token"
                })
            };

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode) return string.Empty;
            using JsonDocument document = JsonDocument.Parse(body);
            JsonElement root = document.RootElement;
            access = ReadJsonString(root, "access_token");
            int expires = ReadJsonInt(root, "expires_in", 3600);
            googleTokenState.AccessTokenProtected = ProtectString(access);
            googleTokenState.ExpiresAtUnixMs = NowMs() + Math.Max(60, expires - 60) * 1000L;
            SaveGoogleTokenState();
            return access;
        }
        catch
        {
            return "__ERR_NETWORK__";
        }
    }

    private async Task<string> GoogleApiAsync(HttpMethod method, string url, string? body = null, string contentType = "application/json")
    {
        try
        {
            string token = await EnsureGoogleAccessTokenAsync();
            if (token == "__ERR_NETWORK__")
            {
                return "{\"ok\":false,\"error\":" + JsonSerializer.Serialize("Unable to connect to Google servers (SSL handshake failed). Please check your network and proxy/VPN settings.") + "}";
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return "{\"ok\":false,\"auth\":false,\"error\":\"Google Drive is not logged in or authorization expired.\"}";
            }

            using HttpRequestMessage request = new(method, url);
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
            if (body != null)
            {
                request.Content = new StringContent(body, Encoding.UTF8, contentType);
            }

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                return "{\"ok\":false,\"status\":" + (int)response.StatusCode + ",\"error\":" + JsonSerializer.Serialize(text.Length > 300 ? text[..300] : text) + "}";
            }
            return text;
        }
        catch (Exception ex)
        {
            return "{\"ok\":false,\"error\":" + JsonSerializer.Serialize("Unable to connect to Google servers: " + ex.Message + ". Please check your network and proxy/VPN settings.") + "}";
        }
    }

    private async Task<string?> FindGoogleConfigFileAsync()
    {
        try
        {
            string query = Uri.EscapeDataString("name='" + GoogleConfigFileName + "' and trashed=false");
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + query + "&fields=files(id,name)");
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal)) return null;
            using JsonDocument document = JsonDocument.Parse(text);
            JsonElement files = document.RootElement.GetProperty("files");
            return files.GetArrayLength() > 0 ? ReadJsonString(files[0], "id") : null;
        }
        catch
        {
            return null;
        }
    }

    private async Task<Dictionary<string, object?>> UploadGoogleConfigAsync(string json)
    {
        try
        {
            string token = await EnsureGoogleAccessTokenAsync();
            if (token == "__ERR_NETWORK__")
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Unable to connect to Google servers (SSL handshake failed). Please check your network and proxy/VPN settings." };
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["auth"] = false, ["error"] = "Google Drive is not logged in or authorization expired." };
            }

            string? fileId = string.IsNullOrWhiteSpace(googleTokenState.FileId) ? await FindGoogleConfigFileAsync() : googleTokenState.FileId;
            using HttpRequestMessage request = CreateGoogleConfigUploadRequest(fileId, json);
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                return new Dictionary<string, object?>
                {
                    ["ok"] = false,
                    ["status"] = (int)response.StatusCode,
                    ["error"] = text.Length > 300 ? text[..300] : text
                };
            }

            if (string.IsNullOrWhiteSpace(fileId))
            {
                try
                {
                    using JsonDocument document = JsonDocument.Parse(text);
                    googleTokenState.FileId = ReadJsonString(document.RootElement, "id");
                }
                catch
                {
                    googleTokenState.FileId = string.Empty;
                }
            }
            else
            {
                googleTokenState.FileId = fileId;
            }
            googleTokenState.LastSyncUnixMs = NowMs();
            SaveGoogleTokenState();
            return new Dictionary<string, object?> { ["ok"] = true };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?>
            {
                ["ok"] = false,
                ["error"] = "Unable to connect to Google servers: " + ex.Message + ". Please check your network and proxy/VPN settings."
            };
        }
    }

    private static HttpRequestMessage CreateGoogleConfigUploadRequest(string? fileId, string json)
    {
        if (!string.IsNullOrWhiteSpace(fileId))
        {
            return new HttpRequestMessage(new HttpMethod("PATCH"), "https://www.googleapis.com/upload/drive/v3/files/" + fileId + "?uploadType=media")
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            };
        }

        string boundary = "kaguyav_boundary_" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        string multipart = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            JsonSerializer.Serialize(new { name = GoogleConfigFileName }) +
            "\r\n--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            json +
            "\r\n--" + boundary + "--";
        HttpRequestMessage request = new(HttpMethod.Post, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        {
            Content = new StringContent(multipart, Encoding.UTF8)
        };
        request.Content.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse("multipart/related; boundary=" + boundary);
        return request;
    }

    private async Task<Dictionary<string, object?>> DownloadGoogleConfigAsync()
    {
        try
        {
            string? fileId = string.IsNullOrWhiteSpace(googleTokenState.FileId) ? await FindGoogleConfigFileAsync() : googleTokenState.FileId;
            if (string.IsNullOrWhiteSpace(fileId))
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["missing"] = true, ["error"] = "No Google Drive config file found." };
            }

            googleTokenState.FileId = fileId;
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media");
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }

            try
            {
                using JsonDocument document = JsonDocument.Parse(text);
                googleTokenState.LastSyncUnixMs = NowMs();
                SaveGoogleTokenState();
                return new Dictionary<string, object?>
                {
                    ["ok"] = true,
                    ["config"] = document.RootElement.Clone()
                };
            }
            catch (Exception ex)
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Failed to parse Google Drive config file: " + ex.Message };
            }
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?>
            {
                ["ok"] = false,
                ["error"] = "Unable to connect to Google servers: " + ex.Message + ". Please check your network and proxy/VPN settings."
            };
        }
    }

    private static HttpRequestMessage CreateGoogleFileUploadRequest(string? fileId, string fileName, string json)
    {
        if (!string.IsNullOrWhiteSpace(fileId))
        {
            return new HttpRequestMessage(new HttpMethod("PATCH"), "https://www.googleapis.com/upload/drive/v3/files/" + fileId + "?uploadType=media")
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            };
        }

        string boundary = "kaguyav_boundary_" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        string multipart = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            JsonSerializer.Serialize(new { name = fileName }) +
            "\r\n--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            json +
            "\r\n--" + boundary + "--";
        HttpRequestMessage request = new(HttpMethod.Post, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        {
            Content = new StringContent(multipart, Encoding.UTF8)
        };
        request.Content.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse("multipart/related; boundary=" + boundary);
        return request;
    }

    private async Task<Dictionary<string, object?>> ListGoogleDriveFilesAsync()
    {
        try
        {
            string query = Uri.EscapeDataString("trashed=false and (name contains 'kaguyav-canvas' or name contains 'kaguya')");
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + query + "&fields=files(id,name,size,createdTime,modifiedTime,description)&orderBy=modifiedTime%20desc");
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }

            using JsonDocument document = JsonDocument.Parse(text);
            JsonElement files = document.RootElement.GetProperty("files");
            return new Dictionary<string, object?>
            {
                ["ok"] = true,
                ["files"] = files.Clone()
            };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private async Task<Dictionary<string, object?>> DeleteGoogleDriveFileAsync(string fileId)
    {
        if (string.IsNullOrWhiteSpace(fileId)) return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid file ID" };
        try
        {
            string text = await GoogleApiAsync(HttpMethod.Delete, "https://www.googleapis.com/drive/v3/files/" + fileId);
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }
            if (fileId == googleTokenState.FileId)
            {
                googleTokenState.FileId = string.Empty;
                SaveGoogleTokenState();
            }
            return new Dictionary<string, object?> { ["ok"] = true };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private async Task<Dictionary<string, object?>> DownloadGoogleConfigByIdAsync(string fileId)
    {
        if (string.IsNullOrWhiteSpace(fileId)) return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid file ID" };
        try
        {
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media");
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }
            using JsonDocument document = JsonDocument.Parse(text);
            return new Dictionary<string, object?>
            {
                ["ok"] = true,
                ["config"] = document.RootElement.Clone()
            };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private async Task<Dictionary<string, object?>> GoogleDriveAutoBackupAsync(string json, string dateStr, int maxDays)
    {
        if (maxDays <= 0) maxDays = 15;
        if (string.IsNullOrWhiteSpace(dateStr)) dateStr = DateTime.Now.ToString("yyyy-MM-dd");

        try
        {
            string token = await EnsureGoogleAccessTokenAsync();
            if (token == "__ERR_NETWORK__")
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Unable to connect to Google servers. Please check your network and proxy/VPN settings." };
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["auth"] = false, ["error"] = "Google Drive is not logged in or authorization expired." };
            }

            // 1. Update main config file kaguyav-canvas-config-v2.json
            await UploadGoogleConfigAsync(json);

            // 2. Daily backup filename
            string dailyFileName = "kaguyav-canvas-backup-" + dateStr + ".json";

            // 3. Find if today's daily file exists
            string findQuery = Uri.EscapeDataString("name='" + dailyFileName + "' and trashed=false");
            string findText = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + findQuery + "&fields=files(id,name)");
            string? todayFileId = null;
            if (!findText.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                using JsonDocument doc = JsonDocument.Parse(findText);
                JsonElement filesArr = doc.RootElement.GetProperty("files");
                if (filesArr.GetArrayLength() > 0)
                {
                    todayFileId = ReadJsonString(filesArr[0], "id");
                }
            }

            // 4. Upload/Patch today's daily backup file (overwrites so today has the latest backup)
            using HttpRequestMessage dailyReq = CreateGoogleFileUploadRequest(todayFileId, dailyFileName, json);
            dailyReq.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
            using (CancellationTokenSource cts = new(TimeSpan.FromSeconds(25)))
            {
                using HttpResponseMessage dailyResp = await HttpClient.SendAsync(dailyReq, cts.Token);
            }

            // 5. Query all daily backup files for 15-day retention pruning
            string listQuery = Uri.EscapeDataString("trashed=false and name contains 'kaguyav-canvas-backup-'");
            string listText = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + listQuery + "&fields=files(id,name,createdTime,modifiedTime)&orderBy=name%20desc");
            int deletedCount = 0;

            if (!listText.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                using JsonDocument doc = JsonDocument.Parse(listText);
                JsonElement files = doc.RootElement.GetProperty("files");
                List<(string id, string name)> backupFiles = new();
                foreach (JsonElement f in files.EnumerateArray())
                {
                    string id = ReadJsonString(f, "id");
                    string name = ReadJsonString(f, "name");
                    if (!string.IsNullOrWhiteSpace(id) && name.StartsWith("kaguyav-canvas-backup-", StringComparison.Ordinal))
                    {
                        backupFiles.Add((id, name));
                    }
                }

                // Sort by name descending (which matches YYYY-MM-DD date descending)
                backupFiles = backupFiles.OrderByDescending(x => x.name).ToList();

                // If count exceeds maxDays (15 days), delete older files
                if (backupFiles.Count > maxDays)
                {
                    for (int i = maxDays; i < backupFiles.Count; i++)
                    {
                        await DeleteGoogleDriveFileAsync(backupFiles[i].id);
                        deletedCount++;
                    }
                }
            }

            googleTokenState.LastSyncUnixMs = NowMs();
            SaveGoogleTokenState();

            return new Dictionary<string, object?>
            {
                ["ok"] = true,
                ["deletedCount"] = deletedCount,
                ["lastSync"] = googleTokenState.LastSyncUnixMs
            };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private async Task<Dictionary<string, object?>> LogoutGoogleDriveAsync()
    {
        string token = await EnsureGoogleAccessTokenAsync();
        if (!string.IsNullOrWhiteSpace(token))
        {
            try
            {
                using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/revoke")
                {
                    Content = new StringContent("token=" + Uri.EscapeDataString(token), Encoding.UTF8, "application/x-www-form-urlencoded")
                };
                using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
                await HttpClient.SendAsync(request, cts.Token);
            }
            catch
            {
                // Local logout should continue even if token revocation fails offline.
            }
        }

        try
        {
            if (File.Exists(googleTokenFile)) File.Delete(googleTokenFile);
        }
        catch
        {
            // Ignore delete failures and clear in-memory state regardless.
        }
        googleTokenState = new GoogleTokenState();
        return new Dictionary<string, object?> { ["ok"] = true };
    }

    private async Task StartGoogleOAuthAsync(string requestId, JsonElement root)
    {
        string clientId = ReadJsonString(root, "clientId").Trim();
        string scope = ReadJsonString(root, "scope").Trim();
        if (string.IsNullOrWhiteSpace(clientId))
        {
            throw new InvalidOperationException("Missing Google OAuth client ID.");
        }
        if (string.IsNullOrWhiteSpace(scope))
        {
            scope = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
        }

        if (googleOAuthInProgress)
        {
            throw new InvalidOperationException("Google OAuth login is already in progress.");
        }

        googleOAuthInProgress = true;
        try
        {
            string state = CreateRandomBase64Url(32);
            string verifier = CreateRandomBase64Url(64);
            string challenge = ToBase64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
            string redirectUri = "http://localhost:" + GoogleOAuthLoopbackPort;

            using HttpListener listener = new();
            listener.Prefixes.Add(redirectUri + "/");
            try
            {
                listener.Start();
            }
            catch (HttpListenerException ex) when (ex.NativeErrorCode == 32 || ex.NativeErrorCode == 183)
            {
                throw new InvalidOperationException("Google OAuth callback port http://localhost:38438 is already in use. Close any old Kaguya Canvas login window or the app using this port, then try again.", ex);
            }

            string authUrl = "https://accounts.google.com/o/oauth2/v2/auth" +
                "?client_id=" + Uri.EscapeDataString(clientId) +
                "&redirect_uri=" + Uri.EscapeDataString(redirectUri) +
                "&response_type=code" +
                "&scope=" + Uri.EscapeDataString(scope) +
                "&state=" + Uri.EscapeDataString(state) +
                "&code_challenge=" + Uri.EscapeDataString(challenge) +
                "&code_challenge_method=S256" +
                "&access_type=online" +
                "&prompt=consent";

            SafeOpenDirectoryOrUrl(authUrl);

            Task<HttpListenerContext> callbackTask = listener.GetContextAsync();
            Task timeoutTask = Task.Delay(TimeSpan.FromMinutes(3));
            Task completed = await Task.WhenAny(callbackTask, timeoutTask);
            if (completed != callbackTask)
            {
                throw new TimeoutException("Google login timed out.");
            }

            HttpListenerContext context = await callbackTask;
            string code = context.Request.QueryString["code"] ?? string.Empty;
            string callbackState = context.Request.QueryString["state"] ?? string.Empty;
            string error = context.Request.QueryString["error"] ?? string.Empty;

            if (!string.IsNullOrWhiteSpace(error))
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization failed. You can close this window and return to Kaguya Canvas.");
                SendNativeSuccess(requestId, new Dictionary<string, object?> { ["ok"] = false, ["error"] = error });
                return;
            }
            if (string.IsNullOrWhiteSpace(code) || callbackState != state)
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization callback is invalid. You can close this window and return to Kaguya Canvas.");
                SendNativeSuccess(requestId, new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid Google OAuth callback." });
                return;
            }

            bool ok = await ExchangeGoogleCodeForLongLivedTokenAsync(code, verifier);
            await WriteOAuthCallbackPageAsync(context, ok
                ? "Google Drive login is complete. You can close this window and return to Kaguya Canvas."
                : "Google login failed. Please confirm the OAuth client can issue offline desktop credentials.");

            SendNativeSuccess(requestId, new Dictionary<string, object?>
            {
                ["ok"] = ok,
                ["error"] = ok ? string.Empty : "Unable to exchange Google authorization code for long-lived credentials."
            });
        }
        finally
        {
            googleOAuthInProgress = false;
        }
    }

    private static async Task<JsonElement> ExchangeGoogleTokenAsync(string clientId, string code, string verifier, string redirectUri)
    {
        using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["client_id"] = clientId,
                ["code"] = code,
                ["code_verifier"] = verifier,
                ["grant_type"] = "authorization_code",
                ["redirect_uri"] = redirectUri
            })
        };

        using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
        using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
        string body = await response.Content.ReadAsStringAsync();
        using JsonDocument document = JsonDocument.Parse(body);
        if (!response.IsSuccessStatusCode)
        {
            string error = ReadJsonString(document.RootElement, "error_description");
            if (string.IsNullOrWhiteSpace(error))
            {
                error = ReadJsonString(document.RootElement, "error");
            }
            throw new InvalidOperationException(string.IsNullOrWhiteSpace(error) ? "Google token exchange failed." : error);
        }

        return document.RootElement.Clone();
    }

    private static async Task WriteOAuthCallbackPageAsync(HttpListenerContext context, string message)
    {
        byte[] bytes = Encoding.UTF8.GetBytes("<!doctype html><html><head><meta charset=\"utf-8\"><title>Google Login</title></head><body style=\"font-family:Segoe UI,Arial,sans-serif;padding:32px;color:#0f172a;\"><h3>" + WebUtility.HtmlEncode(message) + "</h3></body></html>");
        context.Response.ContentType = "text/html; charset=utf-8";
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }

    private static string CreateRandomBase64Url(int byteLength)
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(byteLength);
        return ToBase64Url(bytes);
    }

    private static string ToBase64Url(byte[] bytes)
    {
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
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
            if (_httpServer != null)
            {
                try { _httpServer.Stop(); } catch { }
                try { _httpServer.Close(); } catch { }
                _httpServer = null;
            }
            try { webView.Dispose(); } catch { }
        }
        base.Dispose(disposing);
    }
}

internal sealed class GoogleTokenState
{
    public string UserEmail { get; set; } = string.Empty;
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
        string root = Path.Combine(CanvasForm.GetConfiguredTempDirectory(), "AppFiles");

        Assembly assembly = Assembly.GetExecutingAssembly();
        string assetVersion = GetAppResourceVersion(assembly);
        string target = Path.Combine(root, GetAssetDirectoryName(assetVersion));
        string markerPath = Path.Combine(target, ".kaguya-canvas-assets.version");

        if (Directory.Exists(target) && File.Exists(markerPath))
        {
            try
            {
                if (string.Equals(File.ReadAllText(markerPath, Encoding.UTF8).Trim(), assetVersion, StringComparison.Ordinal))
                {
                    return target;
                }
            }
            catch
            {
                // Fall through and refresh extracted assets.
            }
        }

        if (Directory.Exists(target))
        {
            try
            {
                Directory.Delete(target, recursive: true);
            }
            catch (UnauthorizedAccessException)
            {
                target = Path.Combine(root, GetAssetDirectoryName(assetVersion) + "-" + Guid.NewGuid().ToString("N"));
                markerPath = Path.Combine(target, ".kaguya-canvas-assets.version");
            }
            catch (IOException)
            {
                target = Path.Combine(root, GetAssetDirectoryName(assetVersion) + "-" + Guid.NewGuid().ToString("N"));
                markerPath = Path.Combine(target, ".kaguya-canvas-assets.version");
            }
        }
        Directory.CreateDirectory(target);
        foreach (string resourceName in assembly.GetManifestResourceNames())
        {
            if (!resourceName.StartsWith("app/", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            string relativePath = resourceName["app/".Length..]
                .Replace('/', Path.DirectorySeparatorChar)
                .Replace('\\', Path.DirectorySeparatorChar);

            string outputPath = Path.GetFullPath(Path.Combine(target, relativePath));
            string targetRoot = Path.GetFullPath(target).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!outputPath.StartsWith(targetRoot, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Invalid embedded asset path: " + resourceName);
            }

            Directory.CreateDirectory(Path.GetDirectoryName(outputPath)!);
            using Stream input = assembly.GetManifestResourceStream(resourceName)
                ?? throw new InvalidOperationException("Missing embedded asset: " + resourceName);
            using FileStream output = File.Create(outputPath);
            input.CopyTo(output);
        }

        File.WriteAllText(markerPath, assetVersion, Encoding.UTF8);
        return target;
    }
}
'@

$programSource = $programSource.Replace('__WINDOW_TITLE__', $windowTitleLiteral)
$programSource = $programSource.Replace('__SINGLE_INSTANCE_MUTEX_NAME__', $singleInstanceMutexNameLiteral)
$programSource = $programSource.Replace('__SINGLE_INSTANCE_PIPE_NAME__', $singleInstancePipeNameLiteral)
$programSource = $programSource.Replace('__APPDATA_SUBDIRECTORY_NAME__', $appDataSubdirectoryNameLiteral)
$programSource = $programSource.Replace('__GOOGLE_TOKEN_FILE_NAME__', $googleTokenFileNameLiteral)
$programSource = $programSource.Replace('__GOOGLE_CLIENT_ID__', $googleClientIdLiteral)
$programSource = $programSource.Replace('__GOOGLE_CLIENT_SECRET__', $googleClientSecretLiteral)
$programSource = $programSource.Replace('__CANVAS_VERSION_SUFFIX__', $CleanVersion)
$programSource | Set-Content -LiteralPath $ProgramFile -Encoding UTF8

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
if (Test-Path -LiteralPath $exePath) {
    try { Remove-Item -LiteralPath $exePath -Force -ErrorAction SilentlyContinue } catch {}
}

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

dotnet @publishArgs
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path $builtExe)) {
    throw "Expected exe was not produced: $builtExe"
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
    Write-Host "Lite edition target requirement: .NET 8 Desktop Runtime + Microsoft Edge WebView2 Runtime."
} else {
    Write-Host "Full edition includes the .NET runtime and opens in its own WebView2 app window."
}

if ($Run) {
    Write-Host "Launching application: $exePath" -ForegroundColor Green
    Start-Process -FilePath $exePath
}
