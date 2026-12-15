<p align="center">
  <img src="site/static/media/app-icon-512.png" width="112" alt="Real 应用图标">
</p>

<h1 align="center">Real</h1>

<p align="center">
  <b>别再读代码了。和你的智能体对话。</b><br>
  Real: Agent Spaces，一款免费开源的 Mac 应用，适合同时使用 Claude Code、Codex 和 Antigravity 的人。
</p>

<p align="center">
  <a href="#安装"><b>安装</b></a> ·
  <a href="https://real-agents.dev/">官网</a> ·
  <a href="docs/guide.md">使用指南</a> ·
  <a href="https://github.com/RazinAleksandr/real-app/releases">版本发布</a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.ru.md">Русский</a> · <b>简体中文</b></sub></p>

<p align="center">
  <a href="https://real-agents.dev/media/guide-en.mp4"><img src="demo/assets/readme-demo-en.gif" width="100%" alt="40 秒了解 Real：空间及其项目和对话，地图显示哪个对话在等你，在任何应用中按 Option-Space 打开对应的对话，在 iPhone 上回复，进入一个拥有独立桌面的空间"></a>
  <br>
  <sub>40 秒，示例数据，英文字幕。点击观看有声版本。</sub>
</p>

Real 把你所有的编程智能体会话放进一个窗口，并按你本来的工作方式整理：先按空间（公司、客户、研究、个人项目），再按项目文件夹，
最后按对话。你能看到哪个对话在工作、哪个在等你，点一下就进入真实的会话。每个空间都可以登录自己的 Claude 和 Codex 账号。
Antigravity 使用这台电脑上的 Google 账号。每个对话都是原生会话，也可以在终端里打开。

AJournal 按项目保存笔记。直接在笔记里录音：Real 会转写录音，把多个想法拆分成各自的笔记，并附上你说出的项目文件。**Remind Me** 会让笔记回到 Needs you，**Remember This** 保存对话里的原话，**Add to <chat>** 把笔记放进当前对话的消息里。

窗口顶部的光球是 Real 的主动层，在你为某个空间打开之前一直关闭。它会在相关的对话里直接指出看起来被遗忘或做了一半的工作（你欠的回复、出错的工作、下一步、新想法），你回答 **Yes**、**Later** 或 **No**。滑块决定它说多少；没有你的 Yes，什么都不会发送。

## 安装

```sh
brew install --cask razinaleksandr/real/real
```

或者下载 **[Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)**，打开后把 Real
拖到“应用程序”。Real 经过 Apple 签名和公证，并会自动更新。

