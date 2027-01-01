# Set up VibeGrid on Android

**The Android app is not released yet.** This guide describes how setup works in the current code. There is no download link until the [release checklist](release-checklist.md) is complete.

## What you need

- VibeGrid Desktop on a Mac, Windows or Linux computer that stays on and awake while you use the phone
- An Android phone or tablet with Android 10 or later
- [Tailscale](https://tailscale.com/download) on both devices, signed in to the same private network

The computer runs the agents and keeps your projects. The phone controls it. VibeGrid runs no server in between.

## On the computer

1. Sign in to Tailscale.
2. Allow HTTPS certificates for your Tailscale network. The [Tailscale guide](https://tailscale.com/docs/how-to/set-up-https-certificates) shows how. Certificates are recorded in a public log, so your computer's name becomes visible there. Rename the computer in Tailscale first if its name is private.
3. In VibeGrid, open **Settings → Mobile** and turn on **Allow phones**. VibeGrid checks each step and names the first one that needs attention.
4. Choose **Pair a phone**.

VibeGrid uses Tailscale Serve on port 443, 8443 or 10000. It never turns on Funnel, opens a router port or replaces another service. If another service already uses the port, choose a different one.

## Install the app

1. On the phone, open [thevibegrid.com/download](https://thevibegrid.com/download) and choose **Download APK**.
2. Open the file. Android asks once to allow installs from your browser.

## On the phone

1. Connect Tailscale.
2. Open VibeGrid and choose **Set up**.
3. Scan the code. You can also enter the computer's name and the 10 character code by hand.
4. Check that both screens show the same words.
5. On the computer, choose the projects and permissions for this phone, then allow it.

A code works once, for five minutes. If the words differ, choose Cancel on both devices.

## Permissions

| Permission | What the phone can do |
|---|---|
| View | Read chats, changes and files in the project |
| Chat | Start chats, send messages and stop runs. An agent may then change files under your desktop rules |
| Decide | Allow or deny one request at a time |
| Edit | Save text files |
| Git write | Stage, commit and push |
| Shell | Use a terminal for 15 minutes after you allow it on the computer. This gives the same access as your computer account, not only the project |
| Preview | See pictures of a local dev server you share |

New phones start with View only. Requests for credentials, higher access or permanent rules always stay on the computer.

## When it does not connect

Open **Settings → Connection → Fix connection** on the phone. It checks in this order and shows the first step that failed:

1. The phone is online
2. Tailscale is connected on both devices, on the same network
3. The computer's name can be found
4. The secure connection works
5. VibeGrid answers and the phone is still allowed
6. A VibeGrid window is open

If a check times out, the phone can not tell whether the computer is asleep, off or blocked by a firewall. Look at the computer.

## A new or lost phone

**New phone:** pair it as a new device, open one chat to check it, then remove the old phone in **Settings → Mobile**. Nothing is copied between phones.

**Lost phone:** open **Settings → Mobile** on the computer and choose **Remove**. Its access and any open terminal end at once. Remove it from your Tailscale account too. VibeGrid can not erase files that were already exported from the phone.

## Updates

The app looks for a new version on thevibegrid.com once a day while you use it, and shows a card on Home. Open it and choose **Download and install**.

- The file comes from thevibegrid.com. A download that was interrupted continues where it stopped.
- The app checks the size, the SHA-256 value, the version and the signing key before it asks Android to install it.
- Android asks once to allow installs from VibeGrid, and asks you to confirm each update.
- VibeGrid closes to finish. Open it again after that. Your pairing, drafts and settings stay.

To check by hand or turn the daily check off, open **Settings → Updates**.

## Check a download

Compare the file with the SHA-256 value and the signing certificate on the download page:

```sh
shasum -a 256 VibeGrid-VERSION.apk
apksigner verify --print-certs VibeGrid-VERSION.apk
```

Install an update over the old app. If Android says the signature does not match, stop. Do not uninstall the old app to get past that message.

## Limits

- Alerts arrive only while the app is connected. Android may stop it in the background.
- The phone works only while the computer is awake and a VibeGrid window is open.
- If Tailscale Serve is not available on the computer, pairing stays off. There is no other way to connect.
