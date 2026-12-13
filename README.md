<div align="center">

# 知行之间 · Obsidian 研究工作台

**把任务、项目、论文精读与知识沉淀，放回同一张本地书桌。**

本地 Markdown · BM25 全文检索 · 项目空间 · 沉浸双态阅读 · 论文与 Claudian 联动 · 自动知识沉淀

<p>
  <img src="https://img.shields.io/badge/Obsidian-Desktop%201.13+-7c3aed?style=flat-square" alt="Obsidian Desktop 1.13+">
  <img src="https://img.shields.io/badge/version-1.5.2-176b75?style=flat-square" alt="Version 1.5.2">
  <img src="https://img.shields.io/badge/search-BM25%20Full--Text%20%26%20%23Tag-176b75?style=flat-square" alt="BM25 Search">
  <img src="https://img.shields.io/badge/timezone-Asia%2FShanghai-475569?style=flat-square" alt="Beijing Time">
  <img src="https://img.shields.io/badge/credentials-local%20encrypted-2f7d5c?style=flat-square" alt="Local Encrypted">
</p>

<p>
  <a href="#一张书桌六大研究工作流">核心能力</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#bm25-全文检索项目空间与双态阅读">检索与阅读</a> ·
  <a href="#论文全宽阅读与原生-claudian-联动">论文与 Claudian</a> ·
  <a href="#每日推荐与自动知识沉淀">知识沉淀</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="#数据与隐私">隐私与边界</a>
</p>

</div>

![浅色工作台：任务、专注计时、项目空间与研究入口](docs/images/workbench-light.png)

<details>
<summary>查看深色主题工作台预览（支持独立浅/深色切换，夜间主题下输入区与高亮自动隔离）</summary>

![深色工作台](docs/images/workbench-dark.png)

</details>

> 截图与架构图仅使用虚构任务、演示示例与公开论文信息，不包含作者的私人笔记、实际对话、内网地址或 API 密钥。当前为个人维护的桌面插件，未上架 Obsidian 社区市场。

---

## 一张书桌，六大研究工作流

| 模块 | 核心能力 |
| --- | --- |
| **今日书桌与专注** | 汇总 `projects/` 与 `wiki/` 的 Markdown 待办（今天 / 待完成 / 已完成 / 本周），勾选直接写回源笔记；番茄钟、每日记录与 AI 整理；全工作台统一采用**北京时间（`Asia/Shanghai`）**。 |
| **项目空间与双态阅读** | 自动发现并按最近活跃度排序项目，支持置顶、Project Hub、一键新建标准 frontmatter 笔记；阅读顶栏提供 4 级面包屑、同项目文档快切与 `[ 阅读 \| 编辑 ]` 实时切换，双态统一 900px 纸面零跳动。 |
| **BM25 全文与 `#标签` 检索** | 零依赖本地全文引擎，使用原生 `Intl.Segmenter` 中文分词与 `0↔o` 折叠（搜 `groot` 同时命中 `#groot` 标签与 `GR00T-N1.7` 正文），支持 `#tag` 精准过滤、范围筛选与命中行高亮片段。 |
| **论文精读与 Claudian 联动** | PDF.js 全宽阅读、arXiv 检索归档、保留版式的中文 / 中英对照 PDF；PDF 划词直连 Obsidian 原生 **Claudian** 面板并在输入框上方挂载**类 alphaXiv 选中字条**；Claudian 中的文档链接点击直达工作台阅读视图。 |
| **论文推荐与知识沉淀** | 具身精选资讯流与每日 arXiv 五维评分推荐；默认每日 22:00 提炼、每周日 21:00 综合，自动写回知识卡片、MOC 与索引，并在写回前自动留存本地版本备份。 |
| **科研效率工具台** | 内置集群 GPU 算力监控、常用网址直达与本机加密凭据中心、Zotero 无损迁移脚本，以及可选的本地飞书任务提醒脚本。 |

---

## 系统架构

工作台坚持**本地优先（Local-First）**原则：所有笔记、任务、索引与阅读状态均以纯 Markdown / JSON 保存在本地 Obsidian 知识库中；模型密钥与平台凭据经 Electron `safeStorage` 加密存于知识库之外；仅在用户主动触发 AI 整理、摘要、翻译或联网 Agent 时按需调用外部服务。

![知行之间工作台系统架构](docs/images/workbench-architecture.png)

---

## BM25 全文检索、项目空间与双态阅读

### 1. 本地 BM25 全文与 `#标签` 检索

点击工作台右上角 **搜索笔记**（或命令面板执行 **工作台全文搜索**），以及在 **知识索引 / 各主题 MOC / 项目空间 / 项目详情** 的搜索框中，均已升级为正文全文 + 标签联合检索：

