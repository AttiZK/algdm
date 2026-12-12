<p align="center"><img src="assets/icons/algdm-icon.svg" alt="algdm icon" width="160"></p>

# Animated Login for GDM (algdm)

Animated login and lock screen for GNOME (GDM), with a browser-based designer.

## About

I couldn't find a comprehensive login screen editor for GNOME that could also add a video background, so I built one, with the code written by AI. With these design tools, I've put extra care into designing the 5 built-in designs, but anyone can create their own as they wish. For popular requests I'm willing to create some more.

This is an early version, so you may still run into bugs. If something doesn't work, please open a bug report as described in [Getting help](#getting-help). Tested on Fedora 44 and 45 WS, Ubuntu 26.04 desktop, openSUSE Tumbleweed 20261210, but it should work on any GNOME DE system with GDM greeter.

## Screenshots

The five built-in designs, as they look on the login screen (each has a looping video background):

<p><img src="docs/screenshots/river.jpg" alt="River login screen"><br><sub>River</sub></p>

<table>
<tr><td width="50%"><img src="docs/screenshots/waterfall.jpg" alt="Waterfall login screen"><br><sub>Waterfall</sub></td><td width="50%"><img src="docs/screenshots/zebras.jpg" alt="Zebras login screen"><br><sub>Zebras</sub></td></tr>
<tr><td width="50%"><img src="docs/screenshots/rocky.jpg" alt="Rocky login screen"><br><sub>Rocky</sub></td><td width="50%"><img src="docs/screenshots/winter-forest.jpg" alt="Winter forest login screen"><br><sub>Winter forest</sub></td></tr>
</table>

## Features

- **Design your GNOME login and lock screen** in a visual editor in your browser, with a live preview.
- **Highly customizable:** position, size, font, color, opacity and shadow of every element.
- **Video backgrounds** on both screens, played by GNOME's own media stack (GTK and GStreamer). An image works too.
- **Seamless start:** the login screen opens on the video's first frame and the design builds up on it. GNOME's grey default screen does not flash in between.
- **Loop video creator:** turn any clip into a seamless loop.
- **Separate login and lock screen designs**, or link the two and edit both at once.
- **Eco mode:** on battery, a still image replaces the video.
- **Built-in designs** to start from. Export your own and share them, together with their videos.
- **One-click apply:** no config files to edit.
- **Nothing changes until you apply a design**, and one switch brings GNOME's own screens back.

## Requirements

- Linux with **GNOME Shell 50 or 51**, **GDM** as the login manager, on **Wayland**.
- A GPU with hardware VP9 video decoding through VA-API (recommended; the built-in videos are 4K VP9).
  Without it, videos still play, but on the CPU. In a virtual machine this is always the case.
- A web browser for the designer. Firefox (including the Snap and Flatpak versions) and Chromium both work.
- About 200 MB of disk space (built-in videos).

Check your GNOME version with `gnome-shell --version`.

## Installation

### 1. Install the dependencies

**Fedora**

```sh
sudo dnf install gjs gstreamer1-plugins-good gstreamer1-plugins-bad-free ffmpeg-free python3 dconf fontconfig polkit xdg-utils libnotify
```

**Ubuntu**

```sh
sudo apt install gjs libgtk-4-media-gstreamer gstreamer1.0-plugins-good gstreamer1.0-plugins-bad ffmpeg python3 dconf-cli fontconfig polkitd pkexec xdg-utils libnotify-bin
```

**Arch Linux**

```sh
sudo pacman -S --needed gjs gst-plugins-good gst-plugin-va ffmpeg python dconf fontconfig polkit xdg-utils libnotify
```

`ffmpeg` is only needed for the Loop Video Editor, and `libnotify` only for desktop notices.
For hardware video decoding you also need your GPU's VA-API driver, which most desktop installs already have
(`mesa-va-drivers` for AMD and Intel on Fedora and Ubuntu, `intel-media-driver` for newer Intel GPUs).

### 2. Download and install algdm

```sh
git clone https://github.com/AttiZK/algdm.git
cd algdm
sudo ./install.sh
```

Or download the ZIP from GitHub, unpack it, and run `sudo ./install.sh` in the unpacked folder.

The installer copies everything it needs to the system, so the downloaded folder can be deleted afterwards.
It **does not change your screens yet**: GNOME's own login and lock screens stay until you apply a design.

Options:

- `sudo ./install.sh --add-launcher` also adds a "Login Screen Designer" icon to the app grid.
- `sudo ./install.sh --preset rocky` applies a built-in design right away, without the designer.
  The built-in designs: `river`, `waterfall`, `zebras`, `rocky`, `winter-forest`.

The installer prints a warning if something will not work as expected: an untested GNOME version, GDM not being the login manager, or no hardware video decoding.

### 3. Make your design and apply it

1. Run `algdm design` (as yourself, not with sudo). The designer opens in your browser.
2. Pick a built-in design, or start from one and make it your own.
3. Click **Apply to system** and enter your password.
4. **Log out** to see the new login screen. After logging back in, the next lock also uses the new design.

### Updating

Download the new version (`git pull` in the folder) and run `sudo ./install.sh` again. Your applied design and your saved designs are kept.
The new version starts at your next logout.

## Using the designer

