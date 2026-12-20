// What `orbit pair` and a server's first start print in a terminal: the pairing QR, its link under it (for a phone
// that is itself the terminal, over SSH, and cannot scan its own screen), and where to use them.
import QRCode from 'qrcode';

export async function pairingText(link, { status = 'online', error = null } = {}) {
  const qr = await QRCode.toString(link, { type: 'terminal', small: true, errorCorrectionLevel: 'M' });
  const lines = [
    qr.trimEnd(),
    '',
    `Link: ${link}`,
    '',
    'Scan with Real on your iPhone: Add Computer → Scan.',
    'In an SSH app on the iPhone itself: copy the link, then Add Computer → Paste Link.',
    'It works once, for 10 minutes. orbit pair makes a new one.',
  ];
  if (status !== 'online') lines.push(`The relay is ${status}${error ? ` (${error})` : ''}; the code works once it is online.`);
  return lines.join('\n');
}