- **字段加权排序**：按「标题 > YAML/行内 `#标签` > 各级小标题 > 目录 > 正文」做 BM25 相关性排序，结果行直接展示命中的 `#tag` 徽标与高亮正文片段。
- **中英文与变体友好**：基于原生 `Intl.Segmenter('zh-CN')` 分词与连字符拆分，并支持 `0` ↔ `o` 折叠（例如输入 `groot` 可同时召回带 `#groot` 标签的笔记和正文提及 `GR00T-N1.7` 的段落）。
- **精准筛选与快捷键**：支持输入 `#标签名` 仅匹配带该标签的笔记；弹窗支持按 `全部 / 知识库 / 项目 / 原始剪藏` 切换范围，`↑↓` 选择、`Enter` 打开阅读、`Shift+Enter` 跳转命中行。
- **轻量增量索引**：按文件 `mtime` 缓存，文件增删改自动增量更新；数百篇 Markdown 首次建索引在 1 秒内完成，后续查询毫秒级响应，不依赖外部向量数据库或常驻进程。

### 2. 项目空间（Project Hub）与统一最近更新

- **自动发现与置顶**：自动扫描 `projects/` 下的项目目录，按最近活跃时间排序，支持一键置顶常用项目到工作台首页。
- **穿透式检索与项目入口**：在项目总览页即可直接按标题、正文或 `#标签` 搜出跨项目的具体文档；进入项目 Hub 后集中展示 `_context.md` 上下文卡片、子目录筛选、本项目待办与一键新建笔记（自动补全标准 frontmatter）。
- **首页统一最近更新**：支持按 `全部 / 项目 / 知识` 切换最近编辑流，并展示来源徽标与北京时间相对时间。

### 3. 沉浸式阅读与编辑体验

- **阅读 / 编辑同宽零跳动**：阅读态与源码/实时预览编辑态统一对齐 `900px` 居中版心、一致字号与行高；默认收起重复的内联标题与 Properties 区块，可按需点击顶栏「属性」展开。
- **顶栏实时态切换**：阅读顶栏提供 4 级面包屑、同项目文档快切与 `[ 阅读 | 编辑 ]` 分段开关，并与 Obsidian 视图状态实时同步。
- **浅 / 深色主题与夜间隔离**：侧栏底部支持浅色 / 深色主题独立切换；当 Obsidian 处于夜间主题而工作台使用浅色纸面时，自动隔离表单聚焦样式、Callout 混合模式与光标状态，避免输入框变黑或 Callout 隐身。

---

## 论文全宽阅读与原生 Claudian 联动

![论文划词、原生 Claudian 联动与知识沉淀闭环](docs/images/paper-claudian-flow.png)

### 1. PDF 全宽阅读与类 alphaXiv 选中字条

- **全宽沉浸视野**：移除了与原生 Agent 重复的内置侧边聊天栏，把完整视口留给 PDF 论文、中文译文与左右中英对照版式；工具栏支持「选择文字 / ✋拖动」切换，选择模式下按住空格可临时拖动画布。
- **划词直连原生 Claudian**：在 PDF 中拖选任意段落，浮窗点击 **解释 / 翻译 / 提问**，选区与页码上下文会直接挂载到右侧原生 **Claudian** 输入框上方，呈现可预览、可一键移除的**选中字条**（类似 alphaXiv 体验）。
- **完整 Agent 能力**：直接复用原生 Claudian 的联网搜索、MCP 工具、Skills 与全库读写能力，无需维护一套缩水版聊天框。
- **反向链接直达工作台**：在 Claudian 对话中生成的 `[[wikilink]]`、`file://...md` 或反引号 `.md` 路径，点击即可直接在工作台阅读视图中打开。

### 2. 搜索 arXiv 与智能论文摘要

在 **论文 → 搜索 arXiv**（或命令面板 **搜索 arXiv 论文**）可按关键词、标题、作者、编号或链接检索并一键归档至本地论文库：

