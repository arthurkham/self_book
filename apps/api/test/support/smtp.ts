import { type AddressInfo } from 'node:net';

import { type ParsedMail, simpleParser } from 'mailparser';
import { SMTPServer } from 'smtp-server';

export interface FakeSmtp {
  port: number;
  /** Messages accepted so far, in arrival order. */
  messages: ParsedMail[];
  /** Messages refused so far (temporary failures). */
  refused: number;
  /** Refuse the next `n` messages with a temporary error (451). */
  failNext(n: number): void;
  /** Reject the recipient of the next `n` messages; the reply names the address. */
  rejectNextRecipient(n: number): void;
  /** Reject `address` as a recipient the next `n` times it is offered (other addresses pass). */
  rejectAddress(address: string, n: number): void;
  /** Resolves with the first accepted message matching `predicate`. */
  waitFor(predicate: (m: ParsedMail) => boolean, timeoutMs?: number): Promise<ParsedMail>;
  clear(): void;
  close(): Promise<void>;
}

/** An in-process SMTP server for tests: no TLS, no auth, keeps every message. */
export async function startFakeSmtp(): Promise<FakeSmtp> {
  let failures = 0;
  let rejections = 0;
  const rejectedAddresses = new Map<string, number>();
  const fake = {
    port: 0,
    messages: [] as ParsedMail[],
    refused: 0,
  };
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    logger: false,
    onRcptTo(address, _session, callback) {
      const left = rejectedAddresses.get(address.address.toLowerCase()) ?? 0;
      if (left > 0) {
        rejectedAddresses.set(address.address.toLowerCase(), left - 1);
        fake.refused++;
        callback(Object.assign(new Error('Recipient rejected'), { responseCode: 450 }));
        return;
      }
      if (rejections > 0) {
        rejections--;
        fake.refused++;
        const err = new Error(`<${address.address}>: Recipient rejected`);
        callback(Object.assign(err, { responseCode: 450 }));
        return;
      }
      callback();
    },
    onData(stream, _session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        if (failures > 0) {
          failures--;
          fake.refused++;
          const err = Object.assign(new Error('Try again later'), { responseCode: 451 });
          callback(err);
          return;
        }
        simpleParser(Buffer.concat(chunks))
          .then((mail) => {
            fake.messages.push(mail);
            callback();
          })
          .catch((err: Error) => callback(err));
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.port = (server.server.address() as AddressInfo).port;

  return Object.assign(fake, {
    failNext(n: number) {
      failures = n;
    },
    rejectNextRecipient(n: number) {
      rejections = n;
    },
    rejectAddress(address: string, n: number) {
      rejectedAddresses.set(address.toLowerCase(), n);
    },
    async waitFor(predicate: (m: ParsedMail) => boolean, timeoutMs = 15_000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = fake.messages.find(predicate);
        if (found) return found;
        if (Date.now() > deadline) throw new Error('Timed out waiting for an email');
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    clear() {
      fake.messages.length = 0;
      fake.refused = 0;
      rejectedAddresses.clear();
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

/** `to` address of a parsed message. */
export function recipient(mail: ParsedMail): string {
  const to = Array.isArray(mail.to) ? mail.to[0] : mail.to;
  return to?.value[0]?.address ?? '';
}
