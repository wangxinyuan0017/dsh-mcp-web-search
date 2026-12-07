# 寻源 YuanSearch · MCP Server

把同一套检索管线包装成 **MCP（Model Context Protocol）工具**，让任何支持 MCP 的客户端都能调用，不再局限于 DSH。

- 传输：stdio，换行分隔的 JSON-RPC 2.0（不带 Content-Length 头）
- 工具：`web_search`
- 依赖：**零第三方依赖**，只用 Node 内置模块
- 复用：`pipeline.js`、`sources.js`、`text.js`、`html.js`、`llm.js` 原样复用，不复制逻辑

## 启动

```bash
node mcp/mcp-server.js
```

需要 Node 18+（用到全局 `fetch` 与 `AbortSignal.timeout`）。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `YUANSEARCH_LLM_BASE_URL` | `SINOLOOKMALL_BASE_URL` 或 `https://sinolookmall.com.cn:9093/v1` | OpenAI 兼容的 API base（含 `/v1`） |
| `YUANSEARCH_LLM_API_KEY` | `SINOLOOKMALL_API_KEY` | API Key |
| `YUANSEARCH_LLM_MODEL` | `DeepSeek-V4.1-Flash` | 模型 id |

**没有配置 Key 时会降级运行**：检索、去重、重排、配额照常工作，但没有模型摘要和答案块（只返回来源列表）。日志写到 stderr，不会污染协议流。

## 工具定义

```json
{
  "name": "web_search",
  "inputSchema": {
    "type": "object",
    "properties": {
      "queries": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 5 },
      "maxResults": { "type": "integer", "minimum": 1, "maximum": 20 }
    },
    "required": ["queries"]
  }
}
```

返回的 `content[0].text` 是纯文本：外部内容提示 + 答案块 + `Sources:` 列表（标题、链接、摘要、日期、截断提示）。

多查询会**串行执行并合并去重**，`maxResults` 控制最终来源数（默认 10）。

## 客户端配置

**Claude Code / Claude Desktop（`claude_desktop_config.json` 或 `.mcp.json`）**

```json
{
  "mcpServers": {
    "yuansource": {
      "command": "node",
      "args": ["D:/常用软件/deepseek harness/常用工作区/plugins/web-search-yuansearch/mcp/mcp-server.js"],
      "env": {
        "YUANSEARCH_LLM_API_KEY": "sk-...",
        "YUANSEARCH_LLM_MODEL": "DeepSeek-V4.1-Flash"
      }
    }
  }
}
```

Windows 上 `command` 也可以写 `node.exe` 的绝对路径；路径含空格时用引号包住整个数组元素即可（JSON 已处理）。

**DSH**

DSH 本身已经能把它当原生 provider 用（`web-search-yuansearch` 插件行），所以 MCP 主要给**其他客户端**用。如果希望 DSH 也走 MCP，可用 DSH 的 MCP bundle 配置接入同一个 `command` 与 `args`，具体字段见 DSH 文档的 MCP bundle 章节。

**其他自研 agent**

任何能跑 stdio MCP 客户端的框架都行；直接说“给模型一个 `web_search` 工具”即可。

## 协议行为

| 方法 | 处理 |
|---|---|
| `initialize` | 回显客户端的 `protocolVersion`，声明 `tools` 能力 |
| `notifications/initialized` | 不响应（通知无 id） |
| `tools/list` | 返回 `web_search` |
| `tools/call` | 执行检索；参数错误以 `isError: true` 返回而不是抛协议错误 |
| `ping` | `{}` |
| `resources/list`、`resources/templates/list`、`prompts/list` | 返回空列表，兼容探测类客户端 |
| `logging/setLevel` | `{}` |
| 未知方法 | JSON-RPC `-32601` |
| 非法 JSON | `-32700` |

## 与 DSH provider 的差异

| 项目 | DSH provider | MCP server |
|---|---|---|
| 工具名 | `web_search`（由 `dsh-tool-web` 提供） | `web_search`（本服务自己声明） |
| 工具上限 | 工具层统一 800 字符/条、60 秒 | 无工具层，时间预算仍在管线（50 秒） |
| 模型调用 | `ctx.llm` 服务 | 直接调 OpenAI 兼容 HTTP |
| 多个 query | 工具层并发合并 | 服务内串行合并 |
| 展示 | DSH 搜索卡片与结果渲染 | 纯文本（markdown 链接） |

## 已知限制

- 仍然是抓 Bing 结果页，不是自建索引；Bing 降级时结果会变少。
- 不执行 JavaScript、不处理 PDF。
- 抓取属灰色地带，可能遇到验证码。
- 每次调用有 3~5 次模型请求，耗时通常 20~40 秒；客户端要有足够的工具超时。
- stdio 单进程顺序处理请求，多个客户端同时用请各自启动一个进程。

## 自测

```bash
node test/mcp.test.js        # 12 项：协议、工具、合并、渲染、OpenAI 适配器
```

手动冒烟（不联网也能验证协议）：

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | node mcp/mcp-server.js
```