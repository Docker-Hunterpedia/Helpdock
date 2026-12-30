import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for the model, as an OpenAI-compatible server. It answers from the
 * one order it is given in the prompt, in Arabic when the question was, and asks
 * for the records when it is given none, so what it says shows what Helpdock let
 * it see.
 */

export const ARABIC_QUESTION = 'أين طلبي؟';

export interface FakeModelServer {
  readonly baseUrl: string;
  /** Every request body it was sent, newest last. */
  readonly prompts: readonly string[];
  close(): Promise<void>;
}

/** The record's line is JSON inside a JSON string, hence the optional backslashes. */
const field = (body: string, name: string): string | undefined =>
  new RegExp(`\\\\?"${name}\\\\?":\\\\?"([^"\\\\]+)`).exec(body)?.[1];

const answerTo = (body: string): string => {
  const number = field(body, 'number');
  if (number === undefined) {
    return 'NEEDS_RECORDS';
  }
  const status = String(field(body, 'status'));
  const answer = body.includes(ARABIC_QUESTION)
    ? `طلبك ${number} حالته: ${status} [1].`
    : `Your order ${number} is ${status} [1].`;
  return `${answer}\nCONFIDENCE: 0.95`;
};

const chunk = (delta: object, finish: string | null = null): string =>
  `data: ${JSON.stringify({
    id: 'fake',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-model',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

export const startFakeModel = async (): Promise<FakeModelServer> => {
  const prompts: string[] = [];
  const server = createServer((request, response) => {
    let body = '';
    // Arabic is more than one byte a letter: a chunk may end inside one.
    request.setEncoding('utf8');
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      prompts.push(body);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        `${chunk({ role: 'assistant', content: answerTo(body) })}${chunk({}, 'stop')}data: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`,
    prompts,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};
