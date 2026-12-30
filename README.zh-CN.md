<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/hero-phone.svg"><img align="top" width="100%" src="demo/assets/readme/zh-CN/hero.svg" alt="Real。别再读代码了。和你的智能体对话。你与 Claude Code、Codex 和其他编程智能体共用的地方：一张地图，看清谁在做什么；一本日志，你和智能体都能读。适合同时运行许多会话的人。图中是带有 Acme 和 Side project 两个 Space的地图；一条蓝线从标题出发，绕过对话 fix-login-bug，一直向下穿过整个页面。"></picture></a></p>

你同时开着六个智能体。一个十分钟前就做完了；另一个午饭前问了你一个只需回答“是”或“否”的问题，之后一直停着。为了找到它，你只能一个个翻标签页。

Real 把等你回复的会话放在首页，每个会话都显示智能体的最后一条消息。<kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>I</kbd> 打开等得最久的那个。你不在电脑前时，iPhone 会收到通知，可以直接在手机上回复。

<p><a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/needs-you-phone.webp"><img width="100%" src="demo/assets/readme/needs-you.webp" alt="Real 首页的 Needs you 区域：等待回复的会话。每张卡片上有会话名称、停了多久、智能体的最后一条消息，以及所属客户和项目。"></picture></a></p>

**Real** 是一款免费、开源的 Mac 和 Windows 桌面应用，在一个窗口里管理 Claude Code、Codex、Google Antigravity、Qwen Code、Kimi Code 和 OpenCode 的会话。它们按项目整理，旁边有智能体也能使用的笔记和白板，还可以用手机回复。

