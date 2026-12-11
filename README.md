<p align="center"><img src="assets/icons/algdm-icon.svg" alt="algdm icon" width="160"></p>

# Animated Login for GDM (algdm)

Animated login and lock screen for GNOME (GDM), with a browser-based designer.

## Features

- **Design your GNOME login and lock screen** in a visual editor in your browser, with a live preview.
- **Highly customizable:** position, size, font, color, opacity and shadow of every element.
- **Video backgrounds** on both screens, with HDR support. An image works too.
- **Loop video creator:** turn any clip into a seamless loop.
- **Separate login and lock screen designs**, or link the two and edit both at once.
- **Eco mode:** on battery, a still image replaces the video.
- **Built-in designs** to start from. Export your own and share them, together with their videos.
- **One-click apply:** no config files to edit.

## Requirements

- Linux with GNOME Shell 50 or 51 and GDM, on Wayland
- A GPU with hardware VP9 video decoding (recommended; the built-in videos are 4K VP9)
- A web browser (Firefox or Chromium) for the designer
- About 200 MB of disk space (built-in videos)

## Installation

Install the dependencies first:

**Fedora**

```sh
sudo dnf install mpv ffmpeg-free python3 python3-gobject dconf file fontconfig polkit xdg-utils xdg-user-dirs libnotify
```

**Ubuntu**

```sh
sudo apt install mpv ffmpeg python3 python3-gi dconf-cli file fontconfig polkitd pkexec xdg-utils xdg-user-dirs libnotify-bin
```

**Arch Linux**

```sh
sudo pacman -S --needed mpv ffmpeg python python-gobject dconf file fontconfig polkit xdg-utils xdg-user-dirs libnotify
```

Then, in the downloaded folder:

```sh
sudo ./install.sh
```

Open the designer with `algdm design`, pick a design and click **Apply to system**, then log out.

## Usage

- Run `algdm design`. The designer opens in your browser.
- Pick a built-in design, or start from one and make it your own.
- Click an element to edit it. Drag it or use the arrow keys to move it.
- Switch between the login screen and the lock screen at the top.
- Choose a video or image background. Eco mode shows an image on battery.
- Save your design. Export it to share it with others.
- Make your own seamless loops in the Loop Video Editor.
- Click **Apply to system** and enter your password.
- Log out to see the result.
- To get GNOME's own screens back, use the on/off switch in the designer.

## Troubleshooting

If something does not work, create a report and attach it to your GitHub issue:

```sh
sudo algdm diag > algdm-diag.txt
```

It changes nothing on your system. Check it for anything private (user name, file paths) before you share it.

## Video credits

- Winter forest: [KATRIN BOLOVTSOVA on Pexels](https://www.pexels.com/hu-hu/video/ho-tajkep-idojaras-erdo-6650296/)
- Rocky: [Pragyan Bezbaruah on Pexels](https://www.pexels.com/hu-hu/video/kozetformacio-az-oceanparton-27376963/)
- Zebras: [Magda Ehlers on Pexels](https://www.pexels.com/hu-hu/video/tajkep-hegyek-termeszet-viz-3842576/)
- River, Waterfall: AI-generated videos, found on https://www.youtube.com/@FreeDreamVault