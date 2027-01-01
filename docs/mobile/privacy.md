# Privacy record

The page for people who use the app is `/privacy/mobile` on the website. This record maps each statement there to the code. Change both together.

| Data | Where | Kept for | Removed by |
|---|---|---|---|
| Device key | Android Keystore | Until the computer is forgotten | Forget, uninstall |
| Paired computers, settings, bookmarks | Encrypted file | Until changed | Forget, Storage, uninstall |
| Drafts | Encrypted file | 24 hours | Sending, Storage, Forget |
| Sent action records | Encrypted file | 24 hours | Storage, Forget |
| Attached files | App cache, not encrypted | Until sent or removed, at most a day | Sending, Storage |
| Waiting count and last sync, for the widget | App settings file, not encrypted | Until the next sync | Forget, loss of access |
| Chats, files, changes | Memory | While in use | Lock, loss of access, closing the app |
| Newest version found, last check, update settings | Encrypted file | Until changed | Erase everything, uninstall |
| Downloaded update | App cache, not encrypted | Until installed or replaced | Installing it, Erase everything |
| Diagnostic entries | Memory, at most 200 | Until the app closes | Storage |

On the computer: receipts for 7 days, security events for 30 days, with no chat or file content.

## Permissions

| Permission | Asked for |
|---|---|
| Camera | On Scan or Take a photo |
| Microphone | On starting dictation |
| Notifications | On turning alerts on |
| Biometric | Use by the lock screen, no prompt |
| Install apps | On installing the first update, in Android settings |
| Internet, network state, vibration | Use only, no prompt |

## Network addresses

The app sends requests to paired computers and to `https://thevibegrid.com/updates/`. Nothing else.

| Request | When | Sends |
|---|---|---|
| `GET /updates/android.json` | Once a day in use, unless turned off, and on Check for updates | No account, device or version. The address of the phone is visible, as for any request |
| `GET /updates/android/VibeGrid-VERSION.apk` | After a person chooses to download | The same, and where to continue an interrupted download |

Test builds send neither. Links to Tailscale, the download page and help open in the browser.

This still has to be confirmed by recording the traffic of a release build with test data (S18).

## Leaving the app

- Text a person shares, saves or copies
- Audio, if Android has no speech recognition on the phone and the person agrees
- Whatever a person sends to an agent, which goes to that agent's provider from the computer
