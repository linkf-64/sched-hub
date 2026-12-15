# Sched Hub

Sched Hub is a desktop app. It shows one schedule and one inbox for these sources:

| Source | What Sched Hub reads |
|---|---|
| Gmail | Unread email in your primary inbox. Job emails from Indeed, Seek and LinkedIn. |
| GitHub | Review requests, assigned issues and PRs, your open PRs, notifications. |
| Hugging Face | Your models, spaces and datasets, and open discussions on them. |
| YouTube | Your uploads, scheduled videos and streams, and recent comments. |
| Manual | Events and job applications that you add yourself. |
| Plugins | Any other source. Example plugins for RSS feeds and iCal calendars are included. |

Sched Hub also has these functions:

- A job tracker. It finds your applications in your email and shows their status.
- Reminders. The app shows a desktop notification before a dated item starts.
- Progress reports for 7 and 30 days.
- A week grid: one row per source, one column per day, and a "To do" row for undated urgent items.
- Quick add: type an event, then pick a date from a search box ("tomorrow 3pm", "fri", "20 dec"). The app never asks you to type dd/mm/yyyy.
- **Notes**: write notes in the app. You can link any note to your Obsidian vault, and the app keeps both copies the same.
- Optional export to an Obsidian vault.
- **Ask Claude**: an optional chat in the app. Claude reads your schedule, inbox and jobs, and answers questions about them.
- **Source plugins**: add a new source with one JavaScript file.
- An optional Claude Code plugin. Claude Code can then read your schedule.

## Privacy

