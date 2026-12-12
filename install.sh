#!/bin/bash
# Animated Login for GDM installer, run from a cloned/downloaded tree: sudo ./install.sh
# Copies the source to a root-owned place (/usr/local/share/algdm/src), so this tree can be deleted afterwards.
# Installs no design: GNOME's own login and lock screens stay until one is applied in the designer
# or with --preset <name> (a built-in design, see: algdm preset). --add-launcher: designer icon in the app grid.
# ALGDM_VERBOSE=1: also list the technical steps.
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
[[ $EUID -eq 0 ]] || exec sudo "$(realpath "$0")" "$@"

ALGDM_COPY_SRC=1 ./algdm install "$@"

echo
[[ " $* " == *" --preset "* ]] && { echo "Done."; exit 0; }
if [[ -f /etc/algdm/config.json ]]; then
    echo "Done. Your current design is kept. The new version starts at your next logout, so apply any design changes before that."
    exit 0
fi
echo "Done. Your login and lock screens are unchanged for now."
if [[ -f /usr/local/share/applications/algdm-designer.desktop ]]; then
    echo "Next: open “Login Screen Designer” from the app grid, make your design and click “Apply to system”."
else
    echo "Next: run “algdm design”, make your design and click “Apply to system”."
fi
echo "Or a built-in design without the designer: sudo algdm preset <name> (list: algdm preset)."
echo "Log out and back in once, so the lock screen can use it too."
