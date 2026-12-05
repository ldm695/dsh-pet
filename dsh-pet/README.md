# dsh-pet

DSH Pet is a desktop companion for DeepSeek Harness Web and Desktop, with an optional Standalone runtime.

This package's upstream project is [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet). The maintained Fork and its documentation are at [ldm695/dsh-pet](https://github.com/ldm695/dsh-pet).

## Windows tray icon

The Windows tray host receives the edition's multi-size `.ico` path directly. Converting one ICO frame to a `NativeImage` or supplying a PNG can produce gray fringes in the notification area. Keep the rounded white backing in every frame of the public `build/editions/public/tray.ico`; its visual source is `build/editions/public/icon.png`.
