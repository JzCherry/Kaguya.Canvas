# 第三方组件与开源许可声明 (Third-Party Notices)

本仓库包含或使用了以下第三方开源组件与参考规范，版权均归各自原作者所有，并遵循其原有开源许可协议：

---

## 1. Squoosh MozJPEG WebAssembly 编码器

- **文件路径**：
  - `js/vendor/squoosh/mozjpeg_enc.js`
  - `js/vendor/squoosh/mozjpeg_enc.wasm`
- **来源项目**：GoogleChromeLabs / Squoosh（基于 Mozilla MozJPEG）
- **许可协议**：Apache License 2.0（MozJPEG 部分沿用 IJG / BSD-3-Clause 兼容许可）
- **用途**：在客户端与浏览器离线环境中提供高质量 JPEG 压缩与体积控制。

---

## 2. 图标体系参考

- 界面内所有 `24×24` `2px` 描边 SVG 图标风格与物理交互微动效规范参考自 [Morphicons](https://www.morphicons.com/) / Lucide 开源描边图标体系（ISC License）。

---

## 3. 原生桌面宿主依赖（编译期 NuGet 还原）

Windows 桌面端打包模板 `tools/package-exe.ps1` 在编译时会通过 .NET SDK 还原以下官方组件：

- **Microsoft.Web.WebView2**：Microsoft WebView2 SDK（MIT / Microsoft Software License Terms）
- **.NET 10 Desktop Runtime**（MIT License）

---

## 4. 原生 PNG 压缩动态库

- **文件路径**：`tools/native/pngcompress-lib.dll`
- **基础内核**：基于 `pngquant` / `libimagequant`（GPL-3.0 兼容开源许可）
- **用途**：为 Windows x64 桌面客户端提供高性能原生 PNG 量化压缩能力。
