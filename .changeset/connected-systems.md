---
'@helpdock/api': minor
---

Connected systems (M24): Helpdock can look up a customer's orders in your shop or your own system. It only reads, and changes nothing there. Nothing happens until an Admin adds a connection under Settings › Connected systems, up to five a brand.

- WooCommerce, Shopify, Zid, Salla, and your own system through one signed `https` address. **Shopify, Zid and Salla are built from their documentation and have not been tried on a real store.**
- Agents see the customer's records on the ticket and on the contact.
- The assistant can answer "where is my order?" from those records, per connection, and only for a customer the conversation proves: a signed widget identity, an email that passes the sender check, or a 6-digit code emailed from the chat.
- A WordPress plugin adds the widget to a site and signs the logged-in customer's identity.

To upgrade: the database migrations run as usual. Token renewal for Zid and Salla and the code emails need the worker running. WooCommerce's approval screen and Salla need `APP_URL` to be an `https` address reachable from the internet.
