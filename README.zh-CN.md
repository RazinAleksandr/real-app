<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/hero-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/hero.svg" alt="Real。别再读代码了。和你的智能体对话。你与 Claude Code、Codex 和其他编程智能体共用的地方：一张地图，看清谁在做什么；一本日志，你和智能体都能读。适合同时运行许多会话的人。图中是带有 Acme 和 Side project 两个空间的地图；一条蓝线从标题出发，绕过对话 fix-login-bug，一直向下穿过整个页面。"></picture></a></p>

你同时开着六个智能体。一个十分钟前就做完了；另一个午饭前问了你一个“是或否”的问题，之后一直停在那里。想知道是哪一个，你只能一个个标签页翻过去。

在 Real 里，等你回复的聊天就在首页，每个都附上智能体的最后一条消息。

<p><img width="100%" src="demo/assets/readme/needs-you.png" alt="Real 首页的 Needs you 区域：四个等待回复的聊天和一条提醒。每张卡片上有聊天名称、停了多久、智能体的最后一条消息，以及所属客户和项目。"></p>

**Real** 是一款免费、开源的 Mac 和 Windows 应用。它运行 Claude Code、Codex、Google Antigravity、Qwen Code、Kimi Code 和
OpenCode，并把聊天按项目和客户归类。选一个你平时工作的文件夹，之前在这个文件夹中进行过的聊天就会出现。

