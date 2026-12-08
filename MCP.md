# 寻源 YuanSearch v1.0.1 · 分发与安装说明

## 包内容

| 文件 | 用途 |
|---|---|
| `local-dsh-web-search-yuansearch-1.0.1.tgz` | npm 标准包，供 `pnpm add` / 插件管理器按包安装（含 MCP server） |
| `web-search-yuansearch-1.0.1.zip` | 完整源码目录（含 `test/`），解压后可作为本地目录插件安装 |

tarball 只含运行时文件（`package.json` 的 `files` 白名单）：
`index.js`、`pipeline.js`、`sources.js`、`text.js`、`html.js`、`llm.js`、`mcp/{mcp-server,llm-openai,format}.js`、`cordis.patch.yml`、`locale/*.json`、`docs/{DETAIL,MCP}.md`、`icon.svg`、`README.md`。

zip 额外包含 `test/`（71 项单测），便于二次开发。

## 版本记录

| 版本 | 日期 | 说明 |
|---|---|---|
| 1.0.1 | 2026-12-07 | 版本号同步为 1.0.1（`package.json` 与 MCP `SERVER_VERSION`），重新打包 tgz / zip（zip 条目改用跨平台正斜杠）；代码内容与 1.0.0 相同。 |
| 1.0.0 | 2026-12-02 | 首个分发包。 |

## 两种使用形态

| 形态 | 入口 | 适用 |
|---|---|---|
| DSH 插件（原生 provider） | `index.js` | 在 DSH 里让 `web_search` 免费可用 |
| MCP Server（通用） | `mcp/mcp-server.js` | Claude Code / Claude Desktop / 任何 MCP 客户端 |

## 前置条件

1. DSH 形态：目标机器已安装 DSH（本插件在 `0.2.2-rc.5` 上开发验证）。
2. MCP 形态：Node 18+（需要全局 `fetch` 与 `AbortSignal.timeout`），不需要 DSH。
3. 任一形态都需要能直连 `cn.bing.com`、`api.github.com`、`hn.algolia.com`。
4. 语义层需要一个 OpenAI 兼容的模型路由；插件与 MCP 服务都**不内置地址或密钥**。

## 安装方式 A：DSH 本地目录（推荐给开发者）

1. 解压 zip，得到 `web-search-yuansearch/` 目录。
2. 在 DSH GUI：「插件」→「添加插件」→ 选择该目录；或用 `plugin_manager install_bundle`，`target` 填绝对路径。
3. 重启 DSH（模块代次刷新）。
4. 「设置 → 插件 → 网页搜索与获取 → 网页搜索提供方」选择 **寻源 YuanSearch**。
5. 在该插件行的 `config` 填 `llmProvider` / `llmModel` 指向你的对话模型路由，否则语义层不启用（只做检索）。

## 安装方式 B：DSH tarball

```bash
cd <你的 DSH profile 目录>
pnpm add file:D:/path/to/local-dsh-web-search-yuansearch-1.0.1.tgz
```

然后在 profile 的 `package.json` 的 `dsh.profile.bundles` 里加入 `@local/dsh-web-search-yuansearch`，重启并选中该 provider。也可以让插件管理器的 `target` 直接指向 `file:<tgz 绝对路径>`。

## 安装方式 C：作为 MCP Server（不需要 DSH）

```bash
node <解压目录>/mcp/mcp-server.js
```

Claude Code / Claude Desktop 配置示例：

```json
{
  "mcpServers": {
    "yuansource": {
      "command": "node",
      "args": ["D:/path/to/web-search-yuansearch/mcp/mcp-server.js"],
      "env": {
        "YS_BASEURL": "https://your-endpoint.example/v1",
        "YS_APIKEY": "<your-key>",
        "YS_MODEL": "<your-model-id>"
      }
    }
  }
}
```

环境变量（三项缺一即降级为纯检索）：

| 变量 | 说明 |
|---|---|
| `YS_BASEURL` | OpenAI 兼容 base（含 `/v1`） |
| `YS_APIKEY` | API Key（Bearer） |
| `YS_MODEL` | 模型 id |

协议细节、工具 schema 与限制见 `docs/MCP.md`。

## 发布到 npm（可选）

包目前 `private: true`，只做本地分发。若要公开发布：

1. 把 `private` 改为 `false`，包名换成自己的 scope（如 `@yourname/dsh-web-search-yuansearch`）。
2. 同步改 `cordis.patch.yml` 里 `name` 字段（两处必须一致）。
3. `npm login` 后 `npm publish`。
4. 使用者 `pnpm add @yourname/dsh-web-search-yuansearch`；MCP 形态可直接 `npx yuansource-mcp`（若 bin 保留）。

## 验证

```bash
cd web-search-yuansearch
node test/html.test.js
node test/sources.test.js
node test/text.test.js
node test/llm.test.js
node test/pipeline.test.js
node test/mcp.test.js
```

沙箱环境禁止子进程，不能 `node --test`；逐个文件运行即可。

MCP 手动冒烟（不联网也能验证协议）：

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | node mcp/mcp-server.js
```

## 配置项（DSH 形态）

```yaml
- id: web-search-yuansearch
  name: '@local/dsh-web-search-yuansearch'
  config:
    llmProvider: <你的对话模型路由 id>
    llmModel: <该路由下的模型 id>
```

可调常量在 `pipeline.js` 顶部：`DEFAULT_SOURCE_QUOTA`、`DEFAULT_PAGE_LIMIT`、`totalBudgetMs`、`synthesisReserveMs`、`poolLimit`。

## 已知限制

- 召回来自 Bing 公开结果页，不是自建索引；Bing 降级时结果会变少。
- 不执行 JavaScript，读不到 JS 渲染页面；不处理 PDF。
- 抓取属灰色地带，可能遇到验证码/限流。
- GitHub 未认证搜索限流约 10 次/分钟。
- 每次搜索 3~5 次模型调用，通常 20~40 秒；MCP 客户端要留足工具超时。

## 卸载

```bash
plugin_manager remove_bundle @local/dsh-web-search-yuansearch
```

然后把「网页搜索提供方」切回 `DeepSeek 服务端搜索` 或 `DeepSeek Search API`；插件目录可自行删除。MCP 形态直接停掉进程、删掉客户端配置即可。