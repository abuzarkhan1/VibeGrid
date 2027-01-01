export const HELP = [
  {
    title: "How the phone reaches your computer",
    text: "VibeGrid on your computer shares selected projects through Tailscale, a private network you sign in to on both devices. There is no VibeGrid server in between and nothing is open to the public internet.",
  },
  {
    title: "Pairing",
    text: "On your computer open Settings, then Mobile, turn on phone access and choose Pair a phone. Scan the code, check that both screens show the same words and allow it on the computer. The code works once and for five minutes.",
  },
  {
    title: "It says my computer is not reachable",
    text: "Check that the computer is awake with VibeGrid open, and that Tailscale is connected on both devices with the same account. Then open Settings, Connection, Fix connection. It checks each step and tells you which one failed.",
  },
  {
    title: "What “Delivery unknown” means",
    text: "The connection dropped while something was being sent, so the phone can not tell whether it arrived. It checks with your computer first and never sends the same thing twice by itself.",
  },
  {
    title: "Requests from agents",
    text: "A request shows the full command or question. Allow and Deny apply to that one request only. If somebody answers it on the computer first, the phone shows that answer.",
  },
  {
    title: "Why some actions are missing",
    text: "Each phone gets permissions per project on the computer. Editing, Git, the terminal and usage are off until you allow them there.",
  },
  {
    title: "Alerts",
    text: "Alerts work while the app is connected. Android may stop the app in the background, so do not rely on them for something urgent.",
  },
  {
    title: "Updates",
    text: "Open Settings, then Updates. The app looks for a new version on thevibegrid.com once a day. It downloads the file, checks that it is the real VibeGrid and asks Android to install it. Your pairing and drafts stay. You can turn the daily check off.",
  },
  {
    title: "If you lose this phone",
    text: "On your computer open Settings, then Mobile, find the phone and choose Remove. Its access ends at once. You can also remove the phone from your Tailscale account.",
  },
] as const
