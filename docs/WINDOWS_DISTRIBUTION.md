# Windows 分发说明 · v0.2.0-preview

更新时间：2026-12-28（已更新为最终交付包的实测哈希与便携包构成）

## 1. 产物选择

| 文件 | 安装范围 | 管理员权限 | 适用情况 |
| --- | --- | --- | --- |
| `MaimaiLab-v0.2.0-preview-windows-x64-user-setup.exe` | 当前 Windows 用户 | 通常不需要 | 个人电脑、受限办公账户、默认推荐 |
| `MaimaiLab-v0.2.0-preview-windows-x64-machine-setup.exe` | 整机所有用户 | 需要 | 公用电脑、机房、需要写入 `Program Files` 的部署 |
| `MaimaiLab-v0.2.0-preview-windows-x64-portable.zip` | 不安装 | 不需要 | 临时试用、解压运行；数据库仍在 `%LOCALAPPDATA%`，不是数据随程序目录迁移的严格便携版 |

当前只提供 **Windows x64** 产物。不要在同一 Windows 账户中混用当前用户版和整机版覆盖安装；切换安装范围前先卸载旧版本。

## 2. 运行环境

- 64 位 Windows 10/11 + Microsoft Edge WebView2 Runtime。
- 安装器内嵌 WebView2 引导程序（`embedBootstrapper`）；完全离线部署可改为 `offlineInstaller`（包体积会增加到约 130 MB 量级）。

## 3. 用户数据位置

每个 Windows 账户使用独立数据库：

```text
%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db
```

水鱼 OAuth 令牌保存在同一数据目录下的 `divingfish-oauth.json`。卸载不会自动删除该数据目录；公用电脑请先在应用内点「断开并撤销授权」。环境变量 `MAIMAILAB_DB_PATH` 可用于测试时指定隔离数据库文件。

## 4. 本版正式交付校验值（SHA-256）

- 当前用户安装包：`7f0dd51cc1a0d5d145a007089d755798b09bb238bffef543587f3581acddf649`
- 整机安装包：`ec33f8da1b4fc0e3cd787e292fe3fd231e2b1a531fc8b45e29343743e1b3ca12`
- 免安装便携 ZIP：`7f136ca32e5c624f0b641d266e5968602a459740095c3c503aeb7a0c50be9502`
- 源码包 `source.zip`：`f4c17693f639a1b2d7ae6bd76745c9dd6ab65f162d28979cc6bf48ac1eb6dc69`

便携 ZIP 内严格只有 5 个文件（全部平铺在根目录）：

1. `MaimaiLab.exe`（由 `src-tauri\target\release\maimai-lab.exe` 重命名）
2. `WebView2Loader.dll`（来自 `src-tauri\resources\WebView2Loader.dll`）
3. `THIRD_PARTY_NOTICES.txt`（235,909 字节，来自 `src-tauri\resources\THIRD_PARTY_NOTICES.txt`）
4. `LICENSE`
5. `使用说明.txt`（UTF-8 BOM 文本）

## 5. 重新构建

推荐使用仓库内置脚本（自动处理两次同名 NSIS 产物改名、便携 5 文件打包和 SHA256SUMS）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-windows-packages.ps1 -OutDir <输出目录>
```

或手动执行：

```powershell
npm ci
npx tauri build                                                       # 当前用户版
npx tauri build --config scripts/machine-nsis-config.json             # 整机版
```

构建后立即将 `$target\release\bundle\nsis\MaimaiLab_0.2.0-preview_x64-setup.exe` 复制重命名为对应安装模式文件名，否则下一次 `tauri build` 会覆盖同名文件。若重编代码，必须同步更新本文档、`docs/HANDOFF.md` 与 `SHA256SUMS.txt` 中的哈希。

## 6. 代码签名与 SmartScreen

当前安装包和主程序均为 `NotSigned`。Windows 可能显示“未知发布者”并触发 SmartScreen。公开分发前应申请 OV 或 EV 代码签名证书并配置时间戳；不要把自签名证书安装到用户的“受信任根证书颁发机构”作为公开分发方案，也不要指导用户关闭 SmartScreen。

## 7. 尚未覆盖

- 未做自动更新、增量更新包或更新包签名。
- 未做 Windows ARM64/x86 原生包。
- 未做跨 Windows 版本、域策略、受控文件夹访问和主流杀毒软件的矩阵测试。
- 未做多账户共享数据库；当前设计是每 Windows 账户独立本地数据。