- 使用 [arXiv 官方 API](https://info.arxiv.org/help/api/user-manual.html)，不消耗模型额度；请求串行限频（≥3.1s 间隔）并缓存 5 分钟；已有论文自动去重，不覆盖原始 PDF。
- 摘要页采用文章式阅读布局，自动从 PDF 前 24 页提取最多 3 张原始架构/实验配图并保留原图注与页码，支持一键富文本图文复制与单图复制。

![arXiv 论文检索与本地归档](docs/images/arxiv-search.png)

<details>
<summary>查看论文选区阅读与摘要视图截图（基于公开论文 Diffusion Policy）</summary>

![论文选区与问答演示](docs/images/paper-chat.png)

</details>

### 3. 保留版式的中文 / 中英对照 PDF

复用独立的 **PDF2zh Next + BabelDOC** 用户级环境（不修改原始 PDF），生成后本地缓存，三版本均支持纵向连续滚动：

```sh
# 首次安装需要 uv (https://docs.astral.sh/uv/)
sh scripts/setup-pdf-layout.sh
```

固定版本：`pdf2zh-next==2.9.0`、`babeldoc==0.6.2`、`bitstring==4.4.0`。打开论文后点击 **中文译文 / 中英对照 → 生成中文与对照 PDF** 即可。

---

## 每日推荐与自动知识沉淀

### 1. 每日领域论文推荐 & 具身精选

- **每日推荐**（**论文库 → 每日推荐**）：支持自定义关注方向与 arXiv 分类，默认每日 08:00 检索最近 14 天投稿，复用五维评分提示词打分并生成中文简述、推荐理由与证据核对；优先从 arXiv HTML 或原文 PDF 前 8 页提取论文原图。
- **具身精选**：侧栏聚合具身智能前沿文章与精选论文，支持自定义数据源配置与按北京时间日期分组浏览。

![每日论文推荐](docs/images/daily-recommendations.png)

### 2. 每日提炼、每周综合与知识体检

在侧栏打开 **知识沉淀**，也可在论文阅读页点击「沉淀知识」：

- **每日提炼**：默认北京时间 `22:00`，整理当日日记、改动的项目/知识笔记与阅读活动。
- **每周综合**：默认周日北京时间 `21:00`，比较本周多来源的共识、分歧、项目影响与待验证项，写入 `wiki/reviews/`。
- **安全自动写回**：写回 `wiki/`、MOC、索引与日志前，自动将原稿与写入计划备份至知识库外的 `~/.local/share/zhixing-knowledge/revisions/<vault-hash>/`；来源变化或存在编辑冲突时自动停止覆盖。
- **知识体检**：自动巡检属性缺失、未登记孤儿页与未解析链接，结果记录至维护日志。

![知识沉淀：虚构示例展示自动沉淀与来源依据](docs/images/knowledge-distillation.png)

---

## 科研效率工具台

- **集群 GPU 算力监控**：通过本机 SSH 配置定时拉取多机 `nvidia-smi` 状态，展示卡型、显存占用、利用率与核心进程，并在首页提供轻量算力概览条。
- **常用直达与平台凭据**：集中管理实验室平台、代码托管与算力门户链接，支持置顶至工作台首页；可选密码/令牌经 Electron `safeStorage` 加密存于本机知识库之外，绝不进入 Git。
- **统一北京时间**：首页问候日期、今日待办/本周窗口、专注记录、每日推荐与具身精选时间统一按 `Asia/Shanghai` 计算，跨时区出差或系统时区变化也不会导致日期错位。

---

## 快速安装

### 方式一：下载已构建版本

从 [Releases](https://github.com/Pytorchlover/obsidian-zhixing-workbench/releases) 下载 `zhixing-research-desk.zip`，解压后将整个 `zhixing-research-desk` 目录放入：

```text
你的知识库/.obsidian/plugins/zhixing-research-desk/
├── main.js
├── manifest.json
├── styles.css
└── pdf-layout-worker.py
```

重启 Obsidian，在 **设置 → 第三方插件** 启用「知行之间 · 个人工作台」，随后通过命令面板执行 **打开个人工作台**。

- 需要 **Obsidian 桌面版 1.13+**（macOS 已完整验证；Windows / Linux 尚未完成端到端验收）。
- 不依赖 Dataview；本地任务、计时、项目空间、阅读与 BM25 全文检索均无需配置任何模型密钥。

### 方式二：从源码构建

需要 **Node.js 22+** 与 **Python 3**（安装构建产物后运行时不再需要 Node.js）：

```sh
git clone https://github.com/Pytorchlover/obsidian-zhixing-workbench.git
cd obsidian-zhixing-workbench
npm ci
npm run typecheck
npm test
npm run build
python3 scripts/install.py --vault "/path/to/your/vault"
```

> 安装脚本只复制插件构建文件，不触碰笔记或密钥；目标目录已存在时默认拒绝覆盖，自行备份后可加 `--force`。

### 推荐的知识库目录约定

可先使用 [examples/vault](examples/vault) 中的虚构示例快速体验。插件遵循三层知识库结构（`raw/` 只读 → `wiki/` 知识层 → `projects/` 项目活文档）：

```text
知识库首页.md
wiki/
├── index.md                 # 全库知识索引
├── log.md                   # 追加式维护日志
├── VLA/                     # 主题知识卡片与 MOC
└── reviews/                 # 周综合复盘
projects/
├── 项目总览.md
├── 示例项目/
│   └── _context.md          # 项目上下文入口
└── 个人工作台/
    ├── 日记/                # 每日记录
    ├── 论文库/              # 提取文本、摘要与译文 PDF
    ├── 每日推荐/            # 每日 arXiv 推荐记录
    └── 知识沉淀/            # 自动提炼与周报状态
raw/
├── clippings/               # 原始网页剪藏（只读，支持全文检索）
└── assets/papers/           # 原始论文 PDF（只读）
```

在任意 Markdown 笔记中也可直接嵌入工作台卡片：

````markdown
```zhixing-desk
```
````

---

## 配置与进阶工具

<details>
<summary><strong>配置 MiniMax（日记整理 / 论文摘要 / 每日推荐 / 知识沉淀）</strong></summary>

点击每日记录或论文页右上角 **配置 AI**，填写自己的 MiniMax API 密钥（兼容 MiniMax 国区开放平台与 Coding Plan 端点）：

- **按需发送**：日记仅在点击 AI 整理时发送本次记录；论文摘要与翻译仅在主动触发时发送当前论文文本；知识沉淀按上限发送选定资料，不扫描未授权私人笔记。
- **本地加密存储**：密钥通过 Electron `safeStorage` 按知识库路径隔离，保存在知识库之外的本机加密文件中，**严禁写入源码、笔记或 `.env` 后提交**。

</details>

<details>
<summary><strong>从 Zotero 无损迁移论文库</strong></summary>

一次性迁移脚本只读 Zotero（通过 SQLite backup API 获取一致快照），默认仅预检，显式加 `--apply` 才执行导入。迁移保留原文、译文、目录层级、标签、笔记与批注，并对完全相同的 PDF 自动去重：

```sh
python3 -m venv .venv-zotero
.venv-zotero/bin/pip install pymupdf==1.26.5
.venv-zotero/bin/python scripts/migrate-zotero.py \
  --zotero /path/to/Zotero --vault /path/to/vault \
  --backup /path/to/private-backup
# 检查备份目录中的 migration-report.json 后，使用新 --backup 目录并加 --apply
```

离线验证：`python tests/migration_test.py`。

</details>

<details>
<summary><strong>可选：本地飞书任务提醒</strong></summary>

支持通过 macOS LaunchAgent 定时运行 `scripts/task-reminders.py`，使用已登录的 `lark-cli` 机器人向自己推送早晚待办汇总，不调用语言模型。详细配置与隐私说明见 [docs/TASK-REMINDERS.md](docs/TASK-REMINDERS.md)。

</details>

---

## 数据与隐私

| 内容 | 保存位置 | 本仓库是否包含 |
| --- | --- | --- |
| 插件源码、样式、模板、架构图 | 本仓库 | 是 |
| README 演示截图 | 独立虚构示例与公开论文 | 是 |
| API 密钥、平台凭据、日记草稿 | 知识库之外的本机 `safeStorage` 加密文件 | **否** |
| 私人笔记、论文 PDF、推荐与沉淀记录 | 用户本地 Obsidian 知识库 | **否** |
| 任务状态、计时与 GPU 主机配置 | 用户本地插件运行数据 | **否** |

`.gitignore` 与 `npm run scan` 会自动拦截常见密钥格式、个人绝对路径与运行期数据文件；公开推送前仍建议人工复核 `git diff`。

---

## 开发、验证与已知边界

```sh
npm run typecheck  # TypeScript 静态类型检查
npm test           # 全量离线单测（覆盖 BM25 检索、项目空间、北京时间、Claudian 桥接、写回冲突等）
npm run build      # 打包单文件插件与安装 zip
npm run scan       # 源码与构建产物隐私扫描
```

仓库结构说明：

```text
src/            工作台视图、BM25 检索、项目空间、论文阅读、Claudian 联动与样式
scripts/        构建、安装、隐私扫描、PDF 译文运行时、Zotero 迁移与任务提醒
tests/          纯离线单元测试套件
examples/       虚构示例知识库
docs/           架构说明、README 截图与可编辑源码图（docs/diagrams/）
```

详细架构与维护约定见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

**已知边界：**
- 仅面向 Obsidian 桌面端，未适配移动端。
- 单篇论文交互导入上限 150 MB / 120 页；扫描版 PDF 需先 OCR。
- 本地全文搜索基于 BM25 + 中文分词，未内置本地 Embedding 向量库（需要跨库深度语义推理时可结合右侧 Claudian）。
- 每日自动推荐与知识沉淀在 Obsidian 运行时触发，关闭期间错过的任务在下次打开时补跑最近一期；同一 iCloud 知识库建议仅在一台主机开启自动整理。

## 第三方组件与授权

PDF 阅读基于 Obsidian 内置 PDF.js；保留版式翻译依赖独立安装的 PDF2zh Next / BabelDOC；完整第三方组件列表、来源与许可证见 [THIRD_PARTY.md](THIRD_PARTY.md)。

本仓库公开提供工作台源码、构建脚本、图表源文件与虚构示例，不包含个人知识库、论文附件或任何密钥。原创代码尚未指定分发许可证；第三方组件各自许可证继续适用。
