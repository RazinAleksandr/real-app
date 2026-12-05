// Every visible word of the video guide that is not app UI. Same visuals, two languages.
// captions: [main line, optional small subline] per beat (map, session, palette, enter).
export default {
  ru: {
    tagline: 'Все твои агенты Claude Code — в одном месте',
    captions: [
      ['Пространства → проекты → чаты', 'видно, кто работает, а кто ждёт тебя'],
      ['Клик — и ты в настоящей сессии Claude Code', ''],
      ['⌥Space: напиши задачу — Real откроет нужный чат', ''],
      ['Вход в пространство: свой рабочий стол, все окна на месте', 'и свой аккаунт Claude'],
    ],
    endLines: ['Настоящие сессии, а не обёртка чата', 'Пространство = стол, окна, аккаунт', 'Переносит в чат, а не пересказывает'],
  },
  en: {
    tagline: 'All your Claude Code agents in one place',
    captions: [
      ['Spaces → projects → chats', "see who's working and who needs you"],
      ["Click — you're in a real Claude Code session", ''],
      ['⌥Space: type a task — Real opens the right chat', ''],
      ['Enter a Space: its own desktop, windows restored', 'and its own Claude account'],
    ],
    endLines: ['Real sessions, not a chat wrapper', 'A Space = desktop, windows, account', 'Moves you in — never retells'],
  },
};
