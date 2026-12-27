// Which Map to show while the owner chooses (`?map=now|focus|routes|team`). Goes away with the choice.
const q = new URLSearchParams(globalThis.location?.search || '');
export const VARIANT = ['now', 'focus', 'routes', 'team'].includes(q.get('map')) ? q.get('map') : 'now';
export const PROTO_BAR = q.get('proto') === '1';
export const VARIANTS = [['now', 'Now'], ['focus', 'A · Focus'], ['routes', 'B · Routes'], ['team', 'C · Team']];
export const SETS = [['few', '2 helpers'], ['team', '6 helpers'], ['fleet', '12 helpers'], ['many', '140 chats']];
export const param = (k) => q.get(k);
export function go(k, v) {
  q.set(k, v);
  location.search = q.toString();
}
