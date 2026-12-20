# DeepSeek Off-Peak

**English** | [Русский](README.ru.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

A GUI plugin for OpenCode Desktop (id `deepseek-peak-status`): a floating DeepSeek whale logo in the bottom-right corner of the window shows whether the DeepSeek API is currently in peak hours (red) or off-peak hours (green). Click it to open the peak-hour schedule in your local time and the current prices.

## Features

- **Indicator** in the bottom-right corner of the window: a DeepSeek whale logo about 30 px wide; red means peak hours are active, green means off-peak hours. Clicking it opens the dialog.
- **Dialog**: current status; the peak-hour schedule converted from UTC to local time (in Desktop the offset is set with the `utcOffsetHours` option); prices and a **Refresh** button.
- **Prices**: `deepseek-flash` and `deepseek-v4-pro` models, "Input (cache hit)", "Input (cache miss)" and "Output" rows, "Off-peak" and "Peak" columns, USD per 1M tokens.
- **Source and refresh**: the source URL and last update time, plus a banner with the failure reason if a refresh did not succeed.
- **Cache and fallback**: successfully fetched data is kept between restarts; when the network is unavailable, the last successful data or the built-in snapshot from 17 December 2026 is shown.
- **Localization**: English and Russian, following the application language; other languages fall back to English.

## Requirements

- OpenCode Desktop with GUI plugin support (GUI API contract `1.22`).
- Node.js and npm are needed only for development checks; the plugin does not require `npm install` to run. Node.js 22 is recommended.

## Installation

1. Clone the repository into a local folder:

   ```powershell
   git clone https://github.com/IljaGnezdilov/opencode-deepseek-offpeak-plugin.git
   ```

   `npm install` is not needed to use the plugin: OpenCode Desktop loads `gui/` directly, and `node_modules` is only required for type checking during development.

2. Add the path to the plugin to the `plugins` array in `~/.config/opencode/opencode.jsonc`. Use an absolute `file:///` URL for your platform.

   Windows:

   ```jsonc
   {
     "plugins": [
       "file:///C:/Users/<user>/opencode-deepseek-offpeak-plugin"
     ]
   }
   ```

   Linux and macOS:

   ```jsonc
   {
     "plugins": [
       "file:///home/<user>/opencode-deepseek-offpeak-plugin"
     ]
   }
   ```

   An ordinary absolute path also works instead of `file:///...`, for example `"C:/Users/<user>/opencode-deepseek-offpeak-plugin"`.

3. Restart OpenCode Desktop. On the first launch it asks "Enable plugin …?" and lists the requested permissions; the plugin requests only `network` (access to fetch the pricing page). Confirm it.

Notes:

- The permission is tied to the SHA-256 hash of the plugin files: after editing any file, OpenCode asks for confirmation again on the next launch.
- You can enable or disable the GUI part and reload the plugin after an error in Settings › Extensions › Plugins. To remove the plugin completely, delete its entry from `plugins` and restart the application.

## Configuration

Plugin options are optional. A full example:

```jsonc
{
  "plugins": [
    {
      "package": "file:///C:/Users/<user>/opencode-deepseek-offpeak-plugin",
      "options": {
        "sourceUrl": "https://mirror.example.com/deepseek/pricing.md",
        "utcOffsetHours": 5
      }
    }
  ]
}
```

### `sourceUrl`

The default source is the markdown version of the official pricing page: `https://api-docs.deepseek.com/quick_start/pricing.md` (the regular page is `https://api-docs.deepseek.com/quick_start/pricing`). If the official domain is unreachable from your network, set `sourceUrl` to a mirror or proxy URL. The mirror must return markdown with the same structure as the official page. An empty `sourceUrl` is ignored and the official URL is used.

### `utcOffsetHours`

In OpenCode Desktop the GUI plugin runtime runs in UTC, so without an offset the schedule is recalculated with a zero offset. Set `utcOffsetHours` to your local time offset from UTC in hours. Fractional values are allowed, for example `5.75` for UTC+5:45. Without the option, the runtime offset is used. The offset is fixed: daylight saving transitions are not tracked, because the plugin runtime has no time zone database.

## Data updates

- When the window opens, the plugin immediately shows cached or built-in data and fetches fresh data in the background.
- The **Refresh** button in the dialog sends the request again. The request timeout is 15 seconds.
- The data chain is live → cache → built-in snapshot. A successful response is parsed and saved in the plugin store `profile`, which survives restarts.
- If the network is unavailable, the source returns an error, or the page format is not recognized, the last successful data (cache or built-in snapshot) stays in place and the dialog shows a banner with the reason.
- The built-in snapshot (prices and schedule as of 17 December 2026) is used only when neither live nor cached data is available; the dialog marks it as embedded data.

## Development

Run the plugin from a local folder without installing it permanently:

```powershell
opencode-desktop --plugin-dir <path-to-plugin>
opencode-desktop --plugin-dir <path-to-plugin> --plugin-hot
opencode-desktop --plugin-index
```

- `--plugin-dir <path>` runs the plugin from a folder for one launch without a permission prompt; both the package root and `<path-to-plugin>/gui` work.
- `--plugin-hot` reloads the plugin when files are saved.
- `--plugin-index` prints diagnostics: which plugins were found, where they were loaded from and what they added.

Install dependencies and run the checks:

```powershell
git clone https://github.com/IljaGnezdilov/opencode-deepseek-offpeak-plugin.git
cd opencode-deepseek-offpeak-plugin
npm ci
npm test          # node --test tests/: schedule, pricing parser, locales and logo
npm run typecheck # tsc --noEmit -p gui/tsconfig.json
```

Project structure:

| Path | Purpose |
| --- | --- |
| `gui/plugin.toml` | Manifest: id, version, contract, `network` capability, `profile` store |
| `gui/init.js` | Window half: indicator slot, dialog, network fetching, cache |
| `gui/logo.js` | DeepSeek logo geometry: SVG path baked into logical element pixels of 30×22.5 (no `viewBox`), and the `ui.canvas` shape factory — one flat fill without a stroke |
| `gui/pricing.js` | Markdown pricing page parser: models, prices, schedule |
| `gui/schedule.js` | Peak-hour check and conversion of the UTC schedule into the local week |
| `gui/embedded.js` | Built-in prices and schedule snapshot from 17 December 2026 |
| `gui/locales/en.json`, `gui/locales/ru.json` | Interface strings |
| `tests/` | `node --test` tests and fixtures in `tests/fixtures/`: pricing markdown pages and the DeepSeek logo SVG |

## Limitations

- Direct access to `api-docs.deepseek.com` may be unavailable from some networks (timeouts). In that case a refresh shows the banner "Could not reach the pricing source…" while the indicator keeps working from cache or built-in data; the `sourceUrl` option helps.
- Chinese public holidays are not taken into account when calculating the status: on holidays the indicator may show "peak" even though the hours are actually off-peak. The note in the dialog describes DeepSeek's published rule (holidays are off-peak), but the indicator itself does not account for holidays: inside peak windows Monday–Friday UTC it shows "peak" even on a holiday.
- The parser targets the structure of the official markdown pricing page. If DeepSeek changes it, a refresh fails with "Pricing source format not recognized…", but existing data is not lost.
- The OpenCode Desktop GUI API is experimental and may change between versions; the plugin targets contract `1.22`.

## Compatibility

- OpenCode Desktop with GUI plugin support: `package.json` exports `./gui-experimental` → `gui/plugin.toml`.
- GUI API contract: `1.22`.
- Types and schemas: `@opencode/plugin` 2.6.4.
- The plugin consists of the window half only (no app or server parts); capabilities: `network`; stores: `profile`.

## License

[MIT](LICENSE) © 2026 Ilja Gnezdilov.

## Trademarks

DeepSeek and the DeepSeek logo are trademarks of their respective owner. This project is unofficial and is not affiliated with, sponsored by, or endorsed by DeepSeek. The logo is used only to identify the service whose peak hours and prices are displayed.
