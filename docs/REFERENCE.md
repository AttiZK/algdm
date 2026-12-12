# algdm reference

What every part of Animated Login for GDM does, what it needs, and every command and option.
For a quick start, see the [README](../README.md).

## Contents

- [How it works](#how-it-works)
- [Components](#components)
- [Files on the system](#files-on-the-system)
- [Dependencies](#dependencies)
- [Commands: algdm](#commands-algdm)
- [Commands: algdm-cut](#commands-algdm-cut)
- [install.sh](#installsh)
- [Designer links (algdm://)](#designer-links-algdm)
- [Configuration file](#configuration-file)
- [Environment variables](#environment-variables)
- [Designer](#designer)
- [Security model](#security-model)

## How it works

1. `sudo ./install.sh` installs a GNOME Shell extension (`algdm@azk`) system-wide, and enables it for the GDM greeter through a dconf database. It does not apply a design, so GNOME's own screens stay.
2. `algdm design` opens the designer (a static HTML page) in the browser, served by a small local server on `http://127.0.0.1:<port>/<token>/` (a sandboxed Snap or Flatpak browser can't open it, its fonts.js or the videos as `file://`). The server is started by `algdm design`, only answers under its own random token (made at each server start, kept in `$XDG_RUNTIME_DIR/algdm-designer.token`; not the `algdm://` link token), serves the designer folder plus videos and images from disk whose content and file name both say image or video, and does not start when another user already listens on the port, and stops 10 minutes after the open page's last request. The port is fixed per user (41000 + uid % 20000; `ALGDM_PORT` overrides it). The designer can't write system files itself: its buttons open `algdm://` links, which the system hands to `algdm url`.
3. **Apply to system** sends the design through such a link. `algdm url` checks it, resolves the file names it carries to files in your home folder, and then runs `pkexec algdm apply`. That asks for your password, and writes `/etc/algdm/config.json`, copies the backgrounds, and installs the fonts.
4. The extension reads `/etc/algdm/config.json` when the screen is built:
   - in the greeter (session mode `gdm`): the login screen;
   - in your own session (session modes `user` and `unlock-dialog`): the lock screen.

   It draws the layout with St widgets and plays the video with its own small player (`player.js`: GTK 4 + GStreamer). With no config file, or with `"disabled": true`, it does nothing.
5. Changes show on the next login screen (after logging out) and the next time the screen locks after logging back in.

## Components

| Path in the repository | Role |
|---|---|
| `install.sh` | Installer and updater. Runs `algdm install` with a root-owned copy of the source. |
| `algdm` | The command-line tool (bash with embedded Python): installs, applies, validates, generates the designer's data, handles the `algdm://` links, writes reports. |
| `algdm-cut` | Video tool: trims a clip, makes a seamless loop, encodes VP9 WebM, saves still frames. The designer's Loop Video Editor uses it. |
| `extension/algdm@azk/extension.js` | The GNOME Shell extension. It:<ul><li>builds the layers;</li><li>restyles and reuses GNOME's own login prompt, user list, session menu, top-bar buttons and lock-screen widgets;</li><li>handles eco mode;</li><li>gives everything back on unlock or disable.</li></ul> |
| `extension/algdm@azk/themes.js` | The layout engine (`river`). It:<ul><li>defines every layout and style key, its default and its limit;</li><li>does the sizing (all sizes are 1080p pixels, scaled to the monitor's logical height and snapped to the device pixel grid);</li><li>holds the GNOME texts it reuses.</li></ul> |
| `extension/algdm@azk/video.js` | Video background: starts `player.js` as a separate Wayland client, finds its window by PID, clones it onto every monitor, restarts it up to 3 times if it exits. Until the first frame is on the player's window it shows the video's poster (below), then fades the video in over it. At login the extension covers the whole screen with this poster (black without one) from the moment it is enabled until the theme is built on it, so GNOME's own login screen does not show. |
| `extension/algdm@azk/player.js` | The background video player (`gjs -m player.js <file> <width> <height>`): GTK 4 + GStreamer, muted, endless loop, cover fit, hardware decoding when GStreamer has a decoder for the GPU. `--check` lists the hardware decoders per codec, `--probe <file>` shows a video's codec, size, frame rate and colour, `--poster <file> <out.jpg>` saves the first frame. HDR video is mapped by the compositor (mutter). |
| `extension/algdm@azk/image.js` | Still image background (cover, centred, per monitor). |
| `extension/algdm@azk/luxon.js` | Clock and date formatting with Luxon tokens (`HH:mm`, `cccc / LLLL d`). |
| `extension/algdm@azk/stylesheet.css` | Turns off GNOME's stock focus ring on restyled parts. |
| `extension/algdm@azk/metadata.json` | Extension metadata: GNOME Shell 50 and 51, session modes `gdm`, `user`, `unlock-dialog`. |
| `preview/index.html` | The designer: a single page with no build step. It also holds the built-in designs (`BUILTIN_DEFS`), which `algdm preset` reads too. |
| `assets/videos/*.webm` | The built-in designs' 4K VP9 videos. |
| `assets/images/*.webp` | Their eco mode stills. |
| `assets/icons/` | App icon (SVG) and the designer's favicon. |
| `assets/CREDITS.md` | Video sources. |

Files that `algdm design` generates in `preview/` are git-ignored:
- `fonts.js` holds the system data;
- the `*-result.js` files carry the answers of `algdm url`.

## Files on the system

### Written by install.sh (root)

| Path | What it is |
|---|---|
| `/usr/local/share/gnome-shell/extensions/algdm@azk/` | The extension. |
| `/usr/local/bin/algdm`, `/usr/local/bin/algdm-cut` | The commands. |
| `/usr/local/share/algdm/src/` | A root-owned copy of the source (designer, assets), so the downloaded folder can be deleted. A development install (`sudo ./algdm install` in the working tree) makes it a symlink instead. |
| `/usr/local/share/algdm/videos/` | Background videos: the built-in ones and copies of the ones you applied. The greeter user can't read your home folder, hence the copies. |
| `/usr/local/share/algdm/images/` | Background and eco images: built-in and applied copies. |
| `/usr/local/share/algdm/gst-registry.bin` | GStreamer's plugin list for the login screen. The greeter user starts with an empty home every time; building the list there would delay the video by about 3 seconds. `install` and `apply` refresh it. The greeter uses it unchecked while it is newer than GStreamer's plugin folder. |
| `/usr/local/share/algdm/posters/` | The first frame of each video in the config (login and lock), `<SHA-1 of the video path>.jpg`. Shown at once while the player starts (about a second); the video fades in over it. `install` and `apply` make the missing or outdated ones and remove the unused ones. A poster older than its video is not used. |
| `/usr/local/share/fonts/algdm/` | Fonts made system-wide (`user/` copied from your home, `google/` downloaded). |
| `/etc/fonts/conf.d/90-algdm-unhinted.conf` | Turns off hinting for algdm's unhinted fonts, which the autohinter distorts. |
| `/etc/dconf/db/gdm.d/90-algdm` | Enables the extension in the greeter (`enabled-extensions`, `disable-user-extensions=false`). |
| `/etc/dconf/db/gdm.d/locks/90-algdm` | Locks those two keys, so the greeter's own user database can't override them. |
| `/etc/dconf/profile/gdm` | Written only when the distribution's greeter profile lacks `system-db:gdm` (e.g. Arch). It is marked with a comment line, and uninstall removes it only if unchanged. |
| `/etc/dconf/db/gdm` | The compiled greeter database. Only this one is compiled: `dconf update` would rewrite every system database and freeze the running session. |
| `/var/lib/gdm/seat0/config/monitors.xml`, `/var/lib/gdm/.config/monitors.xml` | Your monitor setup (resolution, scale), copied for the greeter. The original is kept as `monitors.xml.algdm-orig`, or `.monitors.xml.algdm-new` marks that there was none. |
| `/etc/algdm/launcher` | `yes` or `no`: whether the app grid icon is wanted (kept across updates). |
| `/usr/local/share/applications/algdm-url.desktop` | The `algdm://` link handler (hidden). |
| `/usr/local/share/applications/algdm-designer.desktop` | "Login Screen Designer" app grid icon (only with `--add-launcher` or `algdm launcher on`). |
| `/usr/share/polkit-1/actions/io.github.algdm.policy` | Polkit action `io.github.algdm.apply`: lets the designer run `algdm` as root after asking for the admin password. |
| `/usr/local/share/icons/hicolor/scalable/apps/algdm.svg` | App icon. |

### Written by Apply (root)

| Path | What it is |
|---|---|
| `/etc/algdm/config.json` | The applied design. See [Configuration file](#configuration-file). The first Apply creates it, and until then the extension stays idle. |
| `/etc/algdm/config.json.bak` | Exists only during an Apply. A failed Apply restores it. |

### In your home folder

| Path | What it is |
|---|---|
| `~/.config/algdm/token` | Random secret shared by the designer and the link handler (mode 600). |
| `~/.local/share/algdm/designer/` | The designer's copy when the source is root-owned (a normal install). It holds `index.html`, `fonts.js` and the result files. |
| `~/.local/share/algdm/deleted-designs/*.json.old` | Designs you deleted in the designer. |
| `$XDG_RUNTIME_DIR/algdm-apply.log` | Output of the last Apply or on/off. |
| Browser storage (`localStorage`) | Your saved designs (`algdm-themes`) and the designer's state: view, panel width, Loop Video Editor folders, remembered file paths. It is tied to the page's origin (`http://127.0.0.1:<port>`): changing the port starts from an empty designer, and designs saved while the page was still opened as `file://` have to be exported there and imported again. |
| `~/Downloads/<name>.algdm.zip` | Exported designs. |
| `~/Videos/algdm/`, `~/Pictures/algdm/` | Media from imported designs. |

Videos made by the Loop Video Editor go next to the source clip or into a folder you choose.

## Dependencies

`install.sh` stops if `python3`, `gnome-shell`, `gjs` or `dconf` is missing. It warns when the GNOME version is untested, GDM is not the display manager, or GStreamer has no hardware VP9 decoder.

### Required

| Package | Needed for |
|---|---|
| GNOME Shell 50 or 51, GDM, Wayland | The screens themselves. The extension is the only part that runs in them. |
| `gjs`, GTK 4, GStreamer with `gst-plugins-good` | Play the background video (`player.js`). All three come with GNOME Shell. Ubuntu also needs `libgtk-4-media-gstreamer`. |
| `python3` | Every `algdm` subcommand that reads or writes JSON, plus the designer data, the links and the validation. |
| `dconf` (Ubuntu: `dconf-cli`) | Compiling the greeter's database. |
| `fontconfig` | `fc-list` and `fc-cache`: the font lists and installing fonts. |
| `polkit` (Ubuntu: `polkitd`, `pkexec`) | Apply and the on/off switch from the designer ask for the admin password through `pkexec`. |
| `xdg-utils` | `xdg-open` (opens the designer) and the `algdm://` scheme registration. |
| `xdg-desktop-portal-gnome` | The folder chooser of the Loop Video Editor (`algdm://pick-dir`, called through D-Bus with `gjs`). |
| A web browser (Firefox or Chromium) | The designer. It must open `algdm://` links with the system handler. |

### Optional

| Package | Without it |
|---|---|
| `ffmpeg` with `libvpx-vp9` (Fedora: `ffmpeg-free`) | No `algdm-cut`, and no Loop Video Editor output. Videos and images still work. |
| `libnotify` (`notify-send`) | No desktop notice when the link handler gets a request the designer did not make. |
| `upower` | Eco mode can't detect battery, so the video always plays. |
| GStreamer's VA-API plugin (Fedora: `gstreamer1-plugins-bad-free`, Ubuntu: `gstreamer1.0-plugins-bad`, Arch: `gst-plugin-va`) and the VA-API drivers (`mesa-va-drivers`, `intel-media-driver`) | The video decodes in software: much more CPU and battery use (4K VP9: about 2 CPU cores instead of a few percent of one). In a virtual machine there is no hardware decoding to install: the video still plays, on the CPU (the installer says so instead of suggesting the plugin). |
| `libva-utils` (`vainfo`) | `algdm diag` can't report hardware decoding. |
| `pciutils` (`lspci`) | `algdm diag` can't name the GPU. |
| `desktop-file-utils` (`update-desktop-database`) | The `algdm://` handler may need a re-login to be found. |
| Internet access | No Google Fonts list in the designer, and Google Fonts can't be installed. System fonts still work. |
| `gettext` translations of GNOME Shell | The designer shows the English GNOME texts instead of your language's. |

### For development only

`nodejs` (`node --check`), Chromium (headless designer screenshots), ImageMagick, `git`, `gh`.

## Commands: algdm

Without arguments or with an unknown command, `algdm` prints its built-in help.

Commands that change the system need root: run as a normal user, they re-run themselves with `sudo`. Every one that writes the config refuses to run before `install.sh` has.

| Command | Root | What it does |
|---|---|---|
| `algdm design [--no-open]` | no (refuses root) | Opens the designer. |
| `algdm preset [<name>]` | yes (with a name) | Applies a built-in design to both screens. |
| `algdm apply <design.json>` | yes | Applies a designer payload in one step. |
| `algdm on` / `algdm off` | yes | Turns the design on or off. |
| `algdm status` | no | Shows the current settings. |
| `algdm diag` | recommended | Writes a troubleshooting report. |
| `algdm preview [--lock] [<theme>] [<png>]` | no | Takes a headless screenshot. |
| `algdm video [--lock] <file>\|default` | yes | Sets the background video. |
| `algdm image [--lock] <file>` | yes | Sets a still background image. |
| `algdm eco [--lock] <image>\|off` | yes | Sets or turns off the eco mode image. |
| `algdm font "<Family>"` | yes | Makes a font system-wide. |
| `algdm layout <json>\|<file>\|reset` | yes | Sets the layout and style. |
| `algdm theme <layout>` | yes | Sets the layout engine. |
| `algdm launcher on\|off` | yes | Adds or removes the app grid icon. |
| `algdm uninstall` | yes | Removes algdm. |
| `algdm url '<algdm://…>'` | no (refuses root) | Handles a designer link. |
| `algdm install [...]` | yes | Internal step of `install.sh`. |

### `algdm design [--no-open]`

Starts the designer's local server (see [How it works](#how-it-works)), opens the page in the default browser and prints its address. Run it as yourself.

- Writes `fonts.js` next to the page (mode 600). It contains:
  - the system and user-only fonts, and the weights each font has;
  - the Google Fonts list (by popularity, minus installed ones);
  - the applied config (`SYSTEM_CONFIG`) and whether algdm is off;
  - your name and avatar, the login screen's users and sessions;
  - the number of input sources, both yours (`SYSTEM_INPUT_SOURCES`, lock screen) and the system's (`LOGIN_INPUT_SOURCES` from `localectl`, login screen);
  - the system and user languages, and GNOME's own translated texts for both screens;
  - the sizes of the installed videos;
  - the link token, and whether developer mode is on.
- When the source is root-owned (a normal install), it first copies the page to `~/.local/share/algdm/designer/` and serves it from there.
- `--no-open` refreshes `fonts.js` and makes sure the server runs, without opening the browser. `algdm url` uses it after an Apply.
- `algdm preview-html` is an old alias.

### `algdm preset [<name>]`

- Without a name, lists the built-in designs: `river`, `waterfall`, `zebras`, `rocky`, `winter-forest`.
- With a name (id or display name, any case), applies that design exactly as the designer would:
  - its layout and style on both screens;
  - its video and eco image on both screens;
  - its fonts (downloaded from Google Fonts when not installed).
- Switches algdm back on.

### `algdm apply <design.json>`

The one-step apply that the designer's **Apply to system** runs through `pkexec`. The file format:

```json
{"v": 1, "theme": "river",
 "config": {"layout": {"river": {}}, "style": {"river": {}}, "lock": {"layout": {}, "style": {}}},
 "fonts": ["Ovo"],
 "bg": {"login": {"kind": "video", "file": "/abs/path.webm", "eco": "/abs/still.webp"},
        "lock":  {"kind": "image", "file": "/abs/path.jpg"}}}
```

- Validates everything first. It also checks the layout against a copy of the config, so nothing changes if any part is invalid.
- Background files outside the system folders are read with the calling user's permissions, into a root-only temporary folder, then installed.
- On any failure the previous `config.json` is restored.
- Ignores the `hdrPeak` key that older designers send.
- Prints `New fonts: log out and back in.` when it installed a font. A new font reaches GNOME Shell only in a new session.

### `algdm on` / `algdm off`

- `off` sets `"disabled": true` in the config. The design is kept, but GNOME's own login and lock screens come back after logging out.
- `on` removes the flag.
- Fails if no design was ever applied.
- Apply and `preset` also switch algdm on.

### `algdm status`

Shows:
- whether the extension is installed;
- whether the greeter reads the dconf setting;
- whether a design is applied and whether it is switched off;
- the layout;
- each screen's background, eco image and layout overrides;
- whether the extension is enabled in your session (needed for the lock screen);
- the display manager.

Read-only.

### `algdm diag`

A troubleshooting report for bug reports: `sudo algdm diag > algdm-diag.txt`. It changes nothing. Its sections:
- system;
- dependencies;
- GPU and video decoding (VA-API, and GStreamer's hardware decoders from `player.js --check`);
- displays;
- algdm files;
- greeter dconf;
- the user session;
- the config;
- the last apply log;
- the gnome-shell, video player and gdm journal lines (this boot and the previous one);
- SELinux and AppArmor denials;
- crashes.

Run it with `sudo` for the full report. Read it before sharing: it contains your user name and file paths.

### `algdm preview [--lock] [<theme>] [<png>]`

- Starts a headless GNOME Shell on a virtual monitor, with the repository's extension and the current config, and saves a screenshot. The default is `./algdm-preview.png` at 2560×1440.
- `--lock` shows the lock screen instead (with the config's `lock` branch).
- Prints the extension's log, including the screen rectangle of every element (`rect` lines).
- Needs no root and changes nothing.
- Its environment variables are listed under [Environment variables](#environment-variables).

### `algdm video [--lock] <file>|default`

Sets the background video of the login screen, or with `--lock`, the lock screen.

- `<file>` is a path, or a bare file name. A bare name is searched for 6 levels deep in your home folder (not in hidden folders), then among the installed backgrounds.
- The file is copied to `/usr/local/share/algdm/videos/`.
- An image file is passed on to `algdm image`.
- `default` sets the built-in River video.

### `algdm image [--lock] <file>`

Sets a still background instead of the video, on the login screen or with `--lock` the lock screen.

- Formats: PNG, JPEG, WebP, GIF, BMP, TIFF, SVG.
- The file is copied to `/usr/local/share/algdm/images/`.
- `algdm video` switches back to a video.

### `algdm eco [--lock] <image>|off`

Eco mode: while the computer runs on battery (UPower `OnBattery`), this still image replaces the video. The switch happens live, also when the power cable is plugged or unplugged on the screen.

- Applies to the login screen, or with `--lock` the lock screen.
- `off` turns eco mode off.

### `algdm font "<Family>"`

Makes a font available to the greeter, which can't see `~/.local/share/fonts`.

- If you have the font in your home folder, its files are copied to `/usr/local/share/fonts/algdm/user/<Family>/`.
- Otherwise every weight and italic is downloaded from Google Fonts to `/usr/local/share/fonts/algdm/google/<Family>/`.
- Does nothing for a font that is already a system font.
- The screen may freeze for a moment while fontconfig reloads.

### `algdm layout <json>|<file>|reset`

Sets the layout and style keys directly. The format is the same as `config` in `algdm apply`. `{"lock": {...}}` alone changes only the lock screen.

- Validates key types, ranges, colours, fonts and weights.
- A section given replaces the old one; the sections it leaves out are kept.
- `reset` removes all layout and style overrides, returning to the layout's defaults.
- Warns about fonts that are not system fonts.

### `algdm theme <layout>`

Sets the layout engine. `river` is the only one. Old configs' `sea` and `campfire` are read as `river`.

### `algdm launcher on|off`

Adds or removes the "Login Screen Designer" app grid icon. The choice is remembered across updates. `algdm design` works either way.

### `algdm uninstall`

Removes everything algdm installed:
- the extension, the commands and the system data (videos, images, the source copy);
- `/etc/algdm`, the fonts, the fontconfig rule;
- the dconf files, the link handler, the polkit action, the icon.

It also:
- restores the greeter's original `monitors.xml`;
- removes the greeter dconf profile, only if algdm wrote it and nobody changed it;
- removes your designer copy, `~/.config/algdm`, and the extension from your enabled extensions.

It keeps your designs (browser storage and `deleted-designs`) and your own media and fonts. The running session keeps the extension until you log out.

### `algdm url '<algdm://…>'`

The handler of the designer's `algdm://` links (see [Designer links](#designer-links-algdm)). Run as yourself; it asks for the password itself where needed. Not meant to be typed by hand.

### `algdm install [--add-launcher] [--preset <name>]`

The internal step of `install.sh`. It:
1. checks the dependencies;
2. copies the extension, videos, images and commands;
3. writes the fontconfig rule, the dconf files and profile, the greeter's `monitors.xml`, the link handler and the polkit action;
4. enables the extension in your session.

- It refuses to run from the installed `/usr/local/bin/algdm` (use `install.sh`).
- Run as `sudo ./algdm install` in a working tree, it links `/usr/local/share/algdm/src` to that tree instead of copying it (development).
- An update keeps the applied design.

## Commands: algdm-cut

```
algdm-cut input [START END] [options] [output_dir]
```

Makes background videos: no audio, VP9 WebM. 10-bit sources stay 10-bit, and HDR tags are kept. Needs `ffmpeg` and `ffprobe` with the `libvpx-vp9` encoder.

| Argument / option | Meaning |
|---|---|
| `input` | A path, or a bare file name searched in your home folder. |
| `START END` | Trim, in seconds (`12.5`) or `mm:ss` / `hh:mm:ss`. Omitted: the whole video. |
| `-f A B` | Trim by frame number (frame B is not included). |
| `-l SEC` | Seamless loop: the end crossfades into the start over SEC seconds. The output is SEC shorter. |
| `-q 1–100` | Quality, default 50. Internally VP9 CRF = 56 − 0.46·q (100 → 10, 80 → 19, 50 → 33, 30 → 42). |
| `-b RATE` | Average bitrate (`8M`, `5000k`). With `-q`: an upper limit. |
| `-r HEIGHT` | Output height (2160, 1440, 1080, 720). The width follows, and it never upscales. Lower means less decoding work. |
| `-p 0–5` | Encoder speed, default 2. Lower is slower but gives a smaller file at the same quality. |
| `-y` | Overwrite an existing output. |
| `-n` | Keep an existing output: the new one gets a numbered name (`_2`, `_3`). |
| `--size B --mtime S` | Which of several same-named files is meant (bytes, Unix time). The designer uses it. |
| `--frame SEC` | Save the frame at SEC seconds as a WebP image instead (with `-r`: at that height). |
| `output_dir` | Where to save. Default: next to the input, or `~/Videos` if that is read-only. Created if missing. |
| `-h`, `--help` | Help. |

Examples:

```sh
algdm-cut vid.mp4 12.5 20 -q 40 -r 1080
algdm-cut lake.mp4 -l 1
algdm-cut lake.mp4 --frame 12.4 -r 1080 ~/Pictures
```

## install.sh

```
sudo ./install.sh [--add-launcher] [--preset <name>]
```

Run in the downloaded folder, both to install and to update.

- It runs `algdm install` with `ALGDM_COPY_SRC=1`: the source is copied to `/usr/local/share/algdm/src`, so the downloaded folder can be deleted.
- `--add-launcher` also adds the app grid icon.
- `--preset <name>` applies a built-in design right away.
- `ALGDM_VERBOSE=1` lists the technical steps too.
- No design is applied otherwise, and an applied design is kept on update.

## Designer links (algdm://)

The designer can't run programs. Its buttons open `algdm://` links, which the browser passes to `algdm url` (through `algdm-url.desktop`).

- Every link carries the token `t=` from `~/.config/algdm/token`, and links without the right token are rejected. Other web pages don't know it.
- Links that report back carry a request id `r=`. The answer is written to a `*-result.js` file next to the page, which the designer re-reads until the id shows up.
- The payload `c=` is base64url JSON.

| Link | Designer action | Runs as | Result file |
|---|---|---|---|
| `algdm://apply?t&r&c` | Apply to system | you, then `pkexec algdm apply` | `apply-result.js` |
| `algdm://power?t&r&v=on\|off` | On/off switch | you, then `pkexec algdm on\|off` | `apply-result.js` |
| `algdm://cut?t&r&c` | Loop Video Editor: Make video (runs `algdm-cut`, reports progress) | you | `cut-result.js` |
| `algdm://cut-cancel?t` | Loop Video Editor: Cancel | you | – |
| `algdm://frame?t&r&c` | Loop Video Editor: Save frame (WebP) | you | `frame-result.js` |
| `algdm://pick-dir?t&r` | Loop Video Editor: Choose a folder (portal dialog) | you | `pick-result.js` |
| `algdm://backup?t&c` | Delete a design (kept in `deleted-designs`) | you | – |
| `algdm://export?t&r&c` | Export a design with its media to `Downloads/<name>.algdm.zip` | you | `export-result.js` |
| `algdm://import?t&r&c` | Import an `.algdm.zip`: media to `Videos/algdm`, `Pictures/algdm` | you | `import-result.js` |
| `algdm://builtin?t&r&c` | Save a built-in design into `preview/index.html` (developer mode only) | you | `builtin-result.js` |

An Apply link may only carry bare file names, which are searched in your home folder, or paths inside the installed background folders. When a design comes from another user, the designer asks you to choose its files again.

## Configuration file

`/etc/algdm/config.json`, written by Apply, `preset` and the single-setting commands. Top-level keys apply to the login screen. The `lock` object overrides any of them for the lock screen, and what it leaves out is inherited from the login screen.

| Key | Values | Meaning |
|---|---|---|
| `theme` | `river` | Layout engine. |
| `background` | `video` \| `image` | Background type. |
| `video` | path | Background video (default: the built-in River). |
| `image` | path | Still background (with `background: image`). |
| `ecoImage` | path \| `""` | On battery, this image replaces the video. `""` = off. |
| `disabled` | `true` | Switched off (`algdm off`). |
| `layout.river` | `{key: number}` | Positions and sizes. |
| `style.river` | object | Colours, opacities, fonts, weights, texts, alignment, shadows, element on/off. |
| `lock` | object | The lock screen's overrides, with the same keys. |

### Layout keys

`layout.river` holds numbers.
- Positions (`*PosX`, `*PosY`) are percentages of the screen.
- Sizes are in 1080p pixels: they scale with the monitor's logical height.
- The defaults and limits live in `themes.js` (`LAYOUTS`, `AVATAR_LIMITS`). The validator in `algdm` and the designer use the same keys.

| Group | Keys |
|---|---|
| Clock and date | `clockPosX`, `clockPosY`, `clockSize`, `dateSize`, `clockLine`, `dateLine`, `clockGap`, `dateX`, `dateY` |
| User row (label, name, avatar) | `userPosX`, `userPosY`, `boxW`, `labelSize`, `labelGap`, `nameSize`, `nameGap`, `avatarSize`, `avatarGap`, `avatarBorder`, `avatarRadius` |
| Password field | `entryH`, `entrySize`, `placeholderSize`, `charSpacing`, `pwOffsetY`, `entryPadL`, `entryPadR`, `entryRadius`, `entryBorder` |
| Submit button, error message | `submitSize`, `submitSpacing`, `msgGap`, `msgSize` |
| Bottom bar (session, power, "Not listed?") | `barPosX`, `barPosY`, `gearSize`, `barSize`, `notListedGap` |
| Background dimming | `overlayOpacity`, `overlayFalloff` |
| GNOME system buttons | `a11y*`, `kbd*`, `qs*` + `PosX`, `PosY`, `Scale`, `PadX`, `PadY`, `Border`, `Radius`; `qsGap` |
| Lock screen widgets | `widgetPosX`, `widgetPosY`, `widgetW`, `widgetSize`, `widgetBorder`, `widgetRadius` |

### Style keys

`style.river` holds the rest.

| Group | Keys |
|---|---|
| Colours | `overlay`, `colors.<category>`, `opacity.<category>` (0–100) |
| Fonts | `fonts.<category>`, `weights.<category>` (100–900 in steps of 100) |
| Shadows | `shadow.<category>` (`on`, `x`, `y`, `blur`, `spread`, `color`, `opacity`) |
| Clock and date | `clockFormat`, `dateFormat` (Luxon tokens), `dateUpper`, `datePlace` |
| User row | `nameUpper`, `label`, `labelText`, `avatar`, `avatarPos`, `userPicker`, `notListed` |
| Password field | `passwordChar`, `cursor`, `entryAlign` |
| Submit button | `submit`, `submitText`, `submitOn` |
| Alignment | `align.clock`, `align.user`, `align.actions`, `align.widgets` |
| Element on/off | `clockOn`, `dateOn`, `barOn`, `topbarOn` |
| GNOME system buttons | `a11y`, `kbd`, `qs`, `*Free`, `*Align` |
| Background | `vignette` |

The colour categories:
- text: `clock`, `date`, `name`, `placeholder`, `actions`, `error`, `password`, `label`, `session`;
- password field: `field`, `line`, `lineFocus`, `arrow`;
- avatar: `avatarBorder`;
- system buttons: `a11y`, `kbd`, `qs` and their `Bg` / `Line` variants;
- lock-screen widgets: `widgetBg`, `widgetLine`.

## Environment variables

| Variable | Used by | Effect |
|---|---|---|
| `ALGDM_VERBOSE=1` | install | Also print the technical steps. |
| `ALGDM_COPY_SRC=1` | `algdm install` | Copy the source instead of linking it (set by `install.sh`). |
| `ALGDM_CONF=<path>` | `algdm` | Use another config file (tests only). |
| `ALGDM_PREVIEW_SIZE=WxH` | `algdm preview` | Virtual monitor size (default `2560x1440`). |
| `ALGDM_PREVIEW_SCALE=<n>` | `algdm preview` | Display scale (e.g. `1.5`). |
| `ALGDM_PREVIEW_LAYOUT=<json\|file>` | `algdm preview` | Use this layout and style instead of the config's. |
| `ALGDM_PREVIEW_IMAGE=<file>` | `algdm preview` | Still background instead of the video. |
| `ALGDM_PREVIEW_ECO=<file>` | `algdm preview` | Eco image. |
| `ALGDM_PREVIEW_BATTERY=1` | `algdm preview` | Simulate battery power (eco mode). |
| `ALGDM_PREVIEW_TEXT=<text>` | `algdm preview` | Text typed into the password field (default `password`; empty: none). |
| `ALGDM_PREVIEW_FONTCONF=<dir>` | `algdm preview` | Use this fontconfig folder (e.g. `~/.config/fontconfig`). |
| `ALGDM_PREVIEW_DCONF='<cmds>;'` | `algdm preview` | Shell commands run before GNOME Shell starts (e.g. `dconf write …` to test text scaling). |

Variables that `algdm preview` passes to the extension (tests only): `ALGDM_CONFIG`, `ALGDM_SHOT`, `ALGDM_SHOT_DELAY`, `ALGDM_TEXT`, `ALGDM_MSG`, `ALGDM_LOCK`, `ALGDM_LOG`, `ALGDM_ON_BATTERY`.

## Designer

`preview/index.html`, opened with `algdm design`.

- **Screens:**
  - login and lock screen, edited separately or linked;
  - the preview matches the real screen at the chosen size: my screen, Full HD, 16:10, QHD, 4K, ultrawide.
- **Editing:**
  - click an element to open its settings, then drag it or use the arrow keys;
  - typing tries the password field;
  - undo and redo.
- **Designs:**
  - built-in designs to start from; save, rename, delete (kept as a backup);
  - export to and import from `.algdm.zip`.
- **Backgrounds:**
  - video or image per screen;
  - an eco mode image.
- **Loop Video Editor:** trims a clip, makes a seamless loop, sets quality and resolution, saves a frame, picks the output folder. It runs `algdm-cut`.
- **Apply to system:** asks for the password, then reports the outcome in the page.
- **On/off switch:** GNOME's own screens or the design.
- **Keyboard shortcuts:**

  | Keys | Action |
  |---|---|
  | Arrows (Shift: bigger steps) | Move the selected element |
  | Esc | Close the element settings |
  | Ctrl+P | Show or hide the panel |
  | Ctrl+Z / Ctrl+Y | Undo / redo |
  | Space (Loop Video Editor) | Play / pause |
  | ← → | Step 1/30 s, or 1 s with Shift |
  | I / O | Set the start / end |
  | S | Save the frame |

- **Developer mode:** a `.algdm-dev` file in a source folder you own (git-ignored). It lets the designer save the built-in designs back into `preview/index.html`.

## Security model

- The designer page has no privileges. It is served on `127.0.0.1` only, under a random token made at each server start; it serves the designer's own files and image and video files, nothing else. It answers only connections from your own user's programs (checked per connection in `/proc/net/tcp`), so another local user gets nothing even with the token. Every system change goes through `pkexec` and the polkit action `io.github.algdm.apply`, which always asks for the admin password.
- `algdm://` links need the per-user token, so links on other web pages are rejected. The token is stored in files only you can read (`~/.config/algdm/token`, `fonts.js`).
- An Apply link can't name arbitrary paths. Files from your home folder are read with your permissions (never as root through a symlink) and copied before use.
- Everything is validated before anything is written, and a failed Apply restores the previous config.
- `algdm design`, `algdm url` and the Loop Video Editor refuse to run as root.
