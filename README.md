<div align="center">

# HexLens · 英雄联盟国服战绩查询与数据分析

**极简亮色风格 · 本机 LCU 实时联动 · 海克斯符文解析 · SQLite 离线统计 · GitHub 一键更新**

[![Release](https://img.shields.io/github/v/release/BAIGUANGMEI/Hexlens?style=flat-square&color=2563EB)](https://github.com/BAIGUANGMEI/Hexlens/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-35-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/github/license/BAIGUANGMEI/Hexlens?style=flat-square)](./LICENSE)

[下载最新版本](https://github.com/BAIGUANGMEI/Hexlens/releases/latest) · [功能介绍](#-核心功能) · [使用说明](#-快速开始) · [本地开发](#-本地开发与打包)

</div>

---

## ✨ 核心功能

### 1. 本机 LCU 实时联动
- **自动识别账号**：启动并登录国服《英雄联盟》客户端后，自动识别当前账号、段位与近期战绩。
- **自动接受对局**：监听 `ReadyCheck` 状态，顶栏或托盘一键开关自动接受匹配。
- **对局结束自动入库**：监听 `EndOfGame` 结算状态，每局结束自动抓取详情落盘至本地 SQLite，无需手动刷新。
- **选人阵容推荐 & 板凳席一键换人（v1.4.0 新增）**：选人阶段实时分析己方 5 人的物法比例、前排坦度与控制短板，结合版本英雄强度、阵容补位与你个人 SQLite 历史胜率推荐最优英雄；在海克斯大乱斗 / 极地大乱斗支持直接扫描备选池（`benchChampions`）并一键换上推荐英雄。
- **选人助手 & 对局 10 人透视**：
  - 选人阶段（`ChampSelect`）实时分析己方 5 名队友的近期胜率、KDA、连胜/连败走势与常用英雄。
  - 进入加载/对局（`InProgress`）自动切换为 **己方 5 人 + 敌方 5 人** 全视角战绩透视。
  - 基于同队玩家近期 `gameId` 共现自动识别 **双排 / 三排开黑车队**。

### 2. 游戏内海克斯选卡实时贴标（v1.2.0 全新升级）
- **无弹窗全屏鼠标穿透贴标**：对局中自动监听并精准定位屏幕上的 **3 张或 4 张（城邦）海克斯卡片**，直接在每张卡片上方显示极简的 **S / A / B / C / D 等级**与 **「推荐」** 徽章，完全不抢焦点、不挡点击与刷新按钮，选完卡片自动消失。
- **20ms 内存常驻 OCR + 刷新自动秒识别**：常驻 Windows 原生中文离线 OCR 引擎（零内存注入、零磁盘写入、不上传截图），配合像素变化检测，点击游戏内「刷新海克斯」后约 **200ms 内自动重新识别并更新角标**；亦可按 `Alt + A` 手动强制重扫（建议游戏设为无边框窗口模式）。
- **海克斯强度指南页**：支持切换任意英雄查看海克斯大乱斗 / 斗魂竞技场全部白银、黄金、棱彩强化符文 S~D 评级与个人 SQLite 历史胜率。

### 3. 战绩查询与海克斯符文解析
- **按「游戏名#标签」搜索**：支持全角 `＃` 自动清洗，并带有基于本地历史与常开黑好友的搜索联想下拉。
- **海克斯大乱斗 & 斗魂竞技场支持**：自动同步 Riot Data Dragon 与 CommunityDragon 中文元数据，按 **白银 / 黄金 / 棱彩** 品质展示海克斯强化符文及悬停效果说明。
- **MVP / SVP 与双视图 10 人面板**：自动计算参团率（KP%）、伤害占比、承伤占比与综合评分；展开单场战绩支持切换 **「战绩总览」** 与 **「数据对比（输出 / 承伤 / 治疗护盾柱状图）」**。

### 4. 本地 SQLite 个人统计库 & 全库隐藏分系统（v1.3.0 新增）
- **三层融合隐藏分（MMR）估算系统**：结合「排位明面段位先验锚点」+「同局匹配共现图 8 轮阻尼扩散（弱化高频开黑权重）」+「时序团队 Elo 与 MVP/SVP 表现微调」，自动为本地库中出现过的**所有玩家**计算分模式隐藏分、等效段位、不确定度 `±σ` 与高/中/低置信度；同时展示单场「本局均分」、选人/对局「己方均分 vs 敌方均分」与全库玩家隐分排行榜。
- **常用英雄胜率榜 & 单英雄复盘**：按模式筛选排序；点击任意英雄可展开该英雄的 **常用出装胜率** 与 **最适配海克斯强化符文**。
- **开黑搭档胜率榜**：自动统计同队 ≥ 2 场的好友合体胜率，标注 **上分搭子** 与 **毒奶警报**。
- **近 30 场胜率走势 & 时段分布**：纯 SVG 折线图与上午/下午/晚间/凌晨四时段胜率柱图，直观掌握个人状态曲线。

### 4. 原生桌面体验与一键自动更新
- **默认管理员权限启动**：安装包与便携版均内置 Windows UAC `requireAdministrator` 清单，兼容 WeGame 管理员启动的 LOL 客户端。
- **系统托盘常驻 & 全局快捷键**：关闭窗口默认最小化到托盘，默认按 `Alt + H` 随时呼出或隐藏（可在设置中自定义），并自动记忆窗口大小与位置。
- **GitHub Releases 一键更新**：启动自动静默检测 [Releases](https://github.com/BAIGUANGMEI/Hexlens/releases)，发现新版本时顶栏高亮提示，支持查看更新日志、实时下载进度条与一键自动替换更新。

---

## 📦 快速开始

前往 [**GitHub Releases**](https://github.com/BAIGUANGMEI/Hexlens/releases/latest) 下载适合你的版本：

| 版本 | 说明 |
| --- | --- |
| `HexLens-x.x.x-Portable.exe` | **便携单文件版**，无需安装，双击即用，支持内置一键自替换更新 |
| `HexLens-Setup-x.x.x.exe` | **标准安装版**，自动创建桌面与开始菜单快捷方式 |

> **安全说明**：HexLens 仅通过英雄联盟客户端标准本地接口（LCU，`127.0.0.1`）读取数据，**不注入游戏进程、不读取游戏内存、不修改任何客户端文件**。

---

## 🛠 本地开发与打包

环境要求：Node.js 20+、`pnpm` 10+、Windows 10/11。

```bash
# 1. 克隆仓库
git clone https://github.com/BAIGUANGMEI/Hexlens.git
cd Hexlens

# 2. 安装依赖
pnpm install

# 3. 开发模式运行（支持热更新）
pnpm run dev

# 4. 类型检查
pnpm run typecheck

# 5. 打包 Windows 安装包与便携版 .exe
pnpm run dist:win
```

### 自动发版（GitHub Actions）

仓库已配置 [`.github/workflows/release.yml`](./.github/workflows/release.yml)。升级 `package.json` 中的 `version` 后推送对应标签即可自动构建并发布 Release：

```bash
git tag v1.0.1
git push origin v1.0.1
```

发布完成后，所有已安装旧版本的 HexLens 客户端会自动检测到新版本并弹出「一键更新」。

---

## 📄 开源协议与免责声明

本项目基于 [MIT License](./LICENSE) 开源。  
HexLens 为独立第三方社区工具，不隶属于 Riot Games 或腾讯游戏；静态英雄、装备与强化符文资料来源于 Riot Data Dragon 与 CommunityDragon。
