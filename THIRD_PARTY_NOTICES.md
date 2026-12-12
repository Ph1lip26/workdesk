# Third-party notices

Workdesk redistributes Electron/Chromium and an official CPython Windows runtime.
The experimental macOS recipe uses Astral's python-build-standalone distribution
of CPython; its bundled license files must be retained. Source and build information:
https://github.com/astral-sh/python-build-standalone .
Their licenses and notices are retained in the packaged distribution. The
Python runtime contains public wheel distributions listed in DEPENDENCIES.txt;
their installed *.dist-info license directories remain intact.

- Electron: https://github.com/electron/electron/blob/main/LICENSE
- CPython: https://docs.python.org/3/license.html
- Playwright/Chromium: browser runtime LICENSE/NOTICE files are included.
- PyAV: https://github.com/PyAV-Org/PyAV/blob/main/LICENSE.txt
  Its Windows wheels include GPL-enabled FFmpeg libraries. Those wheels and
  libraries are explicitly excluded from the Workdesk installer. On first video
  use, the user obtains av==18.0.0 directly from PyPI in a separate local component
  directory. This is a runtime prerequisite, not a Workdesk binary redistribution.
  Upstream build/source: https://github.com/PyAV-Org/pyav-ffmpeg .
- faster-whisper: https://github.com/SYSTRAN/faster-whisper/blob/master/LICENSE
- Lucide icons: original files, license and source checksums are in
  backend/static/icons/. Icons retain their original geometry; navigation motion
  only composes these existing shapes through transforms and opacity.

The default desktop mark is a generic letter W rendered from a system font;
no font files or racing-team assets are redistributed. Optional private PNG
branding belongs to the user-selected rights holder, stays outside the public
package, and does not imply affiliation or a redistribution license.

No personal media, cookies, account authorizations, ASR model weights or API keys
are distributed. Whisper model weights are downloaded separately on demand from
the configured provider.

The Apple Silicon preview kit retains the original upstream archives and
their notices: Node.js 22.23.2 (https://nodejs.org/dist/v22.23.2/), Electron
44.5.1 (https://github.com/electron/electron/releases/tag/v44.5.1), Astral
python-build-standalone release 20261026, and unmodified Python wheels from
PyPI listed in backend/requirements-mac.lock. PyAV is not included.
