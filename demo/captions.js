// Every word of the video guide that is not app UI. Same visuals, two languages.
// captions: [main line, optional small subline] per beat (map, session, palette, phone, space).
// voice: the voice-over, one line per beat (title, map, session, palette, phone, space, end), spelled for the
// speech engine (demo/voice.mjs): the Russian lines write English names the way they are said.
export default {
  ru: {
    tagline: 'Все coding-агенты. В одном месте.',
    captions: [
      ['Пространства → проекты → чаты', 'видно, кто работает, а кто ждёт тебя'],
      ['Клик — и ты в настоящей сессии агента', ''],
      ['⌥Space: напиши задачу — Real откроет нужный чат', ''],
      ['Агент ждёт? Ответь с телефона', 'пуш · ответ одним касанием · настоящий терминал'],
      ['Вход в пространство: свой рабочий стол, все окна на месте', 'и свой аккаунт агента'],
    ],
    endTitle: ['Все coding-агенты.', 'В одном месте.'],
    endSub: ['Вам не нужен IDE для кода.', 'Вам нужен IDE для агентов.'],
    endAgents: 'Проверено: Claude Code · Codex',
    endOss: 'Открытый код · MIT',
    voice: [
      'Рил. Все ваши кодинг-агенты — в одном месте.',
      'Пространства, проекты и чаты — на одной живой карте. Видно, кто работает, а кто ждёт вас.',
      'Двойной клик — и вы в настоящей сессии, там, где агент задал вопрос.',
      'Нажмите Опшн Спейс, напишите задачу — и Рил откроет нужный чат, уже с вашим текстом.',
      'Отошли от компьютера? Рил пришлёт пуш на телефон. Ответьте одним касанием или откройте настоящий терминал.',
      'Войдите в пространство — и ваш стол вернётся: браузер, редактор и свой аккаунт.',
      'Вам не нужен ай-ди-и для кода. Вам нужен ай-ди-и для агентов. Открытый код.',
    ],
  },
  en: {
    tagline: 'All your coding agents. One place.',
    captions: [
      ['Spaces → projects → chats', "see who's working and who needs you"],
      ["Click — you're in the agent's real session", ''],
      ['⌥Space: type a task — Real opens the right chat', ''],
      ['An agent needs you? Answer from your phone', 'a push · one tap to answer · the real terminal'],
      ['Enter a Space: its own desktop, windows restored', 'and its own agent account'],
    ],
    endTitle: ['All your coding agents.', 'One place.'],
    endSub: ['You don’t need an IDE for code.', 'You need an IDE for agents.'],
    endAgents: 'Verified: Claude Code · Codex',
    endOss: 'Open source · MIT',
    voice: [
      'Real. All your coding agents, in one place.',
      'Every Space, project and chat, on one live map. You see who is working, and who needs you.',
      'Double-click, and you are in the real session, right where the agent asked.',
      'Press Option Space, type a task, and Real opens the right chat, with your words already in.',
      'Away from your desk? Real pings your phone. Answer with a tap, or open the real terminal.',
      'Enter a Space, and your desk comes back: browser, editor, and its own account.',
      'You don’t need an IDE for code. You need an IDE for agents. Open source.',
    ],
  },
};
