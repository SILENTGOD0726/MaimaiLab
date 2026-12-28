# MaimaiLab v0.2.0-preview Windows 三包一键构建脚本（参数化交接版）
# 支持 user NSIS / machine NSIS / 5 文件便携 ZIP；自动识别 Rust host（仅 windows-gnu 时注入 MinGW 链接参数）。
[CmdletBinding()]
param(
    [string]$SrcDir = "",
    [string]$OutDir = "",
    [string]$CargoTargetDir = "",
    [string]$MingwBin = "",
    [string]$MingwSynchfixDir = "",
    [ValidateSet('all', 'user', 'machine', 'portable')]
    [string]$Mode = 'all'
)
$ErrorActionPreference = 'Stop'

# 1. 定位源码目录：兼容脚本位于 <handoff>/tools/ 或 <repo>/scripts/
if (-not $SrcDir) {
    $parentDir = Split-Path $PSScriptRoot -Parent
    if (Test-Path (Join-Path $parentDir 'package.json')) {
        $SrcDir = $parentDir
    } elseif (Test-Path (Join-Path $parentDir 'repo\package.json')) {
        $SrcDir = Join-Path $parentDir 'repo'
    } else {
        throw "无法自动定位源码目录，请显式传入 -SrcDir <repo路径>"
    }
}
$SrcDir = (Resolve-Path $SrcDir).Path
$handoffRoot = Split-Path $PSScriptRoot -Parent
if (-not $OutDir) { $OutDir = Join-Path $SrcDir 'dist-packages' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path

# 2. 定位 machine NSIS 覆盖 JSON
$machineCfg = Join-Path $PSScriptRoot 'machine-nsis-config.json'
if (-not (Test-Path $machineCfg)) {
    $machineCfg = Join-Path $handoffRoot 'tools\machine-nsis-config.json'
}
if (-not (Test-Path $machineCfg)) {
    $machineCfg = Join-Path $OutDir 'machine-nsis-config.json'
    '{"bundle":{"windows":{"nsis":{"installMode":"perMachine"}}}}' | Set-Content -LiteralPath $machineCfg -Encoding UTF8
}

# 3. 补齐 cargo 路径并确认 rustc host
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $cargoBin) { $env:PATH = "$cargoBin;$env:PATH" }
$rustcHost = ''
try { $rustcHost = ((& rustc -vV | Select-String '^host:') -replace '^host:\s*', '').Trim() } catch {}
Write-Output "rustc host: $rustcHost"

# 4. 仅 windows-gnu 需要 MinGW 链接配置（MSVC 工具链不要设置下面的 GNU RUSTFLAGS）
if ($rustcHost -like '*windows-gnu') {
    # 自动查找 mingw-new（binutils 2.47 ld）与 mingw-synchfix（含补丁版 libkernel32.a）
    $candMingw = @(
        $MingwBin,
        (Join-Path $handoffRoot 'toolchain\mingw-new-extracted\mingw64\bin'),
        (Join-Path $handoffRoot 'toolchain\mingw-new\mingw64\bin'),
        '<Windows user directory>\Doubao\chats\2026-12-28\new-chat-15\build-deps\mingw-new\mingw64\bin'
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'ld.exe')) }
    $candSynch = @(
        $MingwSynchfixDir,
        (Join-Path $handoffRoot 'toolchain\mingw-synchfix'),
        '<Windows user directory>\Doubao\chats\2026-12-28\new-chat-15\build-deps\mingw-synchfix'
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'libkernel32.a')) }

    if ($candMingw.Count -gt 0) {
        $mingwNew = $candMingw[0]
        $env:PATH = "$mingwNew;$env:PATH"
        if ($candSynch.Count -gt 0) {
            $synchfix = $candSynch[0]
            $env:LIBRARY_PATH = $synchfix
            $env:RUSTFLAGS = "-L $synchfix -C link-arg=-B$mingwNew"
        } else {
            $env:RUSTFLAGS = "-C link-arg=-B$mingwNew"
        }
        Write-Output "MinGW bin: $mingwNew"
        if ($candSynch.Count -gt 0) { Write-Output "synchfix lib: $($candSynch[0])" }
    } else {
        Write-Warning "未找到 mingw-new（ld.exe）。如遇到 kernel32/ld 链接报错，请解压 toolchain/mingw-new-mingw64.zip 或显式传入 -MingwBin 与 -MingwSynchfixDir。"
    }
}

if ($CargoTargetDir) {
    $env:CARGO_TARGET_DIR = $CargoTargetDir
}
# 未指定 CARGO_TARGET_DIR 时使用 cargo 默认 <repo>/src-tauri/target
$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $SrcDir 'src-tauri\target' }
$nsisDir = Join-Path $targetDir 'release\bundle\nsis'

Set-Location $SrcDir
if (-not (Test-Path (Join-Path $SrcDir 'node_modules\@tauri-apps'))) {
    Write-Output "=== npm ci ==="
    npm ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed: $LASTEXITCODE" }
}

$ver = '0.2.0-preview'
if ($Mode -in @('all', 'user')) {
    Write-Output "=== [user] npx tauri build ==="
    npx tauri build
    if ($LASTEXITCODE -ne 0) { throw "user tauri build failed: $LASTEXITCODE" }
    $uSrc = Get-ChildItem -LiteralPath $nsisDir -Filter '*x64-setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $uSrc) { throw "未找到 user NSIS 安装包于 $nsisDir" }
    Copy-Item -LiteralPath $uSrc.FullName -Destination (Join-Path $OutDir "MaimaiLab-v$ver-windows-x64-user-setup.exe") -Force
}

