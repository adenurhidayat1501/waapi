<#
.SYNOPSIS
  OpenWA - Auto Init, Auto Stamp Installer URL, & Auto Push ke GitHub (Public Repo).
.DESCRIPTION
  - Menginisialisasi Git lokal jika folder berasal dari download ZIP (belum ada .git).
  - Menjaga seluruh script Linux (*.sh) tetap UTF-8 tanpa BOM dan LF (\n) agar aman dijalankan di VPS Linux.
  - Bisa menghubungkan ke Repo GitHub yang sudah ada ATAU membuat Repo Public baru otomatis via GitHub API.
  - Otomatis menyuntikkan URL Repo GitHub Anda ke dalam install-nat.sh sebelum push.
  - Mencetak perintah 1-baris (one-liner curl) yang siap di-paste ke terminal SSH VPS NAT Anda.
#>

param(
  [Parameter(Position = 0)]
  [string]$Message = "",
  [string]$RepoUrl = "",
  [string]$Branch = "main",
  [switch]$SetRemote,
  [switch]$Force
)

# Gunakan Continue agar output stderr dari git.exe (mis. progress push / cek remote) tidak memicu NativeCommandError di PowerShell 5.1
$ErrorActionPreference = "Continue"
Set-Location -Path $PSScriptRoot

function Invoke-GitQuiet {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GitArgs)
  $out = & git @GitArgs 2>$null
  if ($LASTEXITCODE -eq 0 -and $null -ne $out) {
    return ($out -join "`n").Trim()
  }
  return ""
}

function Write-Info($msg)  { Write-Host "[INFO]  $msg" -ForegroundColor Cyan }
function Write-Ok($msg)    { Write-Host "[OK]    $msg" -ForegroundColor Green }
function Write-Warn($msg)  { Write-Host "[WARN]  $msg" -ForegroundColor Yellow }
function Write-Err($msg)   { Write-Host "[ERROR] $msg" -ForegroundColor Red }

function Write-Utf8LfNoBom([string]$FilePath, [string]$TextContent) {
  $lfText = $TextContent -replace "`r`n", "`n" -replace "`r", "`n"
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($FilePath, $lfText, $utf8NoBom)
}

function Normalize-AllShellScriptsToLf {
  $targets = @()
  foreach ($rootSh in @("install-nat.sh", "docker-entrypoint.sh")) {
    $p = Join-Path $PSScriptRoot $rootSh
    if (Test-Path $p) { $targets += $p }
  }
  $scriptsDir = Join-Path $PSScriptRoot "scripts"
  if (Test-Path $scriptsDir) {
    $targets += Get-ChildItem -Path $scriptsDir -Filter "*.sh" -File | ForEach-Object { $_.FullName }
  }
  foreach ($file in $targets) {
    $raw = [System.IO.File]::ReadAllText($file)
    # Strip leading UTF-8 BOM char if ever present
    if ($raw.Length -gt 0 -and [int][char]$raw[0] -eq 0xFEFF) {
      $raw = $raw.Substring(1)
    }
    Write-Utf8LfNoBom -FilePath $file -TextContent $raw
  }
}

function Parse-GitHubSlug([string]$InputUrl) {
  $clean = $InputUrl.Trim()
  if (-not $clean) { return $null }

  # Match shorthand: owner/repo
  if ($clean -match '^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(\.git)?$') {
    return @{
      Owner    = $Matches[1]
      Repo     = $Matches[2]
      CloneUrl = "https://github.com/$($Matches[1])/$($Matches[2]).git"
    }
  }
  # Match https://github.com/owner/repo(.git)
  if ($clean -match 'github\.com[:/]([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(\.git)?/?$') {
    $repoName = $Matches[2] -replace '\.git$', ''
    return @{
      Owner    = $Matches[1]
      Repo     = $repoName
      CloneUrl = "https://github.com/$($Matches[1])/$repoName.git"
    }
  }
  return $null
}

