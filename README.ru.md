<p><a href="https://real-agents.dev/ru/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/hero-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/hero.svg" alt="Real. Хватит читать код. Говорите с агентами. Общее место для вас, Claude Code, Codex и других coding-агентов: карта, на которой видно, кто чем занят, и журнал, который читаете вы и агенты. Для тех, кто ведёт много сессий сразу. На картинке карта с пространствами Acme и Side project; синяя нить идёт от заголовка через чат fix-login-bug и дальше вниз по странице."></picture></a></p>

<p><a href="https://real-agents.dev/media/clip.mp4"><img width="100%" src="demo/assets/readme/demo.gif" alt="Real за 15 секунд, на вымышленных данных: ответ чату с телефона, пока карта показывает все пространства; агент объясняет ошибку стикерами на доске; AJournal на Mac и телефоне; Proactive предлагает следующий шаг, и чат берётся за работу. Нажмите, чтобы открыть видео."></a></p>

**Real** — бесплатное приложение с открытым кодом для Mac и Windows, для тех, кто ведёт много сессий
coding-агентов сразу: Claude Code, Codex, Google Antigravity, Qwen Code, Kimi Code, OpenCode и Orbit. Они собраны в одном окне, и каждый чат остаётся обычной сессией, которую можно открыть и из
терминала.

