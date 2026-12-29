import {
  attachments,
  type DbTransaction,
  ticketMessages,
  tickets,
  widgetEmailCodes,
} from '@helpdock/db';
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { ContactErasureProvider, ContactErasureResult } from '../contacts/providers.js';
import { enqueueObjectPurge } from '../media/object-purge.js';
import {
  eraseAiCallBodies,
  eraseMetaConversations,
  eraseMetaLineKeys,
  eraseTelegramChats,
  eraseWebhookPayloads,
} from './erase-copies.js';

/**
 * The half of a contact's erasure that lives on tickets (DOMAIN-RULES §11,
 * M1-14). The contacts service hashes the person; this removes what they left
 * behind, inside the same transaction.
 *
 * **Attachments they sent** are the ones they uploaded, and any attachment on
 * a message they wrote — the second catches a file a channel adapter stored
 * under a system uploader on the contact's behalf. The rows are deleted here
 * and the objects are queued through the outbox (`media/object-purge.ts`), so
 * an erasure that rolls back deletes no bytes.
 *
 * **Message author fields.** A message's author is `(author_type, author_id)`,
 * and for a contact `author_id` is the contact's own uuid: it names nobody,
 * and it points at a row that now holds only hashes, so it stays — the thread
 * still reads "customer" where the customer spoke. What a channel stamped on
 * the message is different: `external_message_id` is an email `Message-ID`
 * (whose right-hand side is the sender's mail host), a Telegram message id in a
 * chat with that person or a WhatsApp `wamid`. Those are cleared, and so are
 * the ones a Meta channel's system lines carry for the person's messages
 * (`eraseMetaLineKeys`). An email's stored header strip loses the sender's name and
 * address and its `References` (M14-31), so a reply aimed at it can neither quote it
 * nor thread to it. The body stays, as §11 says.
 *
 * **Copies in other tables** (ASVS 8.3.2): the Telegram chat rows and the Meta
 * conversations, the redaction maps of model calls on their tickets, and the
 * webhook deliveries that carry them (`erase-copies.ts`).
 *
 * Every read runs under the caller's row-level security; erasure is Admin only
 * and an Admin's scope is every department, so nothing of the contact's is out
 * of reach.
 */
export class DbContactErasureProvider implements ContactErasureProvider {
  async eraseTraces(
    tx: DbTransaction,
    brandId: string,
    contactId: string,
  ): Promise<ContactErasureResult> {
    const authoredByContact = and(
      eq(ticketMessages.brandId, brandId),
      eq(ticketMessages.authorType, 'contact'),
      eq(ticketMessages.authorId, contactId),
    );

    const sent = await tx
      .select({
        id: attachments.id,
        brandId: attachments.brandId,
        ticketId: attachments.ticketId,
        s3Key: attachments.s3Key,
      })
      .from(attachments)
      .where(
        and(
          eq(attachments.brandId, brandId),
          or(
            and(eq(attachments.uploaderType, 'contact'), eq(attachments.uploaderId, contactId)),
            inArray(
              attachments.messageId,
              tx.select({ id: ticketMessages.id }).from(ticketMessages).where(authoredByContact),
            ),
          ),
        ),
      );

    // M24-13: the codes of their chats, which hold their address sealed. An
    // answer proven by one stays unreadable to every customer without it.
    await tx
      .delete(widgetEmailCodes)
      .where(
        and(
          eq(widgetEmailCodes.brandId, brandId),
          or(
            eq(widgetEmailCodes.ticketContactId, contactId),
            eq(widgetEmailCodes.visitorContactId, contactId),
            inArray(
              widgetEmailCodes.ticketId,
              tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.contactId, contactId)),
            ),
          ),
        ),
      );

    await enqueueObjectPurge(tx, brandId, sent);
    if (sent.length > 0) {
      await tx.delete(attachments).where(
        inArray(
          attachments.id,
          sent.map((row) => row.id),
        ),
      );
    }

    const rewritten = await tx
      .update(ticketMessages)
      .set({ externalMessageId: null })
      .where(and(authoredByContact, isNotNull(ticketMessages.externalMessageId)))
      .returning({ id: ticketMessages.id });

    // M14-31. What an email's stored metadata names of the sender: their name and address
    // and the ids of the thread they wrote into. A reply aimed at such an email reads as gone.
    await tx
      .update(ticketMessages)
      .set({
        email: sql`(${ticketMessages.email} - 'references')
          || jsonb_build_object('from', jsonb_build_object('address', '', 'name', null))`,
      })
      .where(and(authoredByContact, isNotNull(ticketMessages.email)));

    const metaLines = await eraseMetaLineKeys(tx, brandId, contactId);

    return {
      attachments: sent.length,
      messages: rewritten.length + metaLines,
      telegramChats: await eraseTelegramChats(tx, brandId, contactId),
      metaConversations: await eraseMetaConversations(tx, brandId, contactId),
      aiCalls: await eraseAiCallBodies(tx, brandId, contactId),
      webhookDeliveries: await eraseWebhookPayloads(tx, brandId, contactId),
    };
  }
}