function Stamp-InstallerRepoUrl([string]$PublicCloneUrl, [string]$TargetBranch) {
  $installerPath = Join-Path $PSScriptRoot "install-nat.sh"
  if (-not (Test-Path $installerPath)) { return }

  $content = [System.IO.File]::ReadAllText($installerPath)
  $updated = $content -replace '(?m)^(\s*DEFAULT_REPO_URL=)"[^"]*"', "`${1}`"$PublicCloneUrl`""
  $updated = $updated -replace '(?m)^(\s*DEFAULT_BRANCH=)"[^"]*"', "`${1}`"$TargetBranch`""
  Write-Utf8LfNoBom -FilePath $installerPath -TextContent $updated
}

Write-Host ""
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "       OpenWA - Auto Setup & Auto Push ke GitHub (Windows)      " -ForegroundColor White
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Pastikan Git tersedia
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Err "Git belum terinstal di Windows ini. Unduh di https://git-scm.com/download/win"
  exit 1
}

# 2. Inisialisasi repository Git jika belum ada .git
if (-not (Test-Path (Join-Path $PSScriptRoot ".git"))) {
  Write-Info "Folder ini belum memiliki .git. Menginisialisasi repository Git lokal..."
  & git init
  if ($LASTEXITCODE -ne 0) { throw "Gagal menjalankan git init" }
}

# Kunci line-ending agar script Linux *.sh tidak pernah diubah menjadi CRLF di Windows
& git config core.autocrlf false
& git config core.eol lf

# Pastikan branch aktif sesuai $Branch (default: main)
$currentBranch = Invoke-GitQuiet symbolic-ref --short HEAD
if (-not $currentBranch -or $currentBranch -ne $Branch) {
  & git checkout -B $Branch 2>$null | Out-Null
}

# 3. Pastikan identitas git user.name & user.email sudah terisi
$gitName  = Invoke-GitQuiet config user.name
$gitEmail = Invoke-GitQuiet config user.email
if (-not $gitName) {
  $inputName = Read-Host "Masukkan Nama Git Anda (contoh: PCMONYET)"
  if ([string]::IsNullOrWhiteSpace($inputName)) { $inputName = "OpenWA Operator" }
  & git config user.name $inputName
}
if (-not $gitEmail) {
  $inputEmail = Read-Host "Masukkan Email Git Anda (contoh: user@users.noreply.github.com)"
  if ([string]::IsNullOrWhiteSpace($inputEmail)) { $inputEmail = "openwa@users.noreply.github.com" }
  & git config user.email $inputEmail
}

# 4. Konfigurasi Remote GitHub (origin)
$tempAuthHeader = $null
$existingOrigin = Invoke-GitQuiet remote get-url origin

