<p align="center">
  <img src="site/static/media/app-icon-512.png" width="112" alt="Иконка Real">
</p>

<h1 align="center">Real</h1>

<p align="center">
  <b>Хватит читать код. Говорите с агентами.</b><br>
  Real: Agent Spaces — бесплатное приложение для Mac с открытым кодом для тех, кто ведёт много сессий Claude Code и Codex сразу.
</p>

<p align="center">
  <a href="#установка"><b>Установка</b></a> ·
  <a href="https://real-agents.dev/ru/">Сайт</a> ·
  <a href="docs/guide.md">Руководство</a> ·
  <a href="https://github.com/RazinAleksandr/real-app/releases">Релизы</a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <b>Русский</b> · <a href="README.zh-CN.md">简体中文</a></sub></p>

<p align="center">
  <a href="https://real-agents.dev/media/guide-ru.mp4"><img src="demo/assets/readme-demo-ru.gif" width="100%" alt="Real за 40 секунд: пространства с проектами и чатами, карта, на которой видно, какой чат ждёт ответа, Option-Space открывает нужный чат из любого приложения, ответ с iPhone и вход в пространство со своим рабочим столом"></a>
  <br>
  <sub>40 секунд, демо-данные. По клику — версия со звуком.</sub>
</p>

Real собирает все сессии coding-агентов в одно окно и раскладывает их так, как уже устроена ваша работа: по
пространствам (компания, клиент, исследование, свои проекты), внутри — по папкам-проектам, внутри — по чатам. Видно,
какой чат работает, а какой ждёт вас, и один клик открывает настоящую сессию. Каждое пространство может работать под
своими аккаунтами Claude и Codex. Real не оборачивает агента в ещё один чат: каждый чат остаётся обычной сессией
Claude Code или Codex, которую можно открыть и из терминала.

AJournal хранит заметки по проектам. Запишите голос прямо в заметке: Real расшифрует запись, предложит разделить несколько идей на отдельные заметки и приложит файл проекта, который вы назвали. **Remind Me** вернёт заметку в Needs you, **Remember This** сохранит слова из чата, **Work on This** передаст заметку в чат.

## Установка

```sh
brew install --cask razinaleksandr/real/real
```

Или скачайте **[Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)**, откройте и
перетащите Real в «Программы». Real подписан и заверен Apple и обновляется сам.

