# Nek Airplay

[![Downloads](https://img.shields.io/github/downloads/d17100705-ai/NekAirplay/total?label=downloads&color=4ade80)](https://github.com/d17100705-ai/NekAirplay/releases)
[![Latest release](https://img.shields.io/github/v/release/d17100705-ai/NekAirplay?color=4ade80)](https://github.com/d17100705-ai/NekAirplay/releases/latest)

**[Download the latest installer](https://github.com/d17100705-ai/NekAirplay/releases/latest)**: run `NekAirplay-Setup-*.exe`, then on your iPhone open Control Center > Screen Mirroring and pick the receiver.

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