需要 Apple 芯片的 Mac、macOS 13.3 或更高版本，以及已安装并登录的
[Claude Code](https://docs.anthropic.com/en/docs/claude-code)（如果使用 [Codex](https://github.com/openai/codex)，也要登录）。
首次启动时，点击左栏的 **+**，选择你工作的文件夹，例如 `~/work/acme`：它会成为一个空间，里面的文件夹成为项目，
在其中运行过的对话也会出现在对应项目里。

**Windows**（Windows 10 1903 或更高版本，或 Windows 11；x64）：从[最新发布](https://github.com/RazinAleksandr/real-app/releases/latest)
下载 **Real-Setup.exe** 并运行。它为当前用户安装 Real，不需要管理员权限，之后 Real 会自动更新。安装程序暂未签名，
首次运行时 Windows 可能提示“Windows 已保护你的电脑”：点击 **更多信息**，再点击 **仍要运行**。需要已安装并登录的
[Windows 版 Claude Code](https://docs.anthropic.com/en/docs/claude-code)（如果使用 Codex，也要登录）。

手边没有 Mac？Real 也能运行在 Linux 服务器上（Docker、家用服务器、Coder 工作区），通过浏览器和手机使用：
[docs/self-hosting.md](docs/self-hosting.md)。

## 工作方式

### 空间、项目、对话

空间是你工作的一部分：有自己的根文件夹、自己的 Claude Code 和 Codex 账号，以及自己的一组 macOS 桌面，浏览器、编辑器和 Finder 窗口都保持你离开时的样子；Close 保存并关闭它们，Enter 把它们恢复。
空间里的每个文件夹是一个项目，每个对话归入它运行所在的项目。一个仓库的克隆和它的 worktree 算作一个项目，新对话在其中一个副本里运行，所以智能体会读取仓库的 AGENTS.md 和 CLAUDE.md。

<p align="center"><img src="site/static/readme/model-en.webp" width="100%" alt="三列：空间（Acme、Side project、Personal）、Acme 的项目（website、api）以及 website 的对话（dark-mode 在等你，fix-login-bug 已打开）"></p>

### 看清谁在等你

<kbd>⌘</kbd> <kbd>G</kbd> 打开地图：每个空间是一块区域，每个项目是一个方块，每个对话是一个带状态的标签。蓝色表示正在工作，
黄色表示在等你回答，绿色表示已打开。需要你的对话会高亮显示，侧边栏和收件箱也同样显示。

<p align="center"><img src="site/static/readme/map.webp" width="100%" alt="地图先高亮正在工作的对话，再高亮等待回答的对话"></p>

### 一次点击，进入真实会话

双击一个对话，它的会话就会停在智能体正在提问的地方打开。这和终端、VS Code 看到的是同一个会话。你可以为对话创建分支（Branch），
换一种做法而不丢失原来的；也可以在任何应用上按 <kbd>⌥</kbd> <kbd>Space</kbd>，输入任务，Real 会推荐已经有上下文的对话。<kbd>⌘</kbd> <kbd>K</kbd>
可以按名称或对话里说过的内容找到对话（包括较早的对话），并显示匹配的那一行。

<p align="center"><img src="site/static/readme/session.webp" width="100%" alt="双击 dark-mode 对话，打开它的 Claude Code 会话和其中的问题"></p>

### 同时看多个对话

<kbd>⌘</kbd> <kbd>E</kbd> 打开 Wall：最多 12 个对话并排显示，每个都是实时终端。可以一键放入所有在等你的对话，或某个空间里所有正在工作的对话；
拖动调整磁贴大小，用 <kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>⏎</kbd> 把一个放大到整个窗口再还原，按 <kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>I</kbd>
跳到等待最久的对话。每个空间都有自己的 Wall。

### Real for iPhone

扫描 Mac 上的二维码，你的空间、对话、地图和 AJournal 就都在手机上了：任何网络都能用，不需要账号。手机和 Mac 之间端到端加密，
中间的中继服务器只能看到密文。对话可以在带按键行的终端里打开，也可以作为聊天打开，点一下就能回答问题。

<p align="center">
  <img src="site/static/media/iphone-home-390.webp" width="250" alt="Real for iPhone：一个在等你的对话，下面是空间 Northwind、Research 和 Personal">
  &nbsp;
  <img src="site/static/media/iphone-chat-390.webp" width="250" alt="Real for iPhone：对话询问用户丢失唯一的 passkey 时该怎么办，下面有三个可点选的回答">
  &nbsp;
  <img src="site/static/media/iphone-terminal-390.webp" width="250" alt="Real for iPhone：同一个对话在终端中，输入框上方是按键行">
</p>

更多：[使用指南](docs/guide.md)（所有界面和快捷键，英文）、[Real 的工作原理](docs/how-it-works.md)（组成部分、隐私与网络、常见问题，英文）。

## 限制

- 支持 Mac（Apple 芯片，macOS 13.3 或更高版本）和 Windows（Windows 10 1903 或更高版本，或 Windows 11；x64）。
  Windows 版没有空间窗口（进入和关闭）、VS Code 集成和全局 ⌘K 面板。在 Linux 服务器上，Real 运行时没有 Mac 的窗口和
  VS Code 功能（[docs/self-hosting.md](docs/self-hosting.md)）。
- 安装 [Antigravity CLI](https://antigravity.google/docs/cli/)（`agy`）后，即可在 **New Chat** 中选择 **Antigravity**。Real 会列出从这里创建的 Antigravity 对话，所有空间共用 CLI 的 Google 账号。
- 退出 Real 时，Codex 和 Antigravity 会话会停止。之后可以带着原来的对话记录继续。
- 在其他终端中以交互方式启动的会话，在 Real 中是只读的，直到你在那里输入 `/bg` 把它交给 Real。
- 没有客户端连接的 Claude Code 后台会话大约一小时后会停止。它们显示为休眠，在你打开或发送消息时继续。
- Real for iPhone 还没有上架 App Store；在此之前，可以从源码构建（[ios/README.md](ios/README.md)），或用手机浏览器扫描同一个二维码打开 Real。
- 从源码构建 Mac 应用需要 `ctx`，它的源码尚未公开。服务器和网页界面不需要它也能构建（[CONTRIBUTING.md](CONTRIBUTING.md)）。

## 开发

Real 由 Node 服务器（四个依赖，无框架）、React 界面和 Swift 外壳组成。[CONTRIBUTING.md](CONTRIBUTING.md) 介绍代码结构和如何从源码运行，
[AGENTS.md](AGENTS.md) 介绍分支流程和检查，适用于人和编程智能体。可以从
[good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue) 开始。问题和想法请发到
[Discussions](https://github.com/RazinAleksandr/real-app/discussions)；安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 许可证

[MIT](LICENSE)。Real 是独立项目，并非由 Anthropic 或 OpenAI 开发。作者：**Aleksandr Razin**
（[LinkedIn](https://www.linkedin.com/in/a-razin)）。

如果 Real 为你节省了时间，点个 Star 能帮助更多人找到它。有问题或想法，欢迎到 [Discussions](https://github.com/RazinAleksandr/real-app/discussions) 交流。

一段录音可整理成多篇日记。保存前可以修改每篇的标题、主题和正文，查看对应的录音片段，并确认要附上的项目文件。