[官网](https://real-agents.dev/) · [使用指南](docs/guide.md)（英文） · [版本发布](https://github.com/RazinAleksandr/real-app/releases) · [English](README.md) · [Русский](README.ru.md) · **简体中文**

### 有个智能体从午饭起就在等你

<kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>I</kbd> 打开等得最久的聊天，再按一次，打开下一个聊天。你不在 Mac 前时，iPhone 会收到通知，直接在手机上回复（iPhone
应用为测试版；任何手机的浏览器也能打开聊天）。这适用于在 Real 中运行的聊天；其他终端里的会话见[下文](#安装之前)。

### 两周前解决过这个问题，但在哪个聊天里？

<kbd>⌘</kbd> <kbd>K</kbd> 搜索你和智能体写过的内容，六种智能体都能搜，安装 Real 之前的聊天也在内。

<p><img width="100%" src="demo/assets/readme/find-chat.png" alt="在 ⌘K 中输入“latency”：列出三个聊天，每个都显示客户、项目和匹配的那一行。"></p>

### 客户的任务用了你的个人账号

每个客户是一个 Space，有自己的文件夹，以及自己的 Claude 和 Codex 账号。新聊天使用所在 Space 的账号，两个客户的任务可以同时运行。

<p><img width="100%" src="demo/assets/readme/two-accounts.png" alt="并排的两个 Space：Acme 和 Side project，各自显示所用的 Claude 账号，一个工作账号，一个个人账号。"></p>

### 只想改个错字，却多了一个分支

Real 的聊天就在你选的文件夹里运行，文件夹不必是 Git 仓库。Real 从不创建分支或 worktree。如果两个智能体要改同一批文件，请自己建一个
worktree，或让智能体来建，Real 会把它显示在同一个项目下。

<p><a href="https://real-agents.dev/media/clip.mp4"><img width="100%" src="demo/assets/readme/demo.gif" alt="15 秒了解 Real（示例数据）：地图显示所有空间时，在手机上回复对话；智能体在白板上用便签讲解问题；Mac 和手机上的 AJournal；主动模式提出下一步，对话开始工作。点击观看视频。"></a></p>

## 安装

**Mac**（Apple 芯片，macOS 13.3 或更高版本）

```sh
brew install --cask razinaleksandr/real/real
```

或者下载 [Real.dmg](https://dl.real-agents.dev/mac?src=readme)，把 Real 拖到“应用程序”。应用经过 Apple 签名和公证，并会自动更新。

**Windows**（Windows 10 1903 或更高版本，或 Windows 11；x64）。下载 [Real-Setup.exe](https://dl.real-agents.dev/windows?src=readme) 并运行。不需要管理员权限，会自动更新。安装程序暂未签名：如果 Windows 提示“Windows 已保护你的电脑”，点击 **更多信息**，再点击 **仍要运行**。

**iPhone。** TestFlight 测试版：[加入测试](https://testflight.apple.com/join/J3vRyPaR)。即将上架 App Store。也可以[从源码构建](ios/README.md)，或扫描 Mac 上的二维码，在手机浏览器里打开 Real。

手边没有 Mac？Real 也能运行在 Linux 服务器上（Docker、家用服务器、Coder 工作区），通过浏览器和手机使用：
[docs/self-hosting.md](docs/self-hosting.md)。

至少需要安装一个智能体：[Claude Code](https://docs.anthropic.com/en/docs/claude-code)、[Codex](https://github.com/openai/codex)、[Google Antigravity](https://antigravity.google/docs/cli/)、[Qwen Code](https://github.com/QwenLM/qwen-code)、[Kimi Code](https://github.com/MoonshotAI/kimi-code) 或 [OpenCode](https://github.com/sst/opencode) 2。首次启动时，点击左栏的 **+**，选择你工作的文件夹，例如 `~/work/acme`：它会成为一个空间，里面的文件夹成为项目，在其中运行过的对话也会出现在对应项目里。

## 安装之前

- **会发送什么。** 应用无需注册，没有遥测。它会到 GitHub 检查新版本。如果连接手机，聊天经由我们的中继传输，端到端加密，中继只能看到密文。手机浏览器也可以通过 Tailscale 连接，不经过中继。
- **智能体能做什么。** 新聊天使用智能体自带的 Auto 模式：常规操作自己完成，它认为有风险的操作会先问你。你也可以改成每次编辑和执行命令都询问，或完全放开权限。
- **已经在终端里运行的智能体。** Real 会把它们标为“runs elsewhere”，但不知道它们何时在等你。**Move here** 会关闭那个终端里的会话，并保留原有聊天记录，在
  Real 中继续该会话。
- **不想用了。** 聊天就是智能体自己的会话，没有 Real 也能用 `claude --resume` 打开。

## 什么时候更适合用 Orca 或 T3 Code

你要在同一个窗口里审阅 diff 并提交 pull request，希望每个任务都自动建一个独立的 worktree，或者使用 Linux 桌面。这些 Orca 和 T3 Code
能做到，Real 不行。[对比页面](https://real-agents.dev/compare/)有详细说明，也列出了用户的抱怨，包括对 Real 的。

## 使用 Real 的一天

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/task-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/task.svg" alt="09:20。写下任务。Real 知道该交给谁。⌘K 面板里输入了 “people get logged out”；蓝线绕过 Real 选出的对话：Acme / website 里的 fix-login-bug。"></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/two-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/two.svg" alt="11:30。两个客户。两个 Claude 账号。一台电脑。空间 Acme 和 Side project 并排，各有自己的 Claude 和 Codex 登录；蓝线穿过两者。"></picture></a>
<a href="https://real-agents.dev/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/answer-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/answer.svg" alt="13:10。在手机上回答。终端里已经有了。对话 dark-mode 在 iPhone 和 Mac 的终端里问同一个问题：“Should dark mode follow the system setting?”；同一条线绕过两处的回答 “Yes, follow the system”。"></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/say-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/say.svg" alt="18:40。说一次。你和智能体都有了。一条带有 13 秒录音的笔记：蓝线进入录音，分成三个想法，再合为一条。"></picture></a>
<a href="#安装"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/end-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/end.svg" alt="这就是一天。你的一天现在开始。"></picture></a>
</p>

<sub>这些都是 Real 自己的窗口，使用示例数据。可以操作的窗口和一段短视频在 [real-agents.dev](https://real-agents.dev/)。</sub>

## 用文字再讲一遍这一天

**谁在做什么。** <kbd>⌘</kbd> <kbd>G</kbd> 打开地图：空间是区域，项目是方块，对话是标签。蓝色表示正在工作，黄色表示在等你回答，绿色表示已打开。侧边栏和收件箱也同样显示。

**09:20，一个任务。** 按 <kbd>⌘</kbd> <kbd>K</kbd>，在 Mac 上还可以在任何应用上按 <kbd>⌥</kbd> <kbd>Space</kbd>：写下任务，Real 会推荐已经有上下文的对话。同一个输入框也能按名称或对话里说过的内容找到对话（包括较早的对话），并显示匹配的那一行。

**11:30，两个客户。** 空间是你工作的一部分：有自己的根文件夹、自己的 Claude Code 和 Codex 账号；在 Mac 上还有自己的桌面，浏览器标签页和编辑器都保持你离开时的样子。空间里的每个文件夹是一个项目，每个对话归入它运行所在的项目。一个仓库的克隆和它的 worktree 算作一个项目。Claude 账号也可以通过其他提供与 Anthropic 兼容 API 的服务运行，例如 DeepSeek、Kimi、GLM 或 Qwen：用它的地址和密钥添加即可。

**13:10，一个回答。** Real 不会把智能体再包一层聊天界面。对话会停在它正在提问的地方打开，用的就是智能体自己的会话；Claude Code 对话可以同时在终端和 VS Code 中打开。你可以为 Claude Code 或 Codex 对话创建分支（Branch），换一种做法而不丢失原来的。在手机上仍是同一个会话，任何网络都能用，不需要账号：手机和 Mac 之间端到端加密，中间的中继服务器只能看到密文。

**18:40，一个想法。** AJournal 按项目保存笔记。直接在笔记里录音：Real 会转写录音，提议把多个想法拆分成各自的笔记，并附上你说出的项目文件；保存前你可以逐项检查。**Remind Me** 会让笔记回到 Needs you，**Remember This** 保存对话里的原话，**Add to &lt;chat&gt;** 把笔记放进当前对话的消息里。

**同时看多个对话。** <kbd>⌘</kbd> <kbd>E</kbd> 打开 Wall：最多 12 个对话并排显示，每个都是实时终端。你也可以让 Claude Code 或 Codex 对话把工作转交出去，它会发送给任意空间里的另一个对话。

**一张草图。** Board 是对话旁边的白板：在上面画，把它加到对话里，智能体会用便签直接在白板上回答。

**做到一半的工作。** Proactive 默认关闭，由你按空间打开。它会在相关的对话里指出你还没回答的问题或没做完的步骤。你回答 **Yes**、**Later** 或 **No**；没有你的 Yes，什么都不会发送。

更多：[使用指南](docs/guide.md)（所有界面和快捷键）、[Real 的工作原理](docs/how-it-works.md)（组成部分、隐私与网络、常见问题）、[使用场景](https://real-agents.dev/use-cases/)，以及[我如何同时运行十个智能体](https://real-agents.dev/blog/many-coding-agents/)（均为英文）。

<details>
<summary><b>限制</b>：Real 目前还做不到的</summary>

- Windows 版没有空间窗口（进入和关闭）、VS Code 集成和全局 ⌘K 面板。
- 在 Linux 服务器上，Real 运行时没有 Mac 的窗口和 VS Code 功能（[docs/self-hosting.md](docs/self-hosting.md)）。
- 并非所有功能都支持每个智能体。只有 Claude Code 对话可以在 VS Code 中打开，它们在 Real 退出后也会继续运行；其他智能体的对话会在你再次打开时继续。创建分支和每个空间使用单独账号仅支持 Claude Code 和 Codex。
- 在其他终端中以交互方式启动的 Claude Code 会话，在 Real 中是只读的，直到你在那里输入 `/bg` 把它交给 Real。
- 没有客户端连接的 Claude Code 后台会话大约一小时后会停止。它们显示为休眠，在你打开或发送消息时继续。
- Real for Android（在 Chrome 中运行的手机页面，带通知）还没有上架 Google Play；可以从源码构建（[android/README.md](android/README.md)），
  或在手机的 Chrome 中扫描同一个二维码打开 Real。

</details>

<details>
<summary><b>构建与修改</b>：源码、检查、在哪里提问</summary>

Real 由 Node 服务器（四个依赖，无框架）、React 界面和 Swift 外壳组成。[CONTRIBUTING.md](CONTRIBUTING.md) 介绍代码结构和如何从源码运行，[AGENTS.md](AGENTS.md) 介绍分支流程和检查，适用于人和编程智能体。可以从 [good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue) 开始。问题和想法请发到 [Discussions](https://github.com/RazinAleksandr/real-app/discussions)；安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

</details>

[MIT](LICENSE)。Real 是独立项目，并非由它所运行的智能体背后的公司开发。作者：**Aleksandr Razin**（[LinkedIn](https://www.linkedin.com/in/a-razin)）。如果 Real 为你节省了时间，点个 Star 能帮助更多人找到它。