[中文介绍](https://real-agents.dev/zh/) · [使用指南](docs/guide.md)（英文） · [版本发布](https://github.com/RazinAleksandr/real-app/releases) · [English](README.md) · [Русский](README.ru.md) · **简体中文**

## 用手机回复智能体

同一批会话可以在 iPhone 应用（测试版）或任何手机的浏览器里打开。扫一次二维码就能连上，不用注册。你可以查看智能体做了什么，点一下回答它的问题，也可以在电脑上新建会话。有会话在等你回复时，iPhone 应用会发通知。

Mac 和 Windows 都支持，电脑需要保持开机。[连接方法](docs/guide.md#phone-remote)（英文）。

> 在中国大陆：手机默认通过我们的中继服务器连接电脑。2026 年 12 月 30 日，我们从大陆 8 个机房节点测试，都连不上它。请用手机浏览器，通过同一个 Wi‑Fi 或 Tailscale 打开 Real；iPhone 应用必须经过中继，目前在大陆很可能用不了。[详细说明](https://real-agents.dev/zh/#phone)。

## 国内模型

Qwen Code 和 Kimi Code 用各自的登录方式。Claude Code 也可以接入 DeepSeek、Kimi、GLM、Qwen 等提供 Anthropic 兼容接口的服务：填入接口地址和 API 密钥，就可以给一个 Space（工作空间）或单个会话使用。

## 找到两周前的会话

<kbd>⌘</kbd> <kbd>K</kbd> 按会话内容查找，你写的和智能体写的都能搜到。选一个你平时工作的文件夹，Real 会列出其中的历史会话，包括安装 Real 之前的。

## 工作和个人项目各用各的账号

每个客户或公司对应一个 Space，有自己的文件夹以及 Claude 和 Codex 账号。新会话使用所在 Space 的账号，两个客户的任务可以同时进行。[智能体能看到其他 Space 的什么](#安装之前)


## 智能体也能读的笔记

用手机录下一个想法，Real 会把它转成文字，归到相应的项目。你可以把笔记加到会话里，也可以让智能体自己去读项目的笔记。智能体也会写：图中最上面那条，是其中一个智能体查到的登录有效期。

<p><a href="docs/guide.md#ajournal"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/journal-phone.webp"><img width="100%" src="demo/assets/readme/journal.webp" alt="Claude Code 会话，旁边打开着笔记。项目里的笔记：一条是智能体写的登录有效期说明，一条是包含三个想法的 13 秒录音，一条是从会话中保留的引文。"></picture></a></p>

## 会话旁边的白板

画出页面或数据流，点 **Add to Chat**，智能体会收到图片，以及图中文字和箭头的列表。它也可以直接在白板上回复，把便签连到你画的方框上。图中绿色的便签来自 Codex。

<p><a href="docs/guide.md#board"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/board-phone.webp"><img width="100%" src="demo/assets/readme/board.webp" alt="白板上是发布页的规划：方框、箭头和一张黄色便签。Codex 在旁边的会话中收到白板后做好了页面，并在第一个方框旁贴了一张绿色便签。"></picture></a></p>

## 做到一半停下的任务

图中的智能体写了“接下来是登录”就停了，之后你也忘了回来。Real 可以找出这样的会话，并拟好一条让智能体继续工作的消息。在你点 Yes 之前，不会发送任何消息。如果消息里缺少只有你才知道的答案，点 Yes 只会把草稿放进会话，由你补完再发。这个功能叫 Proactive，默认关闭，需要为每个 Space 单独开启。

<p><a href="docs/guide.md#proactive"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/proactive-phone.webp"><img width="100%" src="demo/assets/readme/proactive.webp" alt="会话中，智能体完成了注册和订单的测试，并写道接下来是登录。上方的卡片：“Write the login tests”、要发送的消息，以及 Yes, send、Edit first、Later、No 按钮。"></picture></a></p>

## 另外

- 会话在你选的文件夹里运行，是不是 Git 仓库都可以。Real 不会创建 Git 分支或 worktree。如果两个智能体要改同一批文件，请自己建 worktree，或让智能体来建。
- <kbd>⌘</kbd> <kbd>G</kbd> 打开地图，在一个屏幕上显示所有项目和会话。<kbd>⌘</kbd> <kbd>E</kbd> 可以并排显示最多 12 个会话。在 Windows 上，地图是 Ctrl+G，并排显示是 Ctrl+Shift+E。
- 会话由智能体自己保存。例如，不用 Real 也能通过 `claude --resume` 打开 Claude Code 的会话。
- 会话可以移到另一个 Space，文件夹和账号保持不变。

<p><a href="https://real-agents.dev/media/clip.mp4"><img width="100%" src="demo/assets/readme/demo.gif" alt="15 秒了解 Real（示例数据）：地图显示所有 Space 时，在手机上回复会话；智能体在白板上用便签讲解问题；Mac 和手机上的笔记；Proactive 提出下一步，会话开始工作。点击观看视频。"></a></p>

## 安装

**Mac**（Apple 芯片，macOS 13.3 或更高版本）

```sh
brew install --cask razinaleksandr/real/real
```

或者下载 [Real.dmg](https://dl.real-agents.dev/mac?src=readme)，把 Real 拖到“应用程序”。应用经过 Apple 签名和公证，并会自动更新。

**Windows**（Windows 10 或 11，x64）。从 [Microsoft Store](https://apps.microsoft.com/detail/9nd6cbgjtv7x) 安装，并由商店自动更新（需要 Windows 10 2004 或更高版本）。

也可以下载 [Real-Setup.exe](https://dl.real-agents.dev/windows?src=readme) 并运行（需要 1903 或更高版本）。不需要管理员权限，会自动更新。这个安装程序暂未签名：如果 Windows 提示“Windows 已保护你的电脑”，点击 **更多信息**，再点击 **仍要运行**。

**iPhone。** TestFlight 测试版：[加入测试](https://testflight.apple.com/join/J3vRyPaR)。即将上架 App Store。也可以[从源码构建](ios/README.md)，或扫描 Mac 上的二维码，在手机浏览器里打开 Real。

Real 也能运行在 Linux 服务器上（Docker、家用服务器、Coder 工作区），通过浏览器和手机使用：
[docs/self-hosting.md](docs/self-hosting.md)。

至少需要安装一个智能体：[Claude Code](https://docs.anthropic.com/en/docs/claude-code)、[Codex](https://github.com/openai/codex)、[Google Antigravity](https://antigravity.google/docs/cli/)、[Qwen Code](https://github.com/QwenLM/qwen-code)、[Kimi Code](https://github.com/MoonshotAI/kimi-code) 或 [OpenCode 2](https://github.com/sst/opencode)。首次启动时，点击左栏的 **+**，选择你工作的文件夹，例如 `~/work/acme`：它会成为一个 Space，里面的文件夹成为项目，在其中运行过的对话也会出现在对应项目里。

## 安装之前

- 应用无需注册，没有遥测。它会到 GitHub 检查更新。本页的下载链接会[统计下载次数](https://real-agents.dev/privacy/)。手机通过我们的中继服务器连接电脑，端到端加密。
- 一个 Space 里的智能体能看到其他 Space 的会话列表，也能给它们发消息。
- 新安装的 Real 中，智能体默认使用自带的 Auto 模式：日常操作直接做，它认为有风险的操作会先问你。每个会话都可以换成其他模式。
- 语音笔记由 OpenAI 转写，使用你的 Codex 账号或 API 密钥。如果都不可用，就用你电脑上的 Whisper。
- Proactive 用你的账号把最近会话的片段发给 Claude Haiku，没有登录 Claude 时发给 Codex。每个 Space 每天最多检查 4、8 或 16 次，由你选择；使用 Haiku 时，按 API 价格每次约 0.002 到 0.004 美元。
- 如果会话在其他终端中打开，Real 无法判断它是否在等你回复。**Move here** 会关闭原终端里的会话，并在 Real 中继续；在 Claude Code 中输入 `/bg`，不用关闭就能交给 Real。
- Real 没有 diff 视图，也没有 pull request 界面。如果你平时离不开它们，或者希望每个任务都有单独的 worktree，[Orca 或 T3 Code](https://real-agents.dev/compare/) 更适合你。

更多：[使用指南](docs/guide.md)（所有界面和快捷键）、[Real 的工作原理](docs/how-it-works.md)（组成部分、隐私与网络、常见问题）、[使用场景](https://real-agents.dev/use-cases/)，以及[我如何同时运行十个智能体](https://real-agents.dev/blog/many-coding-agents/)（均为英文）。

<details>
<summary><b>限制</b>：Real 目前还做不到的</summary>

- Windows 版暂不支持：每个 Space 的独立桌面（Enter 和 Close 按钮）、VS Code 集成、全局 ⌘K 面板。
- 在 Linux 服务器上，不支持 Mac 版的窗口功能和 VS Code 功能（[docs/self-hosting.md](docs/self-hosting.md)）。
- 并非所有功能都支持每个智能体。只有 Claude Code 会话可以在 VS Code 中打开，它们在 Real 退出后也会继续运行；其他智能体的会话会在你再次打开时继续。从会话分叉出新会话，以及每个 Space 使用单独账号，仅支持 Claude Code 和 Codex。
- 未在任何窗口中打开的 Claude Code 后台会话大约一小时后会停止。它们显示为休眠，在你打开或发送消息时继续。
- Real for Android（在 Chrome 中运行的手机页面，带通知）还没有上架 Google Play；可以从源码构建（[android/README.md](android/README.md)），
  或在手机的 Chrome 中扫描同一个二维码打开 Real。

</details>

<details>
<summary><b>构建与修改</b>：源码、检查、在哪里提问</summary>

Real 由 Node 服务器（四个依赖，无框架）、React 界面和 Swift 外壳组成。[CONTRIBUTING.md](CONTRIBUTING.md) 介绍代码结构和如何从源码运行，[AGENTS.md](AGENTS.md) 介绍分支流程和检查，适用于人和编程智能体。可以从 [good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue) 开始。问题和想法请发到 [Discussions](https://github.com/RazinAleksandr/real-app/discussions)；安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

</details>

[MIT](LICENSE)。Real 是独立项目，与上述智能体的开发公司无关。作者：**Aleksandr Razin**（[LinkedIn](https://www.linkedin.com/in/a-razin)）。如果 Real 为你节省了时间，点个 Star 能帮助更多人找到它。
