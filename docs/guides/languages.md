# Customer languages

A brand has one list of languages it offers its customers. Admins of the brand
manage it on **Settings › Brand › Languages**. Every brand starts with English
and Arabic, so nothing changes for customers until somebody adds a language.

Your team's app stays in English and Arabic whatever the list says.

## What a language changes

The list applies to what customers see: the chat widget, the help center, the
web form, the customer portal and the emails sent to customers. In a language on
the list, Helpdock's own words are shown in that language. What your brand wrote
itself is not translated for you: an article or a text with no version in the
customer's language is shown in another one.

The table shows one row per language:

| Column | Meaning |
|---|---|
| Language | The language's own name, with its name in your language below. The default carries a "Default" label. |
| Chat and pages | How much of Helpdock's own words is translated: "Complete", or "Beta" with the percentage. |
| Articles | How many of the brand's articles have a published version in it. "12 of 47" means 35 are still missing. |
| AI assistant | "Tested" for the languages the AI quality test covers (English and Arabic). The assistant still answers in a "Not tested" language. |

## Adding a language

**Add languages** lists what Helpdock offers and the brand has not turned on.
Customers can use a language as soon as you add it.

A language is offered from 90 % translated. Below 100 % it is marked **Beta**:
the words still missing are shown in English. A language you already added stays
on if it later falls below 90 %.

## The default language

The default is what a customer gets when none of their languages is on the list.
Choose **Make it the default** in a language's ⋯ menu. The default cannot be
stopped: make another language the default first.

## How a visitor's language is chosen

- **Chat widget:** the widget's `data-locale` setting, then the page's `lang`,
  then the browser's languages, then the default. The first one the brand offers
  wins.
- **Help center:** an address with a language in it (`/fr/…`) always wins. The
  plain address uses the visitor's remembered choice, then the browser, then the
  default.

A missing word of Helpdock's falls back to English. A missing text of your own
falls back to the default language, then English, then any language that has it.

## Help center articles

Each article can have one version per language on the list, written and
published on its own ([help center](help-center.md#writing-in-more-than-one-language)).
The assistant reads them, answers in the customer's language and ranks articles
in that language first. The AI quality test covers English and Arabic only.

## Stopping a language

**Stop offering** in the ⋯ menu hides the language from customers. Its articles
and texts are hidden, not deleted, and come back if you add the language again.
A help center address in that language (`/fr/…`) leads to the same page in the
default language.

## When two admins change the list

A change that no longer fits the list is refused, for example stopping a
language another admin has just made the default. Nothing is saved, the screen
says why and reloads the list.

## API

`GET /api/brands/:brandId/languages` returns the list, and
`PATCH /api/brands/:brandId` changes it with `enabledLocales` and
`defaultLocale`. Both need `brand:manage`.
