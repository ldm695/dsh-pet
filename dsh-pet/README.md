# dsh-pet

DSH Pet is a desktop companion for DeepSeek Harness Web and Desktop, with an optional Standalone runtime.

This package's upstream project is [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet). The maintained Fork and its documentation are at [ldm695/dsh-pet](https://github.com/ldm695/dsh-pet).

## Desktop clustering

When clustering is enabled, **Gather now** can be used whether or not **Lock to current screen** is enabled. It performs a one-time arrangement around the virtual center without saving pending settings; use **Save** to persist settings. Fixed and horizontal-only pets keep their movement restrictions. Enabling both modes still confines clustering to the virtual center's screen.

## Windows tray icon

The Windows tray host receives the edition's multi-size `.ico` path directly. Converting one ICO frame to a `NativeImage` or supplying a PNG can produce gray fringes in the notification area. Keep the rounded white backing in every frame of the public `build/editions/public/tray.ico`; its visual source is `build/editions/public/icon.png`.