Нужен Mac на Apple silicon, macOS 13.3 или новее и установленный
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) с выполненным входом (и
[Codex](https://github.com/openai/codex), если вы им пользуетесь). При первом запуске нажмите **+** в левой панели и
выберите папку, в которой работаете, например `~/work/acme`: она станет пространством, её папки — проектами, а чаты,
которые в них запускались, появятся внутри.

Нет Mac под рукой? Real работает и на Linux-сервере (Docker, домашний сервер, workspace в Coder), а пользуетесь вы им из
браузера и с телефона: [docs/self-hosting.md](docs/self-hosting.md).

## Как это устроено

### Пространства, проекты, чаты

Пространство — часть вашей работы: своя корневая папка, свои аккаунты Claude Code и Codex и свои рабочие столы macOS
с окнами браузера, редактора и Finder, как вы их оставили: Close сохраняет их, Enter возвращает. Каждая папка внутри — проект, каждый чат попадает в проект, в
котором он работает. Клон репозитория и его worktree — один проект, и новый чат запускается в одной из копий, поэтому
агент читает AGENTS.md и CLAUDE.md репозитория.

<p align="center"><img src="site/static/readme/model-ru.webp" width="100%" alt="Три колонки: пространства (Acme, Side project, Personal), проекты Acme (website, api) и чаты website (dark-mode ждёт вас, fix-login-bug открыт)"></p>

### Кто вас ждёт

<kbd>⌘</kbd> <kbd>G</kbd> открывает карту: пространство — область, проект — блок, чат — плашка со статусом. Синий —
работает, жёлтый — ждёт ответа, зелёный — открыт. Чат, которому нужны вы, подсвечен; боковая панель и «Входящие»
показывают то же.

<p align="center"><img src="site/static/readme/map.webp" width="100%" alt="Карта подсвечивает работающий чат, затем тот, что ждёт ответа"></p>

### Один клик — и вы в настоящей сессии

Двойной клик по чату открывает его сессию прямо на вопросе, который задаёт агент. Это та же сессия, что видят
терминал и VS Code. Чат можно ответвить (Branch), чтобы попробовать другой путь, не теряя первый. А
<kbd>⌥</kbd> <kbd>Space</kbd> поверх любого приложения: наберите задачу, и Real предложит чат, у которого уже есть
контекст.

<p align="center"><img src="site/static/readme/session.webp" width="100%" alt="Двойной клик по чату dark-mode открывает его сессию Claude Code с вопросом агента"></p>

### Real для iPhone

Отсканируйте QR-код на Mac — и пространства, чаты, карта и AJournal на телефоне, в любой сети и без аккаунта:
телефон и Mac шифруют всё сквозным шифрованием, и relay между ними видит только шифротекст. Чат открывается в своём
терминале с рядом клавиш или как переписка, где на вопрос отвечаешь касанием.

<p align="center">
  <img src="site/static/media/iphone-home-390.webp" width="250" alt="Real для iPhone: чат, который ждёт вас, затем пространства Northwind, Research и Personal">
  &nbsp;
  <img src="site/static/media/iphone-chat-390.webp" width="250" alt="Real для iPhone: чат спрашивает, что делать, если пользователь потерял единственный passkey, и три ответа на выбор">
  &nbsp;
  <img src="site/static/media/iphone-terminal-390.webp" width="250" alt="Real для iPhone: тот же чат в терминале, над полем ввода — ряд клавиш">
</p>

Подробнее: [руководство](docs/guide.md) (все экраны и сочетания клавиш, на английском),
[как устроен Real](docs/how-it-works.md) (части, приватность и сеть, вопросы и ответы),
[сценарии](https://real-agents.dev/use-cases/) и
[как я веду десяток агентов сразу](https://real-agents.dev/blog/many-coding-agents/) (на английском).

## Ограничения

- Приложение только для Mac на Apple silicon, macOS 13.3 или новее. На Linux-сервере Real работает без функций окон
  Mac и VS Code ([docs/self-hosting.md](docs/self-hosting.md)).
- Проверено с Claude Code и Codex. Чаты Codex пока не открываются в VS Code и останавливаются, когда Real
  закрывается (продолжаются, когда вы их открываете).
- Сессии, запущенные интерактивно в другом терминале, в Real только для чтения, пока вы не передадите их командой
  `/bg`.
- Фоновые сессии Claude Code без клиента засыпают примерно через час. Они показаны как спящие и продолжаются, когда
  вы их открываете или пишете в них.
- Real для iPhone ещё нет в App Store; пока его нет, соберите его из исходников ([ios/README.md](ios/README.md)) или
  откройте Real в браузере телефона по тому же QR-коду.
- Для сборки приложения для Mac из исходников нужен `ctx`, его исходники пока не открыты. Сервер и веб-интерфейс
  собираются без него ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Разработка

Real — это сервер на Node (четыре зависимости, без фреймворка), интерфейс на React и оболочка на Swift. В
[CONTRIBUTING.md](CONTRIBUTING.md) — карта кода и запуск из исходников, в [AGENTS.md](AGENTS.md) — ветки и
проверки, для людей и coding-агентов. Начать удобно с задач
[good first issue](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue). Вопросы и идеи — в
[Discussions](https://github.com/RazinAleksandr/real-app/discussions), уязвимости — приватно, как описано в
[SECURITY.md](SECURITY.md).

## Лицензия

[MIT](LICENSE). Real — независимый проект, его делают не Anthropic и не OpenAI. Автор — **Александр Разин**
([LinkedIn](https://www.linkedin.com/in/a-razin)).

Если Real экономит вам время, звезда поможет другим его найти. Вопросы и идеи — в [Discussions](https://github.com/RazinAleksandr/real-app/discussions).

Из одной голосовой записи можно сделать несколько заметок. Проверьте заголовок, тему, текст и фрагмент аудио каждой заметки. Подходящие файлы проекта можно выбрать перед сохранением.
