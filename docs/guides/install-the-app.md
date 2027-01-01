# Install Helpdock as an app

Staff can install Helpdock on a computer or phone (M17-06, M17-08,
[ADR 0049](../decisions/0049-installable-admin-before-native-agent-apps.md)).
It gets its own icon and window. It is the same Helpdock, served by your server,
with nothing to download from a store. On a small screen see
[using Helpdock on a phone](using-helpdock-on-a-phone.md). Only the staff app installs; the help
center, the widget and the customer portal do not.

Installing needs a secure address (https). `localhost` also counts.

**Your account › Notifications** has an **Install Helpdock** card that shows the
steps for the browser you are using, and **Install on another device** gives the
address and the steps for another one. Helpdock never pops up a question of its
own.

## The app's name

An install admin can name the installed app on **Settings › System**, in the
**Installed app** card, so that somebody who works on two servers can tell them
apart.

- One name for the whole server, at most 30 characters on one line, with at
  least one visible character. Phones show about 12 under the icon.
- Empty means "Helpdock".
- It is the name under the icon, on the app's window, at the end of the title of
  the app's tabs, and in the steps that name the browser's **Install** menu item.
  The name Helpdock elsewhere in the app stays. It does not change the icon, emails or
  anything customers see.
- Anyone who can open the sign-in page can read it, because the browser needs it
  before sign-in.
- A saved name applies without a restart. Some phones and computers keep the old
  name until the app is removed and installed again.
- `HD_APP_NAME` sets it from the environment; the card then shows it read-only. A
  value that breaks the rules above stops the server from starting.

The card reads and saves `GET` and `PUT /api/install/settings/app`, both for
install admins; a save is recorded in the [audit log](audit-log.md). The api
writes the name into `name` and `short_name` of both web manifests and into the
page's `apple-mobile-web-app-title` and `<title>`. If the setting cannot be
read, it serves the last name it read, or "Helpdock".

Where a step below says **Helpdock** in a menu, your browser shows the app's
name.

## Steps, as of 2027-01-01

Browsers rename and move these menus. The iPhone and iPad steps, and the Arabic
menu names in the app, have not yet been checked on a device.

| Where | Steps |
|---|---|
| Chrome or Edge on a computer | Press **Install** on the card. If you closed the browser's question, open its **⋮** or **•••** menu and choose **Install page as app** or **Install Helpdock**. |
| Safari on a Mac (17 or later) | In the menu bar open **File**, choose **Add to Dock**, then **Add**. |
| iPhone or iPad (iOS 16.4 or later for notifications) | Open Helpdock in **Safari**. Tap **Share** (tap **•••** first if you don't see it), then **Add to Home Screen**, then **Add**. Open Helpdock from the new icon and sign in. |
| Android | Open Helpdock in **Chrome**, tap **⋮**, then **Install and create shortcut**, then **Install**. |

Other browsers, such as Firefox, show "This browser can’t install Helpdock here"
and keep working in a tab.

## What works where

| | Chrome, Edge (computer) | Safari on a Mac | iPhone, iPad | Android |
|---|---|---|---|---|
| Own icon and window | Yes | Yes | Yes | Yes |
| Notifications | Yes, also in a tab | Yes | Only in the installed app | Yes, also in a tab |
| Unread count on the icon | Yes on Windows and Mac; nothing on Linux | After notifications are allowed | After notifications are allowed | Android shows its own dot |
| Shortcuts on the icon (My open, Unassigned, New ticket) | Yes | May not show | May not show | Yes (hold the icon) |

The number on the icon is the bell's unread count of the brand on screen. It is
cleared when everything is read and when you sign out.

## Notifications on your devices

Installing does not turn notifications on. Turn them on once on each device, with
**Turn on for this device** on the Notifications card (see
[notifications](notifications.md#notifications-on-devices)). The card also lists
your other devices, with **Remove** for each.

**A lost or shared device.** Remove it from the list, which stops its
notifications. Removing does not sign it out: end its session in
**Your account › Security** as well. Signing out on a device, or ending its
session from Security, also ends its notifications.

## Updates and offline

- After your server is updated, an open app shows **Helpdock was updated** with a
  **Reload** button. It never reloads by itself. Reloading discards a reply you have not
  sent, so send it first.
- Without a connection you see one small page that says so. No ticket, customer
  or file is saved on the device for offline use.

## Removing the app

Turn notifications off on the card first, or remove the device from another one
later. These steps have not yet been checked on a device.

| Where | How |
|---|---|
| Chrome or Edge | In the app window's **⋮** or **•••** menu, choose **Uninstall Helpdock**. |
| Safari on a Mac | Drag Helpdock from **Applications** in your home folder to the Trash. |
| iPhone or iPad | Hold the icon, then remove it. |
| Android | Hold the icon, then **Uninstall**. |

## After you change the domain

An installed app belongs to the address it was installed from. When the server
moves to a new one, each person, on each device:

1. Removes the old app (see [Removing the app](#removing-the-app)).
2. Opens Helpdock at the new address, signs in again and installs it again.
3. Turns notifications on again with **Turn on for this device**.
4. Removes the old entry under **Your other devices** on the Notifications card,
   with **Remove**. The list has no address on it, so tell the old entry from the
   new one by its date. An entry left there may keep receiving notifications.

Passkeys are tied to the old address too and stop working. An install admin moves
them, and each person then adds theirs again: see
[passkeys and the server's address](authentication.md#the-rp-id-is-pinned).

## Limits

- Notifications need VAPID keys on the install
  ([notifications](notifications.md#notifications-on-devices)) and HTTPS.
- On iPhone and iPad they work only for the Home Screen app, from iOS 16.4.
  Apple's changes for the EU have made that path less dependable there
  ([ADR 0002](../decisions/0002-web-push-via-vapid.md)).
- Delivery is best effort: a push service drops messages for a device that stays
  offline too long. The bell and email remain the record.
- There are no native iOS or Android apps. For phone screens see
  [using Helpdock on a phone](using-helpdock-on-a-phone.md).
