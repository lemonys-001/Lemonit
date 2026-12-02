# Plugins & extensions

Lemonit has a **free, open plugin API**. There is no paid store. Plugins are
small JavaScript files distributed through GitHub repositories and installed
explicitly by you. They register new commands that appear in the command palette
(**Ctrl/⌘+K**) and can be bound to shortcuts.

## Installing a plugin

1. Open **Settings → Plugins**.
2. Click **Browse community plugins** to load the community registry, or use a
   plugin's manifest URL.
3. Click **Install…**. A consent dialog shows exactly which permissions the
   plugin requests and where its code comes from.
4. Approve. The plugin's commands appear in the palette immediately.

You can enable/disable or uninstall any plugin from the same screen. Plugins are
cached locally and work offline after install.

## The community registry

The default registry is a JSON index hosted in the open:

```
https://lemonys-001.github.io/Lemonit/community/plugins.json
```

It lives in [`public/community/`](https://github.com/lemonys-001/Lemonit/tree/main/public/community).
To publish a plugin, open a pull request that adds your script under
`public/community/plugins/` and an entry to `plugins.json`. Anyone can host their
own registry too — the format is just JSON, and the app will load any HTTPS index
you point it at. There is no gatekeeper and no fee.

## Trust model (read this)

Plugins run **in the page**, like browser extensions. They are local-only unless
they request the `network` permission. The API object is gated by the permissions
declared in the manifest — a plugin that did not ask for `project:write` cannot
modify your project, and one without `network` cannot fetch anything.

- Only install plugins you trust.
- Every install shows the permissions and source first.
- Disabling a plugin unregisters all of its commands.
- Plugin code is limited to 512 KB and must be served over HTTPS.

## Writing a plugin

A plugin is a JavaScript file that defines `activate(api)`:

```js
// lower-third.js — license: CC0-1.0
function activate(api) {
  api.registerCommand({
    id: 'add',                       // becomes plugin.<your-id>.add
    title: 'Add lower third',
    category: 'Plugin: Lower Third',
    keywords: ['lower third', 'name'],
    run() {
      const id = api.addTextClip({ content: 'Your Name', size: 0.05, align: 'left' });
      api.editProject((p) => {
        const clip = p.tracks.flatMap(t => t.clips).find(c => c.id === id);
        if (clip) clip.keyframes.y = [{ t: 0, v: 0.84, ease: 'linear' }];
      }, 'Add lower third');
      api.toast('Lower third added', 'success');
    }
  });
  // Optional: return a cleanup function run on disable/uninstall.
  return () => {};
}
```

And a manifest (in the registry index, or a `manifest.json` next to the script):

```json
{
  "id": "com.example.lowerthird",
  "name": "Lower Third",
  "version": "1.0.0",
  "description": "Adds a styled lower third at the playhead.",
  "author": "You",
  "license": "CC0-1.0",
  "permissions": ["commands", "project:write", "toast"],
  "entry": "https://your-host/lower-third.js"
}
```

### Manifest fields

| Field | Required | Notes |
|---|---|---|
| `id` | ✅ | 2–64 chars: letters, digits, `.`, `_`, `-` |
| `name`, `version`, `description`, `author` | ✅ | `version` is semver |
| `license` | ✅ | Must be a free/open license (MIT, Apache-2.0, GPL-3.0-or-later, CC0-1.0, …) |
| `permissions` | ✅ | Array of the permissions below |
| `entry` | ✅ | HTTPS script URL, or `"inline"` |
| `homepage`, `minAppVersion` | — | Optional |

### Permissions

| Permission | Grants |
|---|---|
| `commands` | Register/run palette commands |
| `project:read` | Read the project JSON; subscribe to changes |
| `project:write` | Modify the project; add clips/tracks (with undo) |
| `toast` | Show notifications |
| `network` | Fetch HTTPS URLs |

### The `api` object

| Method | Permission | Description |
|---|---|---|
| `registerCommand(cmd)` | commands | Register a command; id is namespaced to `plugin.<id>.<name>` |
| `runCommand(id, args?)` | commands | Run any registered command |
| `getProject()` | project:read | Current project (read-only snapshot) |
| `onProjectChange(fn)` | project:read | Subscribe to project changes |
| `editProject(fn, label?)` | project:write | Mutate the project through undo history |
| `addTextClip(style, at?)` | project:write | Add a text clip (all fields filled safely) |
| `addClip(trackId, partial)` | project:write | Add a clip to a track |
| `addTrack(kind)` | project:write | Add a `video`/`overlay`/`text`/`audio` track |
| `toast(msg, kind?)` | toast | `info` / `success` / `error` |
| `fetch(url)` | network | HTTPS-only fetch |

Calling a method without its permission throws a `PermissionError`.

## Scripting without a plugin

For one-off automation you don't need a plugin at all — the same command registry
is exposed as `window.lemonit` (list/search/run commands, run recipes). See the
command palette's recipe runner. Plugins are for reusable, shareable extensions.

## Principles

Plugins must keep Lemonit free and local-first: no paywalls, no watermark, no
account requirement, no tracking. A plugin that needs a cloud service must make
it opt-in and self-hostable. Bundled plugin assets must be CC0/permissive.
