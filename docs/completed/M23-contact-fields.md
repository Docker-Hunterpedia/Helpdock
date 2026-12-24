# M23 Contact fields

Status: shipped
Started: 2026-12-24
Shipped: 2026-12-24, with 1.9.0
Owner: @Docker-Hunterpedia

## Scope

[PRD M23](../planning/PRD.md#m23-contact-fields), from
[#499](https://github.com/Docker-Hunterpedia/Helpdock/issues/499): a company
that serves Hajj and Umrah pilgrims asked for a passport number, a pilgrim
number, a nationality and a center on a contact. The owner approved it on
2026-12-24 as general building blocks that any brand can set up. Nothing in the
product names pilgrims, passports or centers.

It also finishes a promise of REQUIREMENTS §4.1. Since M1-06 a brand can define
custom fields on a contact and the API validates their values, but no contact
screen shows or edits them.

What #499 asks for, and how a brand gets it:

| Request | Building block |
|---|---|
| Passport number label | A brand's own name for "Customer id" (M23-02) |
| Pilgrim number | A text custom field, shown, edited and searched on contacts (M23-01) |
| Nationality | The Country field type (M23-03) |
| Centers with a name and a unique code | Options with codes, up to 500 of them (M23-04) |
| Two-column form | The contact form (M23-05) |

Different from the request: centers are the options of a field, not a Settings
page of their own.

Out of scope: account pages still show no custom fields; a Country question in
the widget's pre-chat form.

Artboards: `Admin/Contact-Form`, `Admin/Ticketing-ContactFields`.

## Deliverables

| Id | Deliverable | Issue | Status |
|---|---|---|---|
| M23-01 | Contact custom fields on the contact page, in the create and edit forms, and in contact search | #499 | done |
| M23-02 | A brand's own label for Customer id, in English and Arabic | #499 | done |
| M23-03 | The Country field type | #499 | done |
| M23-04 | Option codes, up to 500 options, and renaming an option without losing values | #499 | done |
| M23-05 | Two-column contact form | #499 | done |
| M23-06 | Docs, tests in `en` and `ar`, security review | #499 | done |

## Contract

### Definitions

- `customFieldTypeSchema` gains `country`. It carries no options.
- `CUSTOM_FIELD_OPTIONS_MAX` goes from 50 to 500.
- A definition gains `optionCodes`, an object from option text to code; `{}` when
  no option has one. A code matches `^[A-Za-z0-9-]{1,20}$` and is unique in the
  field, ignoring case. A code for a text that is not an option is refused.
- Create and update accept `optionCodes`. An update that leaves it out keeps the
  codes of the options that remain.
- An update accepts `renamedOptions: { from, to }[]`. `from` is a stored option,
  `to` is in the new `options` and was not an option before. The rows that carry
  `from` carry `to` afterwards, in the same transaction, and so does its code. A
  rename is not a removal, so it needs no `force`. Two renames may not share a
  `from` or a `to`.
- Counting how many rows use each option is one grouped query, not one per
  option.

### Customer id label

- The brand settings gain `customerIdLabel: { en, ar }`, each a trimmed string of
  up to 120 characters or `null`. Both are `null` by default.
- `GET …/custom-fields` returns it beside `fields`, because every role that opens
  a contact reads that route. `PATCH …/custom-fields/customer-id-label` writes it
  with the permission of the other field edits, and is audited.
- A reader sees the label of their language, then the other language's, then
  "Customer id". `external_id` keeps its name in the database, the API, exports
  and imports.

### Country

- The stored value is an ISO 3166-1 alpha-2 code in upper case, checked against
  the list in `@helpdock/schemas`. Input is accepted in either case.
- Names come from `Intl.DisplayNames` in the reader's language and are never
  stored.
- It works on tickets, contacts and accounts, and on the web form and the portal's
  new-ticket form. The widget's pre-chat form does not offer it.

### Contacts

- `POST /contacts` accepts `custom`. A request that sends it has to fill the
  required fields; a request without it is accepted as before, so an existing API
  client keeps working. Contacts made from a channel or an import are never
  refused for a missing field.
- A required field hidden from Agents is not asked of an Agent.
- Search also matches custom values: text, long text, number, email, link,
  options (by text or code) and countries (by name in English or Arabic, or by
  code). An Agent's search leaves out the fields hidden from Agents, so a match
  cannot reveal one.
- A list row gains `matchedField: { key, value } | null`, set when the search
  matched a custom field and nothing shown on the row already.

## As built

- **Renames.** For a ticket field the rename also rewrites rule conditions and
  actions, template defaults and saved views, personal ones included. A rule
  condition that names only part of an option is left as written.
- **Concurrent saves.** A save of custom values locks the row before it merges,
  so it cannot undo a rename that committed first.
- **Imports** used to refuse a contact that lacked a required field. They now
  accept it; a value that is present is still validated.
- **The option editor** draws 50 rows at a time and more on scroll.

## Exit criteria

- [x] A brand renames Customer id, adds a text, a Country and a coded select
      field, creates a contact with them, edits them and finds the contact by
      each, in `en` and `ar`. (`apps/admin/e2e/contact-fields.spec.ts` for the
      screens; `contacts.integration.test.ts` and `ticketing.integration.test.ts`
      for the API and the search.)
- [x] Renaming an option keeps it on every contact that had it.
      (`ticketing.integration.test.ts`.)
- [x] A brand with no contact fields sees the same fields as before.
      (`contact-fields.spec.ts`.)
- [x] An Agent does not see a hidden field's value in the form, on the page or
      through search. (`contact-form.test.tsx` for the form and the page,
      `contacts.integration.test.ts` for the search.)
      Hiding is not protection: the contact endpoint still returns the value, as
      the [ticketing settings guide](../guides/ticketing-settings.md#custom-fields)
      says.

## Gaps left open

- **Saving at the moment of a rename.** A value checked against the old options
  and saved after the rename commits keeps the old text. Closing this would make
  ticket creation wait for every field edit.
- **Merging contacts** keeps the survivor's Customer id and custom values and
  does not copy the merged contact's, as before M23.
- **Personal views** of people who have left the brand are not rewritten by a
  rename.
- **Imports after a rename.** A source record that still carries an option's old
  text is refused, as the [importing guide](../guides/importing.md) says.
- **Search has no index** on custom values and reads every contact of the brand,
  as the search on names and identifiers already did.
- **Account pages** still show no custom fields.
- **Resizing** the window across the width where the sidebar collapses into a menu
  clears an open form. This is the app shell's, older than M23.
