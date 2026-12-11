<p align="center">
  <img src="site/static/media/app-icon-512.png" width="112" alt="Real 应用图标">
</p>

<h1 align="center">Real</h1>

<p align="center">
  <b>别再读代码了。和你的智能体对话。</b><br>
  所有编程智能体，尽在一处。
</p>

<p align="center">Real: Agent Spaces 是一款免费开源的 Mac 应用，适合同时运行许多 Claude Code 和 Codex 会话的人。它按空间、项目和对话整理会话，
显示哪个在工作、哪个在等你，为每个空间配置独立账号，还能在 iPhone 上回复。</p>

<p align="center">
  <a href="https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg"><b>下载 macOS 版</b></a> ·
  <a href="https://razinaleksandr.github.io/real-app/">官网</a> ·
  <a href="#40-秒看懂-real">40 秒演示</a> ·
  <a href="docs/guide.md">使用指南</a>
</p>

<p align="center"><sub><b>免费开源</b>（<a href="LICENSE">MIT</a>）· macOS 13.3+ · Apple 芯片 · 已验证支持 Claude Code 和 Codex</sub></p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.ru.md">Русский</a> · <b>简体中文</b></sub></p>

<p align="center">
  <img src="site/static/media/hero-2880.webp" width="100%" alt="Real 主窗口：侧栏中是 Acme 空间，右侧地图展示三个 Space（Acme、Side project、Personal）及其项目和对话；一个对话正在工作，一个在等待回复">
  <br>
  <sub>三个 Space，九个对话。一个正在工作，一个在等你，一眼就能看出是哪个。</sub>
</p>

<sub>应用界面目前只有英文和俄文，因此截图为英文界面。</sub>

## 为什么做 Real

我同时运行很多 Claude Code 会话：工作的、研究的、自己项目的。终端标签页和编辑器窗口已经不够用了：我总是分不清哪个会话在等我，哪个会话已经掌握了下一个任务的上下文。Real 就是我为此做的工具。它不替代智能体，也不把它包进另一个聊天窗口，而是给每个真实的会话一个位置，告诉你谁在等你，并把你直接带过去。

- **真实的会话，而不是聊天外壳。** 每个对话都是一个 Claude Code 后台会话。关掉窗口它仍在工作；随时可以在终端或 VS Code 中打开同一个会话。
- **一眼看出谁在等你。** 蓝色表示正在工作，黄色表示等待回复，绿色表示已打开。地图和收件箱会为每个 Space 中的每个对话显示状态。
- **你的话直达有上下文的地方。** 在任何应用上按 <kbd>⌥</kbd> <kbd>Space</kbd> 输入任务，Real 会推荐已经了解这段代码的对话，并原样发送你的文字，不经任何转述。
- **为每一部分工作准备一个 Space。** 公司、客户、研究、个人项目：每个 Space 都有自己的文件夹、Claude 和 Codex 账号、Real 中自己的已打开聊天屏幕，以及带浏览器标签页和编辑器的 macOS 桌面。
- **聊天能读到的日志。** 在 Mac 和手机上写带图片和语音的笔记。位置留在 Auto，Real 会把每条笔记放进对应的 Space、项目或对话；点一下就能放进对话的输入框。
- **Real for iPhone。** 原生应用：你的 Space、其中的对话（以对话形式或在真实终端中）、地图和 AJournal。用 Mac 上的二维码配对：无需账号，任何网络，端到端加密。

## 40 秒看懂 Real

<p align="center">
  <a href="https://razinaleksandr.github.io/real-app/media/guide-en.mp4"><img src="site/static/readme/demo-zh-CN.webp" width="100%" alt="观看 Real 的 40 秒演示（英文）"></a>
</p>

## 使用场景

以下页面为英文：

