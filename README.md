# 辉夜姬.Canvas (Kaguya.Canvas)

离线优先的本地 AI 图像创作与节点式工作流画布工具，支持网页端直接使用与 Windows 桌面客户端（`.exe`）。

> 本项目完全免费开源。若你是付费购买的，请立即退款并举报。问题反馈 QQ：`1157759406`。

---

## 主要功能

- **无限画布与多标签工作区**：支持流畅缩放平移、多套主题切换、小地图导航、编组管理与自动排版对齐。
- **节点式 AI 创作流**：支持绘图节点、多图预览与拆分重试、对话节点、并行扇出、提示词 `@` / `Ctrl+1~9` 引用参考图，以及常用提示词和参数预设收藏。
- **多接口兼容**：适配 OpenAI / GPT-Image / Gemini / Qwen 等常见生图接口，支持参考图自动压缩预处理与自定义模型管理。
- **内置图像处理工具链**：提供交互式草图涂鸦、3D 机位视角生成、区域/画笔裁剪与拼回、双图滑动对比，以及离线图片格式转换与压缩。
- **工程归档与生态联动**：支持 `.kagyv` 本地工程文件保存与快速加载；桌面版支持一键导入 Photoshop、WebDAV / Google Drive 云端配置同步，以及本地 MCP 服务联动。

**分享前请检查**　带文件夹节点的工程和节点副本可能含本机目录路径、文件名和预览图。换电脑后请重新选择目录。工程还可能含聊天草稿。Google Drive 和 WebDAV 的云备份包含服务密钥、密码等连接信息，能读取备份的人也能使用这些信息，请勿转发云端备份文件。

Google Drive 自动备份按本机账号分别记住。新账号和无法确认归属的旧版开关默认关闭，需要时在“设置 → 存储与备份”中勾选一次。切回同一账号后沿用之前的选择。

---

## 快速使用

### 在线版

直接访问：[`https://canvas.115775.xyz`](https://canvas.115775.xyz)

使用 API 时，在「设置 → API 配置」中填写服务地址和密钥。画布与设置默认保存在本机。使用在线模型或启用云端备份时，相关内容会发送到所选服务。

Windows 桌面版也可用「设置 → 本地 Agent（CLI）」连接已在本机安装并登录的 Codex、豆包或 WorkBuddy。启用后在节点的模型列表中选择，支持对话、看图、反推和生成图片。各工具的账号、可用能力和额度由对应服务管理。

要使用 Lovart，在本机 Codex 中连接并授权 Lovart，启用画布的 Codex 后，在绘图节点的模型列表中点开 Codex 下方的「Lovart」。选择模型后可设置它支持的参数。生成会使用 Lovart 积分，使用参考图前会提示上传。已取得任务编号后，若原图下载失败，可在预览中重新取图。

### 本地网页运行

使用任意静态文件服务器在项目根目录启动后访问 `http://127.0.0.1:8765/index.html`（请勿直接双击打开 `file://`）：

```bash
npx serve .
# 或
python -m http.server 8765
```

### Windows 免安装版

从[发布页](https://github.com/JzCherry/Kaguya.Canvas/releases)下载一个 EXE 即可。两版功能相同，都需要 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。

- **Full 完整版**自带 .NET 10。只有 .NET 8 或不清楚电脑环境时，建议选它。
- **Lite 轻量版**体积更小，需先安装 [Windows x64 的 .NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0/runtime)。只有普通 .NET Runtime 也无法运行桌面版。

从旧版升级时，先把新文件另存到固定位置。保存所有画布，等待生成任务结束，退出旧版后再打开新版。确认能正常启动后再替换旧文件。轻量版提示缺少运行环境时，可安装上述桌面运行时或改用完整版。以前发布的版本以对应发布页说明为准。

官方 Windows 版直接运行下载的 EXE。首次打开不另行部署启动器，不登记到 Windows「已安装的应用」。保留原件可在需要时手动打开旧版。网页版不连接官方更新源。未配置官方更新的本地编译版（轻量版、完整版）和独立 `.Dev` 开发版均可在「设置 → 程序更新」离线查看历史，手动查询 GitHub 最新正式版和更新说明，不自动检查、下载或切换版本。

官方版在「设置 → 程序更新」默认每天检查一次，可以关闭、手动检查或离线查看历史。点「下载新版」只下载并校验同类型的程序。保存工作后点「更新并重启」会在本地复核文件，原地替换程序并重启。普通退出不切换。新版启动失败时会尝试恢复原版本。恢复后点「检查更新」，如果最新正式版仍是上次失败的同一份安装包，可点「重新下载」。程序不会自动重试安装。切换程序不会回滚工程和设置。

可在程序更新页点「创建快捷方式」。用它打开画布时，更新成功后名称和目标随新版变化，自定义名称保留。直接双击旧 EXE 仍会打开旧版。更新下载的程序与记录按 Lite 和 Full 分开存放在 `%LOCALAPPDATA%\Kaguya.Canvas\versions` 下的 `Portable-Lite` 和 `Portable-Full`。在「存储与备份」可清理闲置程序缓存。删除下载原件不会移除其他版本、用户资料或缓存。

### 自行编译 Windows 桌面端（.exe）

构建需要 Windows、PowerShell 7 和 [global.json](global.json) 指定的 [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)。运行画布还需要 Microsoft Edge WebView2 Runtime。

```powershell
# 编译轻量版（依赖本机 .NET 10 Desktop Runtime）
.\build-exe-small.cmd

# 或编译独立完整版（自包含运行时）
.\build-exe.cmd
```

编译产物位于 `dist-exe/` 目录。自用开发版可不配置 Google 登录。面向用户的版本需在构建时提供 Google 桌面应用登录配置，使用 `-RequireGoogleLogin` 确保缺失时停止编译。可通过构建环境变量 `KAGUYA_GOOGLE_CLIENT_ID` 和 `KAGUYA_GOOGLE_CLIENT_SECRET` 提供，或使用根目录下不纳入 Git 的 `client_secret.json`。应用配置随 EXE 分发，每位用户仍用自己的 Google 账号授权。

---

## 开源协议与相关声明

- **开源协议**：本项目基于 **GNU AGPL v3.0** 协议开源，详见 [LICENSE](LICENSE)。
- **隐私政策**：[privacy.html](https://canvas.115775.xyz/privacy.html)
- **第三方许可**：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