- All data stays on your computer. Sched Hub has no server and no telemetry.
- Exception: when you use **Ask Claude**, the app sends your question, and the items that Claude asks for, to the Anthropic API.
- Sched Hub only reads. It does not send email, post or change data on any service.
- You use your own tokens and your own Google OAuth client. The repository holds no keys.
- The app encrypts tokens with your system keyring when a keyring is available.
- The app keeps its data in your user data folder, not in this folder:
  - Linux: `~/.config/sched-hub/`
  - Windows: `%APPDATA%\sched-hub\`
  - macOS: `~/Library/Application Support/sched-hub/`

## Install

### From source (all platforms)

You need Node.js 20 or newer.

1. Clone the repository.

   ```bash
   git clone https://github.com/linkf-64/sched-hub.git
   ```

2. Go into the folder and install the dependencies.

   ```bash
   cd sched-hub && npm install
   ```

3. Start the app.

   ```bash
   npm start
   ```

4. Optional, Linux only: add Sched Hub to your app menu.

   ```bash
   sh scripts/install-desktop.sh
   ```

### Build an installer

Run one of these commands. The installer goes into the `dist/` folder.

| Platform | Command | Output |
|---|---|---|
| Linux | `npm run dist:linux` | AppImage |
| Debian, Ubuntu | `npm run dist:deb` | .deb |
| Windows | `npm run dist:win` | NSIS installer |
| macOS | `npm run dist:mac` | DMG |

Build each installer on its own platform. The builds are not signed.

## Connect your accounts

Open **Settings** in the app. Fill in only the sources that you want. Use read-only access.

### GitHub

1. Make a fine-grained personal access token at <https://github.com/settings/tokens>.
2. Give it read access to issues and pull requests.
3. Paste the token in **Settings > GitHub**.

To see notifications, use a classic token with the `notifications` scope.

### Hugging Face

1. Make a token with the **Read** role at <https://huggingface.co/settings/tokens>.
2. Paste the token in **Settings > Hugging Face**.

You can also enter only a username. Then Sched Hub reads public data only.

### Gmail and YouTube (Google)

Each user makes a Google OAuth client. This keeps your access under your control.

1. Open <https://console.cloud.google.com/> and make a project.
2. Enable the **Gmail API** and the **YouTube Data API v3**.
3. Configure the OAuth consent screen. Set the user type to **External**.
4. Add your own Google account as a test user.
5. Make an OAuth client ID. Set the application type to **Desktop app**.
6. Paste the client ID and the client secret in **Settings > Google OAuth client and Gmail**. Click **Save and sync**.
7. Click **Connect Gmail**. Then click **Connect YouTube account** if you want it.

The app asks only for the `gmail.readonly` and `youtube.readonly` scopes.

For public YouTube data only, you can use an API key and a channel handle. Then you do not need Google sign-in.

### Obsidian (optional)

Choose your vault folder in **Settings**. Sched Hub writes notes only into `<vault>/Sched Hub/`.

## Notes and Obsidian

Open the **Notes** tab to write notes. The app saves each note while you type.

To use Obsidian, first choose your vault in **Settings > Obsidian**. Then you can:

- Click **Send to Obsidian** on a note. The app writes it to `<vault>/Sched Hub/Notes/<title>.md`.
- Click **Import from Obsidian** and search for any note in your vault.
- Turn on **Save new notes to Obsidian automatically**.

A linked note stays the same in both places. The app checks for changes every minute and when you go back to the app window.

- If you change a note in the app and in Obsidian at the same time, the app keeps both versions. The other version goes into a file named `<title> (conflict <date time>).md`.
- If you rename or move the file in Obsidian, the app follows it.
- If you delete the file in Obsidian, the app does not write it again. The note stays in the app, and the app shows "File not found".
- When you delete a note, you can also move its file to Obsidian's trash folder (`.trash`). The app never deletes vault files permanently.

## Ask Claude (optional)

The **Ask Claude** view is a chat with Claude inside the app. Claude can read your schedule, inbox and job applications with three read-only tools. Claude cannot send email or change any item.

1. Get an API key at <https://console.anthropic.com/>.
2. Paste the key in **Settings > Ask Claude (Anthropic API)**.
3. Choose a model. Claude Opus 5.5 gives the best answers. Sonnet 5.5 and Haiku 5.5 are faster and cost less.
4. Click **Save and sync**.
5. Open **Ask Claude** and type a question, for example "What is on this week?".

Each message is billed to your Anthropic account. The app sends nothing to Anthropic until you send a message.
The chat history stays in memory only. It is gone when you close the app or click **New chat**.

## Source plugins

A source plugin adds a new source to Sched Hub. A plugin is one JavaScript file in the plugins folder:

- Linux: `~/.config/sched-hub/plugins/`
- Windows: `%APPDATA%\sched-hub\plugins\`
- macOS: `~/Library/Application Support/sched-hub/plugins/`

> **Warning:** A plugin is a program. It runs with full access to your files and the network. Turn on only plugins from people you trust, and read the code first.

### Use a plugin

1. Open **Settings** and go to **Plugins**.
2. Click **Add example plugins**, or put a `.js` file in the plugins folder and click **Reload plugins**.
3. Read the plugin code.
4. Turn on the plugin. The app runs a plugin file only after you turn it on.
5. Fill in the plugin settings and click **Save and sync**.

The example plugins are in [`examples/plugins/`](examples/plugins):

| Plugin | What it shows | Settings |
|---|---|---|
| `rss.js` | New posts from up to 10 RSS or Atom feeds, in the Inbox. | Feed URLs, days to show |
| `ical.js` | Events from an iCal (`.ics`) link, in the Schedule. Works with Google Calendar, Outlook and Proton. Repeating events show only their first date. | iCal link (stored encrypted), days ahead |

### Write a plugin

A plugin file exports an object. Example:

```js
module.exports = {
  id: 'my-source',            // 2-32 characters: a-z, 0-9 and -
  name: 'My Source',          // shown in the app
  description: 'What it shows.',
  color: '#33aaff',           // optional, #hex only
  settings: [                 // optional, shown in Settings
    { key: 'token', label: 'API token', secret: true },  // secret: stored encrypted, never shown again
    { key: 'user', label: 'Username', placeholder: 'alice' },
  ],
  // config holds the settings values. helpers.fetch is the standard fetch().
  async sync(config, { fetch }) {
    if (!config.token) return { skipped: true };  // not set up yet
    return {
      items: [
        {
          id: 'unique-id',                    // unique inside this plugin
          title: 'Something to do',
          detail: 'One line of detail',
          url: 'https://example.com/item',    // optional, http(s) only
          when: '2026-12-20T10:00:00Z',       // optional: a date puts it in the Schedule
          priority: 1,                        // 0 low, 1 normal, 2 high
          updated: Date.now(),                // optional, for sorting
        },
      ],
    };
  },
};
```

Rules that the app applies:

- `sync()` must finish in 60 seconds.
- The app keeps up to 500 items for each plugin.
- The app removes `url` values that do not start with `http://` or `https://`.
- If `sync()` throws an error, the app shows the error message in **Settings > Plugins**.

## Claude Code plugin (optional)

The `plugin/` folder holds a Claude Code plugin. It has a read-only MCP server with three tools:

- `get_schedule`: dated items.
- `get_inbox`: undated items, highest priority first.
- `get_jobs`: job applications.

The server reads `snapshot.json` from the app data folder. That file holds no tokens.
Set `SCHED_HUB_SNAPSHOT` to use a different path.

To use the server in a Claude Code project, add this to the `.mcp.json` file of that project.
Replace the path with the full path to your copy of Sched Hub.

```json
{
  "mcpServers": {
    "sched-hub": {
      "command": "node",
      "args": ["/path/to/sched-hub/plugin/server/server.js"]
    }
  }
}
```

## Development

Run the tests:

```bash
npm test
```

## License

MIT. See [LICENSE](LICENSE).