[Сайт](https://real-agents.dev/ru/) · [Руководство](docs/guide.md) (на английском) · [Релизы](https://github.com/RazinAleksandr/real-app/releases) · [English](README.md) · **Русский** · [简体中文](README.zh-CN.md)

Орб в заголовке окна — проактивный слой Real; он выключен, пока вы не включите его для пространства. Он показывает работу, которая выглядит забытой или брошенной на полпути (вопрос, на который вы не ответили, упавшую работу, следующий шаг, идею), прямо в том чате, к которому она относится, а вы отвечаете **Yes**, **Later** или **No**. Ползунок задаёт, сколько он говорит; без вашего Yes ничего не отправляется.

## Установка

**Mac** (Apple silicon, macOS 13.3 или новее)

```sh
brew install --cask razinaleksandr/real/real
```

Или скачайте [Real.dmg](https://dl.real-agents.dev/mac?src=readme) и перетащите Real в «Программы». Приложение подписано и
заверено Apple и обновляется само.

**Windows** (10 версии 1903 или новее либо 11; x64). Скачайте
[Real-Setup.exe](https://dl.real-agents.dev/windows?src=readme) и запустите. Права администратора не нужны, обновляется
само. Установщик пока не подписан: если Windows покажет «Система Windows защитила ваш компьютер», нажмите
**Подробнее**, затем **Выполнить в любом случае**.

**iPhone.** Бета в TestFlight: [присоединиться к бете](https://testflight.apple.com/join/J3vRyPaR). Скоро в App Store. Ещё можно
[собрать приложение из исходников](ios/README.md) или отсканировать QR-код на Mac и открыть Real в браузере телефона.

Нужен хотя бы один установленный агент: [Claude Code](https://docs.anthropic.com/en/docs/claude-code),
[Codex](https://github.com/openai/codex), [Google Antigravity](https://antigravity.google/docs/cli/),
[Qwen Code](https://github.com/QwenLM/qwen-code), [Kimi Code](https://github.com/MoonshotAI/kimi-code),
[OpenCode](https://github.com/sst/opencode) 2 или [Orbit](https://github.com/RazinAleksandr/orbit-agent), новый
небольшой агент, который делается вместе с Real. При первом запуске нажмите **+** в левой панели и
выберите папку, в которой работаете, например `~/work/acme`: она станет пространством, её папки — проектами, а чаты,
которые в них запускались, появятся внутри.

Нет Mac под рукой? Real работает и на Linux-сервере (Docker, домашний сервер, workspace в Coder), а пользуетесь вы им из
браузера и с телефона: [docs/self-hosting.md](docs/self-hosting.md).

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/task-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/task.svg" alt="09:20. Напишите задачу. Real знает, кому её отдать. Панель ⌘K, в ней набрано «people get logged out»; нить обводит чат, который выбрал Real: fix-login-bug в Acme / website."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/two-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/two.svg" alt="11:30. Два клиента. Два аккаунта Claude. Один компьютер. Рядом пространства Acme и Side project, у каждого свой вход в Claude и Codex; нить проходит через оба."></picture></a>
<a href="https://real-agents.dev/ru/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/answer-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/answer.svg" alt="13:10. Ответьте с телефона. В терминале ответ уже есть. Чат dark-mode спрашивает на iPhone и в терминале на Mac: «Should dark mode follow the system setting?»; одна нить обводит ответ «Yes, follow the system» в обоих."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/say-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/say.svg" alt="18:40. Скажите один раз. Запись будет и у вас, и у агентов. Заметка с записью на 13 секунд: нить входит в запись, расходится на три мысли и снова становится одной."></picture></a>
<a href="#установка"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/end-phone.svg"><img align="top" width="100%" src="demo/assets/readme/ru/end.svg" alt="Это был один день. Ваш может начаться сейчас."></picture></a>
</p>

<sub>Это окна самого Real, на вымышленных данных. Живые окна и короткое видео — на [real-agents.dev](https://real-agents.dev/ru/).</sub>

## Тот же день словами

**Кто чем занят.** <kbd>⌘</kbd> <kbd>G</kbd> открывает карту: пространство — область, проект — блок, чат — плашка.
Синий работает, жёлтый ждёт вашего ответа, зелёный открыт. Боковая панель и «Входящие» показывают то же.

**09:20, задача.** <kbd>⌘</kbd> <kbd>K</kbd>, а на Mac ещё и <kbd>⌥</kbd> <kbd>Space</kbd> поверх любого приложения:
напишите задачу, и Real предложит чат, в котором уже есть контекст. То же поле находит чат по названию или по тому, что
в нём говорилось, и старые чаты тоже, и показывает совпавшую строку.

**11:30, два клиента.** Пространство — часть вашей работы: своя корневая папка, свои аккаунты Claude Code и Codex, а на
Mac и свой рабочий стол с вкладками браузера и редактором, как вы их оставили. Каждая папка внутри — проект, и чат
попадает в тот проект, в котором работает. Клон репозитория и его worktree — один проект. Аккаунт Claude может
работать и через другого провайдера с API, совместимым с Anthropic, например DeepSeek, Kimi, GLM или Qwen: добавьте его
по адресу и ключу.

**13:10, ответ.** Real не оборачивает агента в ещё один чат. Чат открывается прямо на вопросе, в собственной сессии
агента; чат Claude Code может быть одновременно открыт в терминале и в VS Code. Чат Claude Code или Codex можно ответвить
(Branch), чтобы попробовать другой путь, не теряя первый. На телефоне это
снова та же сессия, в любой сети и без аккаунта: телефон и Mac шифруют всё сквозным шифрованием, и relay между ними
видит только шифротекст.

**18:40, мысль.** AJournal хранит заметки по проектам. Запишите голос прямо в заметке: Real расшифрует запись, предложит
разделить несколько идей на отдельные заметки и приложит файл проекта, который вы назвали; перед сохранением всё можно
проверить. **Remind Me** вернёт заметку в Needs you, **Remember This** сохранит слова из чата, **Add to &lt;чат&gt;**
добавит заметку в сообщение открытого чата.

**Много чатов сразу.** <kbd>⌘</kbd> <kbd>E</kbd> открывает Wall: до 12 чатов рядом, в каждом живой терминал.
Попросите чат Claude Code или Codex передать работу, и он отправит её в другой чат, в любом пространстве.

**Рисунок.** Board — доска рядом с чатом: нарисуйте на ней, добавьте её в чат, и агент ответит стикером прямо на доске.

**Брошенное на полпути.** Proactive выключен, пока вы не включите его для пространства. Он напомнит о вопросе без ответа
или о недоделанном шаге прямо в том чате, где это было. Вы отвечаете **Yes**, **Later** или **No**; без вашего Yes ничего
не отправляется.

Подробнее: [руководство](docs/guide.md) (все экраны и сочетания клавиш, на английском),
[как устроен Real](docs/how-it-works.md) (части, приватность и сеть, вопросы и ответы),
[сценарии](https://real-agents.dev/use-cases/) и
[как я веду десяток агентов сразу](https://real-agents.dev/blog/many-coding-agents/) (на английском).

<details>
<summary><b>Ограничения</b>: чего Real пока не умеет</summary>

- В Windows нет окон пространства («Войти» и «Закрыть»), интеграции с VS Code и глобальной панели ⌘K.
- На Linux-сервере Real работает без окон Mac и функций VS Code
  ([docs/self-hosting.md](docs/self-hosting.md)).
- Не всё работает с каждым агентом. В VS Code открываются только чаты Claude Code. Они же продолжают работать, когда
  Real закрыт; остальные продолжаются, когда вы их открываете. Ответвить чат и завести отдельный аккаунт для
  пространства можно в Claude Code и Codex.
- Сессии Claude Code, запущенные интерактивно в другом терминале, в Real только для чтения, пока вы не передадите их командой
  `/bg`.
- Фоновые сессии Claude Code без клиента засыпают примерно через час. Они показаны как спящие и продолжаются, когда вы
  их открываете или пишете в них.
- Real для Android (страница для телефона в Chrome, с уведомлениями) ещё нет в Google Play; соберите его из исходников
  ([android/README.md](android/README.md)) или откройте Real в Chrome на телефоне по тому же QR-коду.
- Для сборки приложения для Mac из исходников нужен `ctx`, его исходники пока не открыты. Сервер и веб-интерфейс
  собираются без него ([CONTRIBUTING.md](CONTRIBUTING.md)).

</details>

<details>
<summary><b>Собрать и изменить</b>: исходники, проверки, где спросить</summary>

Real — это сервер на Node (четыре зависимости, без фреймворка), интерфейс на React и оболочка на Swift. В
[CONTRIBUTING.md](CONTRIBUTING.md) — карта кода и запуск из исходников, в [AGENTS.md](AGENTS.md) — ветки и проверки, для
людей и coding-агентов. Начать удобно с задач [good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue). Вопросы и идеи — в
[Discussions](https://github.com/RazinAleksandr/real-app/discussions), уязвимости — приватно, как описано в [SECURITY.md](SECURITY.md).

</details>

[MIT](LICENSE). Real — независимый проект, его не делает ни одна из компаний, чьих агентов он запускает. Автор — **Александр Разин**
([LinkedIn](https://www.linkedin.com/in/a-razin)). Если Real экономит вам время, звезда поможет другим его найти.
