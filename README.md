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

---

## 快速使用

### 在线版

直接访问：[`https://canvas.115775.xyz`](https://canvas.115775.xyz)

在「设置 → API 配置」中填入你自己的 `BASE URL` 与 `API KEY` 即可开始使用（所有配置与画布数据均保存在本地）。

### 本地网页运行

使用任意静态文件服务器在项目根目录启动后访问 `http://127.0.0.1:8765/index.html`（请勿直接双击打开 `file://`）：

```bash
npx serve .
# 或
python -m http.server 8765
```

### 自行编译 Windows 桌面端（.exe）

环境要求：Windows 10/11、[.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)、Microsoft Edge WebView2 Runtime。

```powershell
# 编译轻量版（推荐，依赖本机 .NET 8 Desktop Runtime）
.\build-exe-small.cmd

# 或编译独立完整版（自包含运行时）
.\build-exe.cmd
```

编译产物位于 `dist-exe/` 目录。如需在自编译版本中使用 Google Drive 同步，可在打包前将自己的桌面端 OAuth 凭据放入根目录 `client_secret.json`（已被 `.gitignore` 忽略）。

---

## 开源协议与相关声明

- **开源协议**：本项目基于 **GNU AGPL v3.0** 协议开源，详见 [LICENSE](LICENSE)。
- **隐私政策**：[privacy.html](https://canvas.115775.xyz/privacy.html)
- **第三方许可**：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
