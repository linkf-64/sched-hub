# Sched Hub

Sched Hub is a desktop app. It shows one schedule and one inbox for these sources:

| Source | What Sched Hub reads |
|---|---|
| Gmail | Unread email in your primary inbox. Job emails from Indeed, Seek and LinkedIn. |
| GitHub | Review requests, assigned issues and PRs, your open PRs, notifications. |
| Hugging Face | Your models, spaces and datasets, and open discussions on them. |
| YouTube | Your uploads, scheduled videos and streams, and recent comments. |
| Manual | Events and job applications that you add yourself. |

Sched Hub also has these functions:

- A job tracker. It finds your applications in your email and shows their status.
- Reminders. The app shows a desktop notification before a dated item starts.
- Progress reports for 7 and 30 days.
- Optional export to an Obsidian vault.
- An optional Claude Code plugin. Claude can then read your schedule.

## Privacy

- All data stays on your computer. Sched Hub has no server and no telemetry.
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