- [同时运行许多 Claude Code 和 Codex 会话](https://razinaleksandr.github.io/real-app/use-cases/many-sessions/)：在所有项目中看到哪个会话在工作、哪个在等你，并直接进入。
- [工作和个人项目使用不同的 Claude Code 账号](https://razinaleksandr.github.io/real-app/use-cases/separate-accounts/)：每个空间一个账号，并行使用，互不登出。
- [Claude Code 和 Codex 桌面应用对比](https://razinaleksandr.github.io/real-app/compare/)：Real 与其他应用并列，注明日期和来源。
- [用 Real 开发 Real](https://razinaleksandr.github.io/real-app/blog/built-real-in-real/)：根据日志回顾一周——主对话写任务，各任务对话在自己的分支里工作，以及出过的问题。

## 安装

1. 下载 **[Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)**，打开后把 Real 拖到“应用程序”文件夹。
2. 打开 Real。它会自行启动本地服务器；Node 运行时等所有组件都已内置在应用中。
3. 创建第一个 Space：点击左侧栏的 **+**，选择你工作的文件夹，例如 `~/work/acme`。Real 会推荐你以前的聊天运行过的文件夹。其中的子文件夹会成为项目，这些聊天也会出现在其中。

需要搭载 Apple 芯片、macOS 13.3 或更高版本的 Mac，并已安装且登录 [Claude Code](https://docs.anthropic.com/en/docs/claude-code)。

Real 已通过 Apple 公证，macOS 打开时不会弹出警告，并且它会自动更新。

从源码构建请参阅 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。

## 组织方式

Real 按你工作本来的组织方式整理对话：按文件夹。

<p align="center">
  <img src="site/static/readme/model-en.webp" width="100%" alt="三列：Space（Acme、Side project、Personal）、Acme 的项目（website、api）以及 website 的对话（dark-mode 在等你，fix-login-bug 已打开）">
</p>

- **Space**：工作的一部分，拥有自己的根文件夹、账号（Claude Code 一个，Codex 一个）、Real 中已打开聊天的屏幕和 macOS 桌面。
- **Project（项目）**：Space 内的每个文件夹。对话会归入它运行所在的项目。
- **Chat（对话）**：一个真实的编程智能体会话，状态为工作中、等你回复，或休眠直到你发消息。

## 功能一览

### 所有智能体，一张地图

<kbd>⌘</kbd> <kbd>G</kbd> 打开地图：每个 Space 是一个区域，每个项目是一个方块，每个对话是一个带状态和时长的标签。等你回复的对话会高亮显示。

<p align="center"><img src="site/static/readme/map.webp" width="100%" alt="地图先高亮正在工作的对话，再高亮等待回复的对话"></p>

### 一次点击，进入真实会话

双击对话，它的会话会直接打开在它正在提问的位置。这与终端和 VS Code 看到的是同一个会话，两者之间不会丢失任何内容。

<p align="center"><img src="site/static/readme/session.webp" width="100%" alt="双击 dark-mode 对话，打开其 Claude Code 会话和它提出的问题"></p>

### 在任何应用中，只输入一次

在任何应用上按 <kbd>⌥</kbd> <kbd>Space</kbd>。输入任务，Real 会推荐已有上下文的对话。<kbd>Enter</kbd> 带着已输入的文字跳转过去，<kbd>⌘</kbd> <kbd>Enter</kbd> 在后台发送。

<p align="center"><img src="site/static/readme/palette.webp" width="100%" alt="在备忘录上方输入 “add tests for login”，文字直接进入 write-tests 对话"></p>

### 进入 Space，桌面原样恢复

每个 Space 都有自己的 macOS 桌面：浏览器标签页、编辑器和终端都在你离开时的位置，并使用该 Space 自己的 Claude 和 Codex 账号。关闭 Space，一切都会保存到下次。

<p align="center"><img src="site/static/readme/space.webp" width="100%" alt="进入 Acme：新桌面滑入，带有 Acme 的浏览器标签页和编辑器"></p>

### Real for iPhone

在 Mac 上的 Real → Remote 中打开 **Use from anywhere**，然后在 Real for iPhone 中扫描二维码。任何网络都能用，无需 Tailscale、端口转发或账号，中间的中继只能看到密文。应用首先显示等你处理的对话，然后是你的 Space。对话默认在终端中打开，带 Esc、方向键和 Tab 按键行；也可以切换成对话形式，点一下即可回答智能体的问题。地图和 AJournal 也在其中；Mac 不在线时写的笔记会先留在 iPhone 上。手边没有 Mac？**Try the Demo** 会用示例数据展示应用。

Real for iPhone 免费，即将上架 App Store；在此之前可以从源码构建（[ios/README.md](ios/README.md)）。其他手机可以用同一个二维码在浏览器中打开 Real，或在 Wi-Fi 下用 6 位配对码连接。

<p align="center">
  <img src="site/static/media/iphone-home-390.webp" width="250" alt="Real for iPhone：一个等你回答的对话，然后是 Northwind、Research 和 Personal 三个 Space">
  &nbsp;
  <img src="site/static/media/iphone-chat-390.webp" width="250" alt="Real for iPhone：对话询问有人丢失唯一的通行密钥时该怎么办，有三个可点选的回答">
  &nbsp;
  <img src="site/static/media/iphone-terminal-390.webp" width="250" alt="Real for iPhone：同一个对话在终端中，消息框上方是按键行">
</p>
<p align="center"><sub>等你处理的对话 · 点一下回答 · 终端中的同一个会话</sub></p>

## 已验证的智能体

Real 为编程智能体而生。只有当对话、地图、手机和终端都能与某个智能体正常配合时，它才会出现在这里。

| 智能体 | 状态 |
|---|---|
| Claude Code | 已验证 |
| Codex | 已验证：对话、地图和终端（暂不支持 VS Code） |
| 其他 | 尚未测试 |

## 工作原理

```mermaid
flowchart LR
  subgraph mac [你的 Mac]
    app["Real.app<br/>原生窗口"] --> server["本地服务器<br/>127.0.0.1:47800"]
    server --> s1["claude --bg"]
    server --> s2["claude --bg"]
    server --> s3["claude --bg"]
    term["终端或 VS Code"] -.->|"claude attach"| s1
  end
  phone["Real for iPhone<br/>或手机浏览器"] -.->|"任何网络：中继，端到端加密<br/>或 Wi-Fi / Tailscale"| server
```

- **应用**：基于 Swift 的原生窗口，包裹网页界面，提供菜单栏图标、<kbd>⌥</kbd> <kbd>Space</kbd> 面板和每个 Space 的桌面。
- **服务器**：Node，只运行在你的 Mac 上。它读取智能体自己的会话列表和对话记录，并在你打开对话时连接终端。
- **会话**：普通的 Claude Code 后台会话。Real 负责启动、列出并连接它们，自己没有任何智能体循环。

## 隐私与网络

- Real 没有账号、没有统计分析。你的会话与 Anthropic 的通信方式和 Claude Code 本身完全一致。
- **Use from anywhere**（默认关闭）经由 Real 中继，一个小型 Cloudflare Worker。手机与 Mac 使用二维码中的密钥进行端到端加密（Noise NK），中继只能看到密文。你也可以自己部署：[relay/README.md](relay/README.md)。
- 服务器只监听 `127.0.0.1`。打开 Remote 后它也会监听本地网络，每台设备都需要配对时获得的令牌。Remote 默认关闭。
- Real for iPhone 无需账号，不收集任何数据（App Store 标签：Data Not Collected）。它把配对信息保存在钥匙串中，只与你的 Mac 通信。详见[隐私政策](https://razinaleksandr.github.io/real-app/privacy/)。
- 推送通知经由手机浏览器的推送服务，并且只在你开启后才会发送。
- AJournal 笔记保存在 `~/.config/orbit/journal`。位置为 Auto 的笔记会由你默认账号上的 Claude haiku 读取一次来决定位置；在 `~/.config/orbit/config.json` 中设置 `"classifyNotes": false` 即可关闭。

## 限制

- 已验证 Claude Code 和 Codex。Codex 对话需要第一条提示才能开始，Real 退出时会停止（打开时继续），且不能在 VS Code 中打开。
- 仅支持 Apple 芯片和 macOS 13.3 或更高版本。
- 在其他终端中以交互方式启动的会话在 Real 中为只读。在那里输入 `/bg` 即可交给 Real。
- 空闲的后台会话在约一小时无客户端连接后会停止。它们显示为休眠，打开或发消息时会恢复。
- Real for iPhone 暂不支持推送通知。在 iPhone 的浏览器中使用时，推送需要把 Real 添加到主屏幕。不开启 Use from anywhere 时，手机需要处于同一 Wi-Fi 或 Tailscale 网络。

## 常见问题

**Real 会取代我的编程智能体吗？**\
不会。Real 运行在你已安装的 Claude Code 或 Codex 之上。每个对话都仍是普通会话，不用 Real 也能连接。

**它使用哪个账号？**\
你自己的 Claude 和 Codex 登录。每个 Space 都可以为每个智能体使用自己的账号，比如一个用于工作、一个用于研究，互不影响。新建对话时选择智能体。

**Real 免费吗？**\
免费。Real 以 [MIT 许可证](LICENSE)开源：可以使用、阅读代码、自行构建、修改和分享。

**Real 是 Anthropic 或 OpenAI 出品的吗？**\
不是。Real 是一个独立的开源应用。Claude 和 Claude Code 是 Anthropic 的商标；Codex 和 ChatGPT 是 OpenAI 的商标。

## 文档

- [完整使用指南](docs/guide.md)（英文）：所有界面、快捷键、CLI
- [CONTRIBUTING.md](CONTRIBUTING.md)：从源码构建、分支、检查
- [SPEC.md](SPEC.md)（服务器 API 与数据模型）· [APP.md](APP.md)（原生应用）· [ios/README.md](ios/README.md)（Real for iPhone）
- [支持](https://razinaleksandr.github.io/real-app/support/) · [隐私政策](https://razinaleksandr.github.io/real-app/privacy/)

## 许可证

[MIT](LICENSE)。欢迎提交 issue 和 pull request：见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 作者

由 **Aleksandr Razin** 开发：[razin.x.aleks@gmail.com](mailto:razin.x.aleks@gmail.com) · <!-- privacy-check: allow -->
[LinkedIn](https://www.linkedin.com/in/a-razin) · [razinaleksandr.github.io](https://razinaleksandr.github.io/)
