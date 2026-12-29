# @helpdock/connections

Read-only look-ups of a customer's records in the systems a brand connects
(M24). Pure code: no NestJS, no database, no Redis. See
[DOMAIN-RULES §22](../../docs/planning/DOMAIN-RULES.md#22-connected-systems)
for the rules and [the connections guide](../../docs/guides/connections.md) for
the own-system contract.

A connector implements `Connector` and reports, with each record, who the
system says it belongs to. `lookUpRecords` applies the second filter and the
audience allow-list to what every connector returns; a connector does not.

`find` may also return identifiers it resolved (a shop's customer id for an
email), each with the shop's customer record it came from; the filter decides
whether they count. A connector reads its secret through `CredentialStore`, and
one whose tokens rotate replaces them with `refresh`, which runs its vendor call
at most once across concurrent look-ups.

`examples/own-system-server.mjs` is a dependency-free server that answers the
contract. `fixtures/signature-vectors.json` holds the signature test vectors.
