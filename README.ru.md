<p><a href="https://real-agents.dev/ru/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/hero-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/hero-light.svg#gh-light-mode-only" alt="Real. Хватит читать код. Говорите с агентами. Общее место для вас, Claude Code и Codex: карта, на которой видно, кто чем занят, и журнал, который читаете вы и агенты. Для тех, кто ведёт много сессий сразу. На картинке карта с пространствами Acme и Side project; синяя нить идёт от заголовка через чат fix-login-bug и дальше вниз по странице."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/hero-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/hero-dark.svg#gh-dark-mode-only" alt="Real. Хватит читать код. Говорите с агентами. Общее место для вас, Claude Code и Codex: карта, на которой видно, кто чем занят, и журнал, который читаете вы и агенты. Для тех, кто ведёт много сессий сразу. На картинке карта с пространствами Acme и Side project; синяя нить идёт от заголовка через чат fix-login-bug и дальше вниз по странице."></picture></a></p>

**Real** — бесплатное приложение с открытым кодом для Mac и Windows, для тех, кто ведёт много сессий Claude Code и
Codex сразу. Все сессии собраны в одном окне, и каждый чат остаётся обычной сессией, которую можно открыть и из
терминала.

[Сайт](https://real-agents.dev/ru/) · [Руководство](docs/guide.md) (на английском) · [Релизы](https://github.com/RazinAleksandr/real-app/releases) · [English](README.md) · **Русский** · [简体中文](README.zh-CN.md)

## Установка

**Mac** (Apple silicon, macOS 13.3 или новее)

```sh
brew install --cask razinaleksandr/real/real
```

Или скачайте [Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg) и перетащите Real в «Программы». Приложение подписано и
заверено Apple и обновляется само.

**Windows** (10 версии 1903 или новее либо 11; x64). Скачайте
[Real-Setup.exe](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real-Setup.exe) и запустите. Права администратора не нужны, обновляется
само. Установщик пока не подписан: если Windows покажет «Система Windows защитила ваш компьютер», нажмите
**Подробнее**, затем **Выполнить в любом случае**.

**iPhone.** Скоро в App Store. Пока можно [собрать приложение из исходников](ios/README.md) или отсканировать QR-код на
Mac и открыть Real в браузере телефона.

Нужен установленный [Claude Code](https://docs.anthropic.com/en/docs/claude-code) с выполненным входом, а если вы
пользуетесь [Codex](https://github.com/openai/codex), то и он. При первом запуске нажмите **+** в левой панели и
выберите папку, в которой работаете, например `~/work/acme`: она станет пространством, её папки — проектами, а чаты,
которые в них запускались, появятся внутри.

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/task-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/task-light.svg#gh-light-mode-only" alt="09:20. Напишите задачу. Real знает, кому её отдать. Панель ⌘K, в ней набрано «people get logged out»; нить обводит чат, который выбрал Real: fix-login-bug в Acme / website."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/task-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/task-dark.svg#gh-dark-mode-only" alt="09:20. Напишите задачу. Real знает, кому её отдать. Панель ⌘K, в ней набрано «people get logged out»; нить обводит чат, который выбрал Real: fix-login-bug в Acme / website."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/two-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/two-light.svg#gh-light-mode-only" alt="11:30. Два клиента. Два аккаунта Claude. Один компьютер. Рядом пространства Acme и Side project, у каждого свой вход в Claude и Codex; нить проходит через оба."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/two-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/two-dark.svg#gh-dark-mode-only" alt="11:30. Два клиента. Два аккаунта Claude. Один компьютер. Рядом пространства Acme и Side project, у каждого свой вход в Claude и Codex; нить проходит через оба."></picture></a>
<a href="https://real-agents.dev/ru/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/answer-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/answer-light.svg#gh-light-mode-only" alt="13:10. Ответьте с телефона. В терминале ответ уже есть. Чат dark-mode спрашивает на iPhone и в терминале на Mac: «Should dark mode follow the system setting?»; одна нить обводит ответ «Yes, follow the system» в обоих."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/answer-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/answer-dark.svg#gh-dark-mode-only" alt="13:10. Ответьте с телефона. В терминале ответ уже есть. Чат dark-mode спрашивает на iPhone и в терминале на Mac: «Should dark mode follow the system setting?»; одна нить обводит ответ «Yes, follow the system» в обоих."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/say-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/say-light.svg#gh-light-mode-only" alt="18:40. Скажите один раз. Запись будет и у вас, и у агентов. Заметка с записью на 13 секунд: нить входит в запись, расходится на три мысли и снова становится одной."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/say-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/say-dark.svg#gh-dark-mode-only" alt="18:40. Скажите один раз. Запись будет и у вас, и у агентов. Заметка с записью на 13 секунд: нить входит в запись, расходится на три мысли и снова становится одной."></picture></a>
<a href="#установка"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/end-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/end-light.svg#gh-light-mode-only" alt="Это был один день. Ваш может начаться сейчас. В следующей версии: доска, на которой вы пишете вместе с агентом, и Proactive, который напомнит о работе, брошенной на полпути."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/ru/end-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/ru/end-dark.svg#gh-dark-mode-only" alt="Это был один день. Ваш может начаться сейчас. В следующей версии: доска, на которой вы пишете вместе с агентом, и Proactive, который напомнит о работе, брошенной на полпути."></picture></a>
</p>

<sub>В окнах Real 0.9.1 на вымышленных данных, в тёмной или светлой теме, как ваш GitHub. Живые окна и короткое видео — на [real-agents.dev](https://real-agents.dev/ru/).</sub>

## Тот же день словами

**Кто чем занят.** <kbd>⌘</kbd> <kbd>G</kbd> открывает карту: пространство — область, проект — блок, чат — плашка.
Синий работает, жёлтый ждёт вашего ответа, зелёный открыт. Боковая панель и «Входящие» показывают то же.

**09:20, задача.** <kbd>⌘</kbd> <kbd>K</kbd>, а на Mac ещё и <kbd>⌥</kbd> <kbd>Space</kbd> поверх любого приложения:
напишите задачу, и Real предложит чат, в котором уже есть контекст. То же поле находит чат по названию или по тому, что
в нём говорилось, и старые чаты тоже, и показывает совпавшую строку.

**11:30, два клиента.** Пространство — часть вашей работы: своя корневая папка, свои аккаунты Claude Code и Codex, а на
Mac и свой рабочий стол с вкладками браузера и редактором, как вы их оставили. Каждая папка внутри — проект, и чат
попадает в тот проект, в котором работает. Клон репозитория и его worktree — один проект.

**13:10, ответ.** Real не оборачивает агента в ещё один чат. Чат открывается прямо на вопросе, в той же сессии, что
видят терминал и VS Code. Его можно ответвить (Branch), чтобы попробовать другой путь, не теряя первый. На телефоне это
снова та же сессия, в любой сети и без аккаунта: телефон и Mac шифруют всё сквозным шифрованием, и relay между ними
видит только шифротекст.

**18:40, мысль.** AJournal хранит заметки по проектам. Запишите голос прямо в заметке: Real расшифрует запись, предложит
разделить несколько идей на отдельные заметки и приложит файл проекта, который вы назвали; перед сохранением всё можно
проверить. **Remind Me** вернёт заметку в Needs you, **Remember This** сохранит слова из чата, **Add to &lt;чат&gt;**
добавит заметку в сообщение открытого чата.

Подробнее: [руководство](docs/guide.md) (все экраны и сочетания клавиш, на английском),
[как устроен Real](docs/how-it-works.md) (части, приватность и сеть, вопросы и ответы),
[сценарии](https://real-agents.dev/use-cases/) и
[как я веду десяток агентов сразу](https://real-agents.dev/blog/many-coding-agents/) (на английском).

<details>
<summary><b>Ограничения</b>: чего Real пока не умеет</summary>

- В Windows нет окон пространства («Войти» и «Закрыть»), интеграции с VS Code и глобальной панели ⌘K.
- Проверено с Claude Code и Codex. Чаты Codex пока не открываются в VS Code и останавливаются, когда Real закрывается
  (продолжаются, когда вы их открываете).
- Сессии, запущенные интерактивно в другом терминале, в Real только для чтения, пока вы не передадите их командой
  `/bg`.
- Фоновые сессии Claude Code без клиента засыпают примерно через час. Они показаны как спящие и продолжаются, когда вы
  их открываете или пишете в них.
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

[MIT](LICENSE). Real — независимый проект, его делают не Anthropic и не OpenAI. Автор — **Александр Разин**
([LinkedIn](https://www.linkedin.com/in/a-razin)). Если Real экономит вам время, звезда поможет другим его найти.