if ($Mode -in @('all', 'machine')) {
    Write-Output "=== [machine] npx tauri build --config machine-nsis-config.json ==="
    npx tauri build --config $machineCfg
    if ($LASTEXITCODE -ne 0) { throw "machine tauri build failed: $LASTEXITCODE" }
    # 必须立即复制改名：两次 tauri build 输出同名 MaimaiLab_0.2.0-preview_x64-setup.exe，后者会覆盖前者
    $mSrc = Get-ChildItem -LiteralPath $nsisDir -Filter '*x64-setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $mSrc) { throw "未找到 machine NSIS 安装包于 $nsisDir" }
    Copy-Item -LiteralPath $mSrc.FullName -Destination (Join-Path $OutDir "MaimaiLab-v$ver-windows-x64-machine-setup.exe") -Force
}

if ($Mode -in @('all', 'portable')) {
    # 便携包严格 5 文件；确保 release/maimai-lab.exe 已存在（若只跑 portable 模式且未编过 release 则先编一次 --no-bundle）
    $relDir = Join-Path $targetDir 'release'
    if (-not (Test-Path (Join-Path $relDir 'maimai-lab.exe'))) {
        Write-Output "=== [portable prebuild] npx tauri build --no-bundle ==="
        npx tauri build --no-bundle
        if ($LASTEXITCODE -ne 0) { throw "tauri build --no-bundle failed: $LASTEXITCODE" }
    }
    $stage = Join-Path $OutDir 'portable-stage'
    if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    Copy-Item -LiteralPath (Join-Path $relDir 'maimai-lab.exe') -Destination (Join-Path $stage 'MaimaiLab.exe')
    Copy-Item -LiteralPath (Join-Path $SrcDir 'src-tauri\resources\WebView2Loader.dll') -Destination (Join-Path $stage 'WebView2Loader.dll')
    Copy-Item -LiteralPath (Join-Path $SrcDir 'src-tauri\resources\THIRD_PARTY_NOTICES.txt') -Destination (Join-Path $stage 'THIRD_PARTY_NOTICES.txt')
    Copy-Item -LiteralPath (Join-Path $SrcDir 'LICENSE') -Destination (Join-Path $stage 'LICENSE')
    $readme = @"
MaimaiLab v0.2.0-preview 便携版（舞萌 DX 个人成绩实验室）
======================================================

运行要求：Windows 10 / Windows 11 x64，并安装 Microsoft Edge WebView2 运行时（Windows 11 一般已内置）。
使用方法：解压整个 ZIP 到同一文件夹，双击 MaimaiLab.exe。请保留全部 5 个文件在同一目录，不要单独移动 exe。

核心能力：
- 完整 B35 + B15 同屏 50 谱面，多目标 B50 模拟器（多词/别名/全半角搜索、目标达成率、FC 目标、净增 Rating 与进榜/掉榜明细）。
- 曲库与外号搜索：官方 LXNS 别名、全半角归一、空格多词 AND、多维筛选；支持在线刷新公共曲库/别名与本地官方 JSON 导入。
- 总 Rating 真实快照曲线与三模式推分建议（稳妥/挑战/AP-101% 冲刺）。
- 成绩卡工坊：B50 总览 50 卡网格与单曲成绩卡，1080x1350、1080x1920、1920x1080 PNG 导出（横版 B35/B15 等宽网格）。
- 截图对照与逐判定录入：未填项保持 SQL NULL 不补 0；多档案切换与新建。

数据与隐私：
- 默认数据库位于 %LOCALAPPDATA%\net.maimailab.desktop\maimailab\（可用环境变量 MAIMAILAB_DB_PATH 覆盖用于测试）。
- 水鱼 OAuth 令牌保存在数据目录 divingfish-oauth.json，公用电脑请先断开授权再退出。

常见问题：
1. MSI Afterburner / RTSS 全局 Hook 可能导致 WebView2 白屏或 0xc000041d：请将本程序加入 RTSS 排除或临时退出小飞机。
2. 未做商业签名（NotSigned），SmartScreen 可能提示未知发布者，请核对 SHA256SUMS.txt。
3. 若代理（Clash TUN/fake-IP）对 maimai.lxns.net TLS 断流，可配置 DIRECT 规则或改用本地 JSON 导入离线曲库/别名。
"@
    [System.IO.File]::WriteAllText((Join-Path $stage '使用说明.txt'), $readme, [System.Text.UTF8Encoding]::new($true))
    $zipPath = Join-Path $OutDir "MaimaiLab-v$ver-windows-x64-portable.zip"
    if (Test-Path $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
    python -c "import zipfile, sys, os; src, out = sys.argv[1], sys.argv[2]; names = ['MaimaiLab.exe','WebView2Loader.dll','THIRD_PARTY_NOTICES.txt','LICENSE','使用说明.txt']; z = zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=9); [z.write(os.path.join(src,n), n) for n in names]; z.close()" $stage $zipPath
    if ($LASTEXITCODE -ne 0) { throw "portable zip failed（需要 python 在 PATH 中）" }
    Remove-Item -LiteralPath $stage -Recurse -Force
}

$hashes = Get-ChildItem -LiteralPath $OutDir -File -Filter 'MaimaiLab-v*' | Sort-Object Name | ForEach-Object {
    "$((Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLower())  $($_.Name)"
}
$hashes | Set-Content -LiteralPath (Join-Path $OutDir 'SHA256SUMS.txt') -Encoding ASCII
$hashes | ForEach-Object { Write-Output $_ }
Write-Output "BUILD DONE -> $OutDir"
