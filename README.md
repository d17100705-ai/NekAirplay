# Nek Airplay

[![Downloads](https://img.shields.io/github/downloads/d17100705-ai/NekAirplay/total?label=downloads&color=4ade80)](https://github.com/d17100705-ai/NekAirplay/releases)
[![Latest release](https://img.shields.io/github/v/release/d17100705-ai/NekAirplay?color=4ade80)](https://github.com/d17100705-ai/NekAirplay/releases/latest)

**[Download the latest installer](https://github.com/d17100705-ai/NekAirplay/releases/latest)**: run `NekAirplay-Setup-*.exe`, then on your iPhone open Control Center > Screen Mirroring and pick the receiver.

Nek Airplay mirrors your iPhone, iPad or Android phone to your Windows PC. iPhone and iPad connect over Wi-Fi through AirPlay, Android by cable or Wi-Fi (no IP address to type). A one-key privacy mode covers the mirror window with your own text or picture, and the cover also shows in Discord, OBS and Teams window shares. You can take screenshots and record the mirror window, and the windows carry the Nek Airplay name and logo. Free and open source.

---

# AirPlay Receiver (Windows, Wi-Fi)

An Electron control panel for [UxPlay](https://github.com/FDH2/UxPlay), which does the actual AirPlay receiving. The mirrored screen opens in its own window.

## 1. Build UxPlay (one time)

1. Install MSYS2 from https://www.msys2.org (keep the default `C:\msys64`).
2. Open the **MSYS2 UCRT64** terminal and run `pacman -Syu` (reopen it if asked, then run again).
3. Install the tools and libraries:

       pacman -S git mingw-w64-ucrt-x86_64-{cmake,gcc,ninja,pkgconf,libplist,gstreamer,gst-plugins-base,gst-plugins-good,gst-plugins-bad,gst-libav}

4. Build and install:

       git clone https://github.com/FDH2/UxPlay
       cd UxPlay
       mkdir build && cd build
       cmake ..
       ninja
       cmake --install . --prefix /ucrt64

These steps are for 64-bit Intel/AMD PCs. UxPlay 1.74 (marked experimental) has its own mDNS, so Bonjour is not needed. If your copy is older, install the Bonjour SDK first.

## 2. Run the app

Install Node.js, then in this folder (normal terminal):

    npm install
    npm start

Click **Start**. On the iPhone or iPad, open Control Center > Screen Mirroring and pick your receiver name.

## Android phones

AirPlay is Apple-only, so Android is mirrored with [scrcpy](https://github.com/Genymobile/scrcpy). Unzip scrcpy for Windows into a `scrcpy` folder next to the app (or click **Locate scrcpy.exe**; the build script bundles it into the installer if the folder is filled).

No IP addresses to type. The app finds the phone by itself.

1. On the phone: Settings > About phone, tap *Build number* 7 times, then in Developer options turn on **USB debugging** (cable) or **Wireless debugging** (Wi-Fi).
2. Cable: plug in, accept the prompt on the phone and click **Connect Android phone**.
3. Wi-Fi, first time only (Android 11+): on the phone open Wireless debugging > *Pair device with pairing code* and keep that screen open. In the app, type the 6 digits into the **Wi-Fi pairing code** box. It pairs as soon as the sixth digit is typed, then starts mirroring.
4. Wi-Fi, every time after that: turn on Wireless debugging and click **Connect Android phone**. The app discovers the phone and connects.

(Optional: scan a QR code instead, under "Or pair by scanning a QR code instead": phone > Wireless debugging > *Pair device with QR code*.)

If more than one phone is found, the app asks you to pick yours in the **Phone** list (click **Refresh** to update it). After you pair with the code, the phone you just paired is selected for you.

The "Advanced" section still lets you type an address by hand if discovery is blocked (some routers block device discovery).

Privacy mode (blur) works on the Android window too.

## Build the installer and publish updates

Double-click `build-setup.bat`. It optionally bumps the version, installs dependencies, bundles UxPlay (from MSYS2 if `uxplay\` is missing) and writes `dist\NekAirplay-Setup-<version>.exe`.

To ship an update, create a GitHub release tagged `v<version>` and upload that file. Installed copies compare their version with the latest release, show a green **Update to X** button when it is newer, and update themselves silently and restart when it is clicked.

## If the iPhone cannot see or connect to the PC

- Both devices must be on the same Wi-Fi. Turn off VPNs. Guest or school networks often block device-to-device traffic; try a home router or a hotspot.
- Set the Windows network profile to **Private**.
- Allow UxPlay through the firewall (PowerShell as Administrator):

      New-NetFirewallRule -DisplayName "UxPlay" -Direction Inbound -Program "C:\msys64\ucrt64\bin\uxplay.exe" -Action Allow -Profile Private -Protocol Any

## Limits

- DRM-protected video (for example the Apple TV app) will not show.
- The log box may lag, because UxPlay can buffer its output. For full logs, run `uxplay` in the UCRT64 terminal.

## Not included yet

- **Bluetooth discovery:** UxPlay ships `uxplay-beacon.py` for this. Video still goes over the network.
- **USB mirroring:** needs a separate capture method.

## License

UxPlay is GPL-3.0. If you distribute it with your app, follow the GPL terms.
