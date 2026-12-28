# Windows 分发说明 · v0.2.0-preview

更新时间：2026-12-28

## 1. 产物选择

| 文件 | 安装范围 | 管理员权限 | 适用情况 |
| --- | --- | --- | --- |
| `MaimaiLab-v0.2.0-preview-windows-x64-user-setup.exe` | 当前 Windows 用户 | 通常不需要 | 个人电脑、受限办公账户、默认推荐 |
| `MaimaiLab-v0.2.0-preview-windows-x64-machine-setup.exe` | 整机所有用户 | 需要 | 公用电脑、机房、需要写入 `Program Files` 的部署 |
| `MaimaiLab-v0.2.0-preview-windows-x64-portable.zip` | 不安装 | 不需要 | 临时试用、解压运行；不是数据库随程序目录迁移的严格便携版 |

当前只提供 **Windows x64** 产物。ARM64 Windows 可尝试通过系统 x64 模拟运行，但未做原生 ARM64 构建和验证；32 位 Windows 不在当前支持范围内。

不要在同一 Windows 账户中混用当前用户版和整机版覆盖安装；切换安装范围前，应先通过“应用和功能”或对应卸载程序移除旧版本，避免开始菜单、卸载项和安装目录不一致。

## 2. 运行环境

- 64 位 Windows 10/11。
- Microsoft Edge WebView2 Runtime。
- 安装器已内嵌 WebView2 引导程序；如果系统没有 WebView2，安装过程会联网下载并安装运行时。
- 完全离线部署可将 Tauri 的 `bundle.windows.webviewInstallMode.type` 改为 `offlineInstaller`，安装包体积会增加到约 130 MB 量级；本预览版未采用该模式。

## 3. 用户数据位置

每个 Windows 账户使用独立数据库：

```text
%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db
```

整机安装只表示程序文件对所有账户可用，**不表示多个 Windows 账户共享同一份成绩数据库**。这是有意的隐私隔离设计。若需要迁移数据，使用应用内 JSON 备份/恢复，或在关闭应用后复制上述数据库文件。

免安装 ZIP 同样把数据库写入当前用户的 `%LOCALAPPDATA%`，不会自动写入 U 盘或解压目录。

## 4. 本版校验值

- 当前用户安装包：`a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99`
- 整机安装包：`d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9`
- 免安装 ZIP：`9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb`

这些值是 SHA256。发布时应同时提供 `.sha256` 文件，并通过 HTTPS 下载页或校验文件分发。

## 5. 重新构建

当前用户版：

```powershell
npm ci
npm run tauri build
```

整机版通过 Tauri `--config` 覆盖安装模式：

```powershell
npm run tauri build -- --config '{\"bundle\":{\"windows\":{\"nsis\":{\"installMode\":\"perMachine\"}}}}'
```

构建后将 `src-tauri/target/release/bundle/nsis/MaimaiLab_0.2.0-preview_x64-setup.exe` 按安装模式重命名。

免安装 ZIP 可将 `src-tauri/target/release/maimai-lab.exe`、`LICENSE` 和使用说明放入同一目录后压缩。

## 6. 代码签名与 SmartScreen

当前安装包和主程序均为 `NotSigned`。这意味着：

- Windows 可能显示“未知发布者”。
- SmartScreen 可能在下载后阻止首次运行。
- 企业 AppLocker、WDAC 或杀毒软件可能采用更严格策略。

公开分发前应向受信任 CA 申请 OV 或 EV 代码签名证书，并在 Tauri 构建中配置签名命令，或在构建后使用 `signtool sign` 对主程序和 NSIS 安装包签名，同时添加 RFC 3161 时间戳。

不要把自签名证书安装到用户的“受信任根证书颁发机构”作为公开分发方案：它不能让其他用户的 Windows 默认信任发布者，还会要求用户放宽系统安全设置。代码签名也不保证 SmartScreen 立即获得信誉；新证书和新下载量仍可能需要积累信誉，EV 证书的信誉建立通常更快，但不应承诺“签名后立即无提示”。

## 7. 尚未覆盖

- 未做自动更新、增量更新包或更新包签名。
- 未做 Windows ARM64/x86 原生包。
- 未做跨 Windows 版本、域策略、受控文件夹访问和主流杀毒软件的矩阵测试。
- 未做多账户共享数据库；当前设计是每账户独立本地数据。