- Click an element to edit it. Drag it or use the arrow keys to move it.
- Switch between the login screen and the lock screen at the top.
- Choose a video or image background. Eco mode shows an image on battery.
- Save your design. Export it to share it with others, together with its videos and images. Import works the same way.
- Make your own seamless loops in the Loop Video Editor.
- To get GNOME's own screens back, use the on/off switch in the designer (or `sudo algdm off`, and `sudo algdm on` to switch back).

Your saved designs are kept in the browser that you use for the designer.

## How it works

You don't need this to use algdm, but it helps if something goes wrong.

- **The extension.** algdm is a GNOME Shell extension (`algdm@azk`). The installer turns it on for the login screen (GDM) and in your own session for the lock screen. It restyles and repositions GNOME's own login prompt, user list and top-bar buttons instead of replacing them, so signing in, switching users, sessions and the accessibility menu keep working the GNOME way.
- **The applied design** is a single file: `/etc/algdm/config.json`. The extension reads it whenever the screen is built, which is why changes show only after logging out or at the next lock.
- **Backgrounds** are copied to `/usr/local/share/algdm/`, because the login screen runs as a separate system user that can't read your home folder. Fonts you use are made available system-wide for the same reason.
- **The video** is played by a small player (`player.js`, GTK 4 and GStreamer) with hardware decoding when your GPU and drivers support it. While it starts, which takes about a second, the screen shows the video's first frame, saved in advance at install and Apply time.
- **The designer** is a web page served by a small local server that `algdm design` starts. It listens on `127.0.0.1` only, is protected with a random token, and stops 10 minutes after you close the page. Run `algdm design` again to reopen it.
- **Applying** goes through a link (`algdm://`) that the browser hands to the `algdm` command. That command checks the design, then asks for your password (polkit) before it writes anything to the system.

Every command, option, file and dependency is described in [docs/REFERENCE.md](docs/REFERENCE.md).

## Uninstall

```sh
sudo algdm uninstall
```

This removes the extension, the commands, the system files and the applied design, and gives GDM back its original settings.
Your saved designs, exported files and your own videos and fonts are kept. Log out to finish.

## Troubleshooting

**I applied a design but nothing changed.**
Log out. The login screen is only rebuilt when it starts, and the lock screen only takes the design after you log out and back in once.

**The lock screen stays GNOME's own, but the login screen changed.**
The extension must also be on in your session. The installer turns it on, but only when you run it from your desktop session. Turn it on with `gnome-extensions enable algdm@azk`, then log out and back in.

**The video stutters or uses a lot of CPU.**
GStreamer has no hardware decoder for your GPU. Install the VA-API plugin and driver (see [Dependencies](docs/REFERENCE.md#dependencies)), or choose an image background. In a virtual machine, the video always plays on the CPU: it works, only less efficiently.

**The designer page shows "The designer's local server has stopped".**
The local server stops 10 minutes after the page's last request, for example after the computer slept. Run `algdm design` again.

**`algdm design` says the port is in use.**
Another program uses the designer's port. Choose another one: `ALGDM_PORT=43000 algdm design`. Saved designs belong to the port, so keep using the same one.

**My designs from an older version are missing in the designer.**
Older versions opened the designer as a file, and the browser keeps designs per address. Open the old page (`~/.local/share/algdm/designer/index.html`) directly in the browser, export your designs there, then import them in the new designer.

**Apply to system does nothing.**
The browser must open `algdm://` links with the system's handler. If it asks which app to use, allow it. Log out and back in once after installing if the link is not recognized.

**The installer says GDM is not the login manager.**
algdm only changes GDM's login screen. With another login manager (SDDM, LightDM), only the lock screen can change.

**The login screen does not work after applying a design.**
Switch to a text console with `Ctrl+Alt+F3`, log in, and run `sudo algdm off`. Then switch back with `Ctrl+Alt+F1` (or `F2`). GNOME's own login screen comes back. Please report the problem (see below).

## Getting help

Open an issue on [GitHub](https://github.com/AttiZK/algdm/issues) and attach a troubleshooting report:

```sh
sudo algdm diag > algdm-diag.txt
```

The report changes nothing on your system. It contains your GNOME and distribution version, the dependencies, the GPU and video decoding status, your displays, the applied design, and the algdm, GDM and video player messages from the system log. Check it for anything private (user name, file paths) before you share it.

In the issue, also describe what you did, what you expected, and what happened instead. A screenshot or a phone photo of the screen helps a lot.

## Video credits

- River, Waterfall: AI-generated videos by [Free Dream Vault](https://www.youtube.com/channel/UC5K7QcN9KC2pR7qDIe0sbtQ) ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/))
- Winter forest: [KATRIN BOLOVTSOVA on Pexels](https://www.pexels.com/hu-hu/video/ho-tajkep-idojaras-erdo-6650296/)
- Rocky: [Pragyan Bezbaruah on Pexels](https://www.pexels.com/hu-hu/video/kozetformacio-az-oceanparton-27376963/)
- Zebras: [Magda Ehlers on Pexels](https://www.pexels.com/hu-hu/video/tajkep-hegyek-termeszet-viz-3842576/)

Details: [assets/CREDITS.md](assets/CREDITS.md). I obviously don't own these videos, so if anyone has a problem with these, let me know and I'll remove them.

## License

GNU General Public License v2. See [LICENSE](LICENSE).
