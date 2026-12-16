<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/hero-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/hero-light.svg#gh-light-mode-only" alt="Real。别再读代码了。和你的智能体对话。你与 Claude Code、Codex 共用的地方：一张地图，看清谁在做什么；一本日志，你和智能体都能读。适合同时运行许多会话的人。图中是带有 Acme 和 Side project 两个空间的地图；一条蓝线从标题出发，绕过对话 fix-login-bug，一直向下穿过整个页面。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/hero-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/hero-dark.svg#gh-dark-mode-only" alt="Real。别再读代码了。和你的智能体对话。你与 Claude Code、Codex 共用的地方：一张地图，看清谁在做什么；一本日志，你和智能体都能读。适合同时运行许多会话的人。图中是带有 Acme 和 Side project 两个空间的地图；一条蓝线从标题出发，绕过对话 fix-login-bug，一直向下穿过整个页面。"></picture></a></p>

**Real** 是一款免费开源的 Mac 和 Windows 应用，适合同时运行许多 Claude Code 和 Codex 会话的人。所有会话都在一个窗口里，每个对话仍是普通的会话，也可以在终端里打开。

[官网](https://real-agents.dev/) · [使用指南](docs/guide.md)（英文） · [版本发布](https://github.com/RazinAleksandr/real-app/releases) · [English](README.md) · [Русский](README.ru.md) · **简体中文**

## 安装

**Mac**（Apple 芯片，macOS 13.3 或更高版本）

```sh
brew install --cask razinaleksandr/real/real
```

或者下载 [Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)，把 Real 拖到“应用程序”。应用经过 Apple 签名和公证，并会自动更新。

**Windows**（Windows 10 1903 或更高版本，或 Windows 11；x64）。下载 [Real-Setup.exe](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real-Setup.exe) 并运行。不需要管理员权限，会自动更新。安装程序暂未签名：如果 Windows 提示“Windows 已保护你的电脑”，点击 **更多信息**，再点击 **仍要运行**。

**iPhone。** 即将上架 App Store。在此之前，可以[从源码构建](ios/README.md)，或扫描 Mac 上的二维码，在手机浏览器里打开 Real。

需要已安装并登录的 [Claude Code](https://docs.anthropic.com/en/docs/claude-code)；如果使用 [Codex](https://github.com/openai/codex)，也要登录。首次启动时，点击左栏的 **+**，选择你工作的文件夹，例如 `~/work/acme`：它会成为一个空间，里面的文件夹成为项目，在其中运行过的对话也会出现在对应项目里。

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/task-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/task-light.svg#gh-light-mode-only" alt="09:20。写下任务。Real 知道该交给谁。⌘K 面板里输入了 “people get logged out”；蓝线绕过 Real 选出的对话：Acme / website 里的 fix-login-bug。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/task-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/task-dark.svg#gh-dark-mode-only" alt="09:20。写下任务。Real 知道该交给谁。⌘K 面板里输入了 “people get logged out”；蓝线绕过 Real 选出的对话：Acme / website 里的 fix-login-bug。"></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/two-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/two-light.svg#gh-light-mode-only" alt="11:30。两个客户。两个 Claude 账号。一台电脑。空间 Acme 和 Side project 并排，各有自己的 Claude 和 Codex 登录；蓝线穿过两者。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/two-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/two-dark.svg#gh-dark-mode-only" alt="11:30。两个客户。两个 Claude 账号。一台电脑。空间 Acme 和 Side project 并排，各有自己的 Claude 和 Codex 登录；蓝线穿过两者。"></picture></a>
<a href="https://real-agents.dev/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/answer-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/answer-light.svg#gh-light-mode-only" alt="13:10。在手机上回答。终端里已经有了。对话 dark-mode 在 iPhone 和 Mac 的终端里问同一个问题：“Should dark mode follow the system setting?”；同一条线绕过两处的回答 “Yes, follow the system”。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/answer-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/answer-dark.svg#gh-dark-mode-only" alt="13:10。在手机上回答。终端里已经有了。对话 dark-mode 在 iPhone 和 Mac 的终端里问同一个问题：“Should dark mode follow the system setting?”；同一条线绕过两处的回答 “Yes, follow the system”。"></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/say-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/say-light.svg#gh-light-mode-only" alt="18:40。说一次。你和智能体都有了。一条带有 13 秒录音的笔记：蓝线进入录音，分成三个想法，再合为一条。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/say-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/say-dark.svg#gh-dark-mode-only" alt="18:40。说一次。你和智能体都有了。一条带有 13 秒录音的笔记：蓝线进入录音，分成三个想法，再合为一条。"></picture></a>
<a href="#安装"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/end-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/end-light.svg#gh-light-mode-only" alt="这就是一天。你的一天现在开始。下一个版本：一块你和智能体都能写的白板，以及 Proactive：它会指出做到一半的工作。"></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/zh-CN/end-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/zh-CN/end-dark.svg#gh-dark-mode-only" alt="这就是一天。你的一天现在开始。下一个版本：一块你和智能体都能写的白板，以及 Proactive：它会指出做到一半的工作。"></picture></a>
</p>

<sub>窗口是 Real 0.9.1，使用示例数据，深色或浅色跟随你的 GitHub 主题。可以操作的窗口和一段短视频在 [real-agents.dev](https://real-agents.dev/)。</sub>

## 用文字再讲一遍这一天

**谁在做什么。** <kbd>⌘</kbd> <kbd>G</kbd> 打开地图：空间是区域，项目是方块，对话是标签。蓝色表示正在工作，黄色表示在等你回答，绿色表示已打开。侧边栏和收件箱也同样显示。

**09:20，一个任务。** 按 <kbd>⌘</kbd> <kbd>K</kbd>，在 Mac 上还可以在任何应用上按 <kbd>⌥</kbd> <kbd>Space</kbd>：写下任务，Real 会推荐已经有上下文的对话。同一个输入框也能按名称或对话里说过的内容找到对话（包括较早的对话），并显示匹配的那一行。

**11:30，两个客户。** 空间是你工作的一部分：有自己的根文件夹、自己的 Claude Code 和 Codex 账号；在 Mac 上还有自己的桌面，浏览器标签页和编辑器都保持你离开时的样子。空间里的每个文件夹是一个项目，每个对话归入它运行所在的项目。一个仓库的克隆和它的 worktree 算作一个项目。

**13:10，一个回答。** Real 不会把智能体再包一层聊天界面。对话会停在它正在提问的地方打开，和终端、VS Code 看到的是同一个会话。你可以为它创建分支（Branch），换一种做法而不丢失原来的。在手机上仍是同一个会话，任何网络都能用，不需要账号：手机和 Mac 之间端到端加密，中间的中继服务器只能看到密文。

**18:40，一个想法。** AJournal 按项目保存笔记。直接在笔记里录音：Real 会转写录音，提议把多个想法拆分成各自的笔记，并附上你说出的项目文件；保存前你可以逐项检查。**Remind Me** 会让笔记回到 Needs you，**Remember This** 保存对话里的原话，**Add to &lt;chat&gt;** 把笔记放进当前对话的消息里。

更多：[使用指南](docs/guide.md)（所有界面和快捷键）、[Real 的工作原理](docs/how-it-works.md)（组成部分、隐私与网络、常见问题）、[使用场景](https://real-agents.dev/use-cases/)，以及[我如何同时运行十个智能体](https://real-agents.dev/blog/many-coding-agents/)（均为英文）。

<details>
<summary><b>限制</b>：Real 目前还做不到的</summary>

- Windows 版没有空间窗口（进入和关闭）、VS Code 集成和全局 ⌘K 面板。
- 已验证的智能体是 Claude Code 和 Codex。Codex 对话暂时不能在 VS Code 中打开，并且会在 Real 退出时停止（再次打开时继续）。
- 在其他终端中以交互方式启动的会话，在 Real 中是只读的，直到你在那里输入 `/bg` 把它交给 Real。
- 没有客户端连接的 Claude Code 后台会话大约一小时后会停止。它们显示为休眠，在你打开或发送消息时继续。
- 从源码构建 Mac 应用需要 `ctx`，它的源码尚未公开。服务器和网页界面不需要它也能构建（[CONTRIBUTING.md](CONTRIBUTING.md)）。

</details>

<details>
<summary><b>构建与修改</b>：源码、检查、在哪里提问</summary>

Real 由 Node 服务器（四个依赖，无框架）、React 界面和 Swift 外壳组成。[CONTRIBUTING.md](CONTRIBUTING.md) 介绍代码结构和如何从源码运行，[AGENTS.md](AGENTS.md) 介绍分支流程和检查，适用于人和编程智能体。可以从 [good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue) 开始。问题和想法请发到 [Discussions](https://github.com/RazinAleksandr/real-app/discussions)；安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

</details>

[MIT](LICENSE)。Real 是独立项目，并非由 Anthropic 或 OpenAI 开发。作者：**Aleksandr Razin**（[LinkedIn](https://www.linkedin.com/in/a-razin)）。如果 Real 为你节省了时间，点个 Star 能帮助更多人找到它。
