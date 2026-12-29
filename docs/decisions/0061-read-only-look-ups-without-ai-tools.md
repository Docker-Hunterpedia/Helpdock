# 0061 Helpdock looks customer records up itself; the model gets text, not a tool

Status: accepted (owner, 2026-12-29; default setting in D-77)
Date: 2026-12-29

## Context

[M24](../in-development/M24-connected-systems.md) lets the assistant answer from
a customer's orders in a connected shop. Today `assertNoTools` refuses any model
call that offers a tool, and [ADR 0032](0032-ai-tools-reads-run-changes-wait-for-a-person.md)
(proposed) replaces that rule in M13, which waits for M12.

The question is who decides to look something up, and for whom: the model or
Helpdock.

## Decision

Helpdock decides. Before the model call it looks up the records of the customer
the conversation proves, and passes them as numbered sources beside the
knowledge. The model cannot ask for a record, name a customer or reach a
connected system.

- `assertNoTools` does not change. The rule "the AI reads knowledge and writes
  text" becomes "reads knowledge and the records Helpdock looked up for the
  proven customer, and writes text".
- Proof belongs to the conversation, not the contact: a signed `user_id`, an
  email whose sender check is `aligned` with no other participant, or an address
  proved in the chat with an emailed code.
- The model may say that a question needs the customer's records
  (`NEEDS_RECORDS`). That is text Helpdock reads, like `NO_ANSWER`, not a call.
- The email inside a signed identity is not proof. Only `external_id` is
  verified by it (DOMAIN-RULES §4.4).
- Look-ups are reads through `safeFetch`, outside any transaction, and nothing
  they return is stored in the database, except in the AI call log: the redacted
  prompt, records included, and the model's answer are kept for the log's
  retention period or until the contact is erased.

## Consequences

- M24 can ship before M12 and M13, and a prompt injection cannot make the model
  fetch another customer's data, because it cannot fetch at all.
- Helpdock looks records up for every eligible message, needed or not. A
  two-minute cache and per-connection limits bound the cost to the shop.
- Personal order data is sent to the brand's model provider when the brand turns
  this on. The switch is off by default and says so.
- Questions that need a second look-up, or any change, wait for M13. Its tools
  can reuse M24's connections.

## Alternatives considered

- **Bring M13's tool loop forward.** More flexible, but it needs the tool
  runtime, approvals and evaluation first, and puts the choice of customer closer
  to model output.
- **MCP only.** WooCommerce needs a separate adapter plugin for it, and we found
  no official Shopify server for a store's orders as an administrator.
- **Synchronise orders into Helpdock.** Fast and searchable, but it makes
  Helpdock a second copy of every shop's customer data.
