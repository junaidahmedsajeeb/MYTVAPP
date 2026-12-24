# FanTa Auto-Updating Android & Smart TV APK

This lightweight Android shell loads your live **FanTa** server directly (`http://172.10.10.30:3000` by default) with `LOAD_NO_CACHE`, so **every website update appears automatically inside the APK — no reinstall or APK update required!**

## Build in 1 click on GitHub
1. Push this repo to GitHub.
2. Open **Actions → Build FanTa Auto-Update APK → Run workflow**.
3. Enter your server URL (default `http://172.10.10.30:3000`) and run.
4. Download **`FanTa-AutoUpdate-APK`** artifact (`app-debug.apk`) and install it on Android phones, Android TV boxes, or Smart TVs.

## Change server URL inside the app anytime
- Press the **Menu** button on your TV remote (or rebuild workflow with a new `server_url`).
- Pull down on mobile to force-refresh.

## Included features
- Full hardware-accelerated live HLS & MPEG-TS video playback
- Cleartext HTTP enabled (`usesCleartextTraffic=true`) for BDIX LAN IPTV/FTP
- Smart TV `LEANBACK_LAUNCHER` + D-pad remote support
- Fullscreen landscape rotation & keep-screen-on during live TV
- Native `DownloadManager` handoff for FTP movie downloads
