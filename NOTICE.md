# NOTICE

StartEditor is a derivative work. This file records the upstream projects it builds on, their licenses, and the obligations that follow from them.

## Upstream projects

### TurboWarp — editor, desktop shell, packager

- `TurboWarp/scratch-gui` — https://github.com/TurboWarp/scratch-gui — **GPL-3.0**
- `TurboWarp/desktop` — https://github.com/TurboWarp/desktop — **GPL-3.0**
- `TurboWarp/packager` — https://github.com/TurboWarp/packager — **MPL-2.0**

Copyright belongs to the TurboWarp contributors.

### Scratch GUI / Scratch VM

The TurboWarp editor is itself a fork of the Scratch 3.0 editor.

- https://github.com/scratchfoundation/scratch-gui — **BSD-3-Clause**
- https://github.com/scratchfoundation/scratch-vm — **BSD-3-Clause**
- https://github.com/scratchfoundation/scratch-render — **BSD-3-Clause**

Copyright (c) Scratch Foundation.

"Scratch" is a trademark of the Scratch Foundation. StartEditor does not claim any affiliation with or endorsement by the Scratch Foundation.

### Blockly

https://github.com/google/blockly — **Apache-2.0**, Copyright Google LLC.

### Electron

https://github.com/electron/electron — **MIT**, Copyright Electron contributors.

## License of this project

StartEditor as a whole is distributed under **GPL-3.0** (see [LICENSE](LICENSE)), because it links against and derives from GPL-3.0 code.

Practical consequences for anyone who redistributes a StartEditor build:

1. Keep the copyright notices and the full GPL-3.0 text.
2. Publish the complete corresponding source — the exact fork, at the exact commit, that the build was made from.
3. State the changes made relative to upstream TurboWarp.

The `packager` component (`@turbowarp/packager`) is MPL-2.0. MPL is file-level copyleft: modifications to those files must be published under MPL-2.0, but combining them with GPL code in a larger work is permitted. Its license text ships alongside the upstream source.

## Assets

The application icon (`assets/icon.ico`) is original artwork created for this project.
