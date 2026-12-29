import type { Server } from 'node:http';

export function createExampleServer(secret: string): Server;
export function verifySignature(
  secret: string,
  header: string,
  body: string,
  nowSeconds?: number,
): boolean;