if ($RepoUrl) {
  $parsedArg = Parse-GitHubSlug $RepoUrl
  $finalRemote = if ($parsedArg) { $parsedArg.CloneUrl } else { $RepoUrl.Trim() }
  if ($existingOrigin) {
    & git remote set-url origin $finalRemote
  } else {
    & git remote add origin $finalRemote
  }
  $existingOrigin = $finalRemote
  Write-Ok "Remote origin diset ke: $existingOrigin"
}
elseif (-not $existingOrigin -or $SetRemote) {
  Write-Host "Pilih cara menghubungkan ke Repository GitHub Public Anda:" -ForegroundColor Yellow
  Write-Host "  [1] Pakai Repository GitHub yang SUDAH ADA (input URL atau username/nama-repo)"
  Write-Host "  [2] Buat Repository Public BARU otomatis via GitHub Personal Access Token"
  $modeChoice = Read-Host "Pilihan Anda [1/2] (default: 1)"
  if ([string]::IsNullOrWhiteSpace($modeChoice)) { $modeChoice = "1" }

  if ($modeChoice -eq "2") {
    $secToken = Read-Host "Masukkan GitHub Personal Access Token (scope 'repo' / 'public_repo')" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secToken)
    $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

    if ([string]::IsNullOrWhiteSpace($plainToken)) {
      Write-Err "Token tidak boleh kosong."
      exit 1
    }

    $newRepoName = Read-Host "Nama Repository Public baru di GitHub [openwa-nat]"
    if ([string]::IsNullOrWhiteSpace($newRepoName)) { $newRepoName = "openwa-nat" }

    Write-Info "Menghubungi GitHub API untuk membuat repository public '$newRepoName'..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{
      Authorization          = "Bearer $($plainToken.Trim())"
      Accept                 = "application/vnd.github+json"
      "X-GitHub-Api-Version" = "2022-11-28"
      "User-Agent"           = "OpenWA-AutoPush"
    }
    $bodyJson = @{
      name        = $newRepoName.Trim()
      description = "OpenWA WhatsApp API Gateway - Auto Installer for NAT VPS"
      private     = $false
      auto_init   = $false
    } | ConvertTo-Json

    try {
      $created = Invoke-RestMethod -Method Post -Uri "https://api.github.com/user/repos" -Headers $headers -Body $bodyJson -ContentType "application/json" -ErrorAction Stop
      $finalRemote = $created.clone_url
      Write-Ok "Repository berhasil dibuat: $($created.html_url)"
    }
    catch {
      # Jika repo sudah ada di akun user, ambil info user dan pakai URL-nya
      $me = Invoke-RestMethod -Method Get -Uri "https://api.github.com/user" -Headers $headers -ErrorAction Stop
      $finalRemote = "https://github.com/$($me.login)/$($newRepoName.Trim()).git"
      Write-Warn "Repo mungkin sudah ada. Menggunakan: $finalRemote"
    }

    if ($existingOrigin) {
      & git remote set-url origin $finalRemote
    } else {
      & git remote add origin $finalRemote
    }
    $existingOrigin = $finalRemote

    # Gunakan header autentikasi sementara di memori saja (TIDAK disimpan ke .git/config)
    $basicBytes = [System.Text.Encoding]::ASCII.GetBytes("x-access-token:$($plainToken.Trim())")
    $basicB64   = [Convert]::ToBase64String($basicBytes)
    $tempAuthHeader = "AUTHORIZATION: basic $basicB64"
    $plainToken = $null
  }
  else {
    while ($true) {
      $rawInput = Read-Host "Masukkan URL Repo GitHub atau username/repo (contoh: budi/openwa-nat)"
      if (-not [string]::IsNullOrWhiteSpace($rawInput)) {
        $parsed = Parse-GitHubSlug $rawInput
        $finalRemote = if ($parsed) { $parsed.CloneUrl } else { $rawInput.Trim() }
        if ($existingOrigin) {
          & git remote set-url origin $finalRemote
        } else {
          & git remote add origin $finalRemote
        }
        $existingOrigin = $finalRemote
        Write-Ok "Remote origin diset ke: $existingOrigin"
        break
      }
      Write-Warn "URL repository tidak boleh kosong."
    }
  }
}

# 5. Update DEFAULT_REPO_URL di install-nat.sh & pastikan seluruh *.sh murni LF tanpa BOM
$ghInfo = Parse-GitHubSlug $existingOrigin
if ($ghInfo) {
  Write-Info "Menyematkan URL Repo ($($ghInfo.CloneUrl)) ke dalam install-nat.sh..."
  Stamp-InstallerRepoUrl -PublicCloneUrl $ghInfo.CloneUrl -TargetBranch $Branch
}
Normalize-AllShellScriptsToLf
Write-Ok "Seluruh script Linux (*.sh) tervalidasi UTF-8 No-BOM + LF."

# Pastikan executable permission bit (+x) tercatat di index Git untuk script .sh
# sehingga jika user menjalankan `git clone` lalu `./install-nat.sh` langsung bisa dieksekusi.
# Staging dulu sebelum chmod index.
Write-Info "Menambahkan file ke Git staging..."
& git add -A
if ($LASTEXITCODE -ne 0) { throw "Gagal menjalankan git add -A" }

foreach ($execSh in @("install-nat.sh", "docker-entrypoint.sh", "scripts/openwa-nat-cli.sh", "scripts/backup.sh", "scripts/restore.sh")) {
  if (Test-Path (Join-Path $PSScriptRoot $execSh)) {
    & git update-index --chmod=+x $execSh 2>$null
  }
}

# 6. Commit jika ada perubahan atau belum ada commit sama sekali
$headRev = Invoke-GitQuiet rev-parse --verify HEAD
$hasHead = -not [string]::IsNullOrWhiteSpace($headRev)

$pendingStatus = (& git status --porcelain)
if (-not $hasHead -or $pendingStatus) {
  if ([string]::IsNullOrWhiteSpace($Message)) {
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $defaultMsg = "chore: sync OpenWA NAT VPS auto-installer ($timestamp)"
    $inputMsg = Read-Host "Pesan commit [Enter untuk '$defaultMsg']"
    $Message = if ([string]::IsNullOrWhiteSpace($inputMsg)) { $defaultMsg } else { $inputMsg.Trim() }
  }
  Write-Info "Membuat commit: $Message"
  & git commit -m $Message
  if ($LASTEXITCODE -ne 0) { throw "Gagal membuat git commit" }
} else {
  Write-Info "Working tree bersih (tidak ada perubahan baru untuk di-commit)."
}

# 7. Push ke GitHub
Write-Info "Melakukan push ke GitHub ($existingOrigin -> branch '$Branch')..."
$pushArgs = @("push", "-u", "origin", $Branch)
if ($Force) { $pushArgs = @("push", "--force", "-u", "origin", $Branch) }

if ($tempAuthHeader) {
  & git -c "http.https://github.com/.extraheader=$tempAuthHeader" @pushArgs
} else {
  & git @pushArgs
}

if ($LASTEXITCODE -ne 0) {
  Write-Warn "Push standar ditolak oleh remote (biasanya karena repo GitHub baru sudah berisi README/LICENSE awal)."
  $confirmForce = Read-Host "Timpa isi branch '$Branch' di GitHub dengan project lokal ini (--force)? [y/N]"
  if ($confirmForce -match '^[Yy]') {
    if ($tempAuthHeader) {
      & git -c "http.https://github.com/.extraheader=$tempAuthHeader" push --force -u origin $Branch
    } else {
      & git push --force -u origin $Branch
    }
    if ($LASTEXITCODE -ne 0) {
      Write-Err "Push gagal. Periksa koneksi internet, izin akses GitHub, atau URL repository."
      exit 1
    }
  } else {
    Write-Err "Push dibatalkan."
    exit 1
  }
}

$tempAuthHeader = $null

Write-Host ""
Write-Host "================================================================" -ForegroundColor Green
Write-Host "              AUTO-PUSH KE GITHUB BERHASIL!                     " -ForegroundColor Green
Write-Host "================================================================" -ForegroundColor Green
Write-Host "  Repository : $existingOrigin"
Write-Host "  Branch     : $Branch"

if ($ghInfo) {
  $rawInstallUrl = "https://raw.githubusercontent.com/$($ghInfo.Owner)/$($ghInfo.Repo)/$Branch/install-nat.sh"
  Write-Host ""
  Write-Host "  JALANKAN PERINTAH 1-BARIS INI DI TERMINAL SSH VPS NAT ANDA:" -ForegroundColor Yellow
  Write-Host ""
  Write-Host "  curl -fsSL $rawInstallUrl | sudo bash" -ForegroundColor Cyan
  Write-Host ""
  Write-Host "  Atau Non-Interaktif (langsung set Port NAT, mis. 10250):" -ForegroundColor Yellow
  Write-Host "  curl -fsSL $rawInstallUrl | sudo OPENWA_PORT=10250 NONINTERACTIVE=1 bash" -ForegroundColor Cyan
}
Write-Host "================================================================" -ForegroundColor Green
Write-Host ""
