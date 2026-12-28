# Assignment Manager

A small app that runs on your own computer and pulls your assignments from **Canvas** and any other **calendar feeds** into one place:

- **Week view**: a Monday–Sunday grid of everything due, color-coded by course.
- **List view**: overdue, this week, later, and no due date.
- **Time tracking**: log the time you spend on each assignment or studying. See your weekly hours and your average per week for each course, and copy a report at the end of the semester.
- **Semesters**: name each semester and its dates. Your logged time is kept forever, so you can look back at any semester and compare them side by side.
- Check items off, add notes, hide items that aren't real assignments, and add your own assignments.
- Themes (light, dark, navy, or your own colors), and an app icon that matches your theme.

Everything stays on your computer. The app only talks to Canvas and the calendar feeds you add, and nobody else can open it.

## What you need

- **Windows 10/11, macOS, or Linux.** Each gets a desktop shortcut with an icon that matches your theme. If a shortcut ever doesn't work, one command opens the app instead (`npm start`).
- **Node.js 18 or newer.** Nothing else; the app has no other dependencies to install.
- **Git**, to download the app and get updates. You can also download it as a ZIP instead.
- A **Canvas** account (any school that uses Canvas), and/or calendar feed links for your courses.

## 1. Install Node.js

Check whether you already have it. Open a terminal (PowerShell on Windows, Terminal on macOS) and run:

```
node --version
```

If it prints `v18` or higher, skip to the next step. Otherwise, install the **LTS** version from [nodejs.org](https://nodejs.org), or:

- Windows: `winget install OpenJS.NodeJS.LTS`
- macOS with Homebrew: `brew install node`
- Linux: your package manager's `nodejs` package (check that it's version 18 or newer), or [nvm](https://github.com/nvm-sh/nvm)

Close and reopen the terminal after installing so `node` is found.

## 2. Download the app

```
cd ~/Documents
git clone https://github.com/dixond01/assignment-manager.git
```

This makes an `assignment-manager` folder in your Documents. You can put it anywhere, but don't move it after step 3 (the shortcut points to it). If you do move it, run the setup again.

No Git? On the GitHub page, click **Code → Download ZIP** and unzip it where you want it.

## 3. Create the shortcut

Setup creates the shortcut and opens the app in your browser. Drawing the icon can take up to half a minute.

- **Windows:** in the `assignment-manager` folder, double-click **`setup.cmd`**. It puts an **Assignment Manager** shortcut on your Desktop. To pin it to the taskbar, right-click the shortcut → **Show more options → Pin to taskbar**.
- **macOS:** in the `assignment-manager` folder, double-click **`setup.command`**. It creates **Assignment Manager** in your Applications folder (in your home folder; find it with Spotlight) and a link to it on your Desktop. To keep it in the Dock, drag it there. If macOS says the file can't be opened, run `npm run setup` in Terminal from the `assignment-manager` folder instead.
- **Linux:** in a terminal, in the `assignment-manager` folder, run `npm run setup`. It adds **Assignment Manager** to your app menu and puts a launcher on your Desktop. If your desktop shows the launcher as untrusted, right-click it → **Allow Launching**.

From now on, open the app from the shortcut. There's no window to manage: the app runs in the background and stops by itself about a minute after you close its last browser tab.

**Without a shortcut:** in a terminal, in the `assignment-manager` folder, run

```
npm start
```

It starts the app (or finds it already running) and opens it in your browser, then returns. Run setup again if you reinstall Node, since the shortcut remembers where Node was installed.

## 4. Connect your classes

The first time it opens, the app has no data. Click **⚙ Settings** and fill in:

### Canvas

- **Canvas URL**: your school's Canvas address, for example `https://yourschool.instructure.com`. It's the start of the address you see when you're signed in to Canvas.
- **API token** (recommended): in Canvas, go to **Account → Settings**, scroll to **Approved Integrations**, and click **+ New Access Token**. Give it a name such as "Assignment Manager", leave the expiration blank (or pick the end of the semester), and copy the token into Settings. With a token, the app shows which assignments are submitted, graded, missing, or late, and it also lists assignments with no due date.
- **Calendar feed URL** (if you'd rather not use a token, or your school doesn't allow tokens): in Canvas, open **Calendar** and click **Calendar Feed** at the bottom right. Copy the link. The feed only has dated items and no submission status.

### Other calendar feeds

Paste any other calendar subscription links (`.ics` or `webcal://`), one per line: for example, course schedules from another learning system your school uses, or a class calendar your instructor shares. Each event becomes an assignment due at the event's end.

The course name comes from the event title when it ends in brackets (`Homework 3 [MATH 213]`), otherwise from the feed's category or calendar name. You can rename courses afterward (see below).

### Semesters

Under **Semesters**, click **Add a semester…** and enter its **Start** and **End** dates and a **Name** (one like "Fall 2026" is suggested from the dates). Only assignments due in the current semester (or a later one you've already added) are shown, and weekly time averages count from its start. Without a semester, everything is shown and time averages are turned off. See [Semesters](#semesters-1) for more.

Click **Save & sync**. Your assignments appear in a few seconds, and a message says how many came from Canvas and from your calendars.

### Course names and colors

After the first sync, your courses appear in Settings under **Course names**. You can give each one a shorter name (for example `CS 235` instead of `CS 235-001: Data Structures`) and pick its color. Giving two courses the same name merges them, which is handy when Canvas and a calendar feed list the same class differently. When only names or colors changed, the button just says **Save** and nothing is synced.

## Using it

- **Week / List / Time** at the top switch views. In the Week view, use the ‹ › buttons above the grid (or the arrow keys) to change weeks. Sunday is hidden when nothing is due that day.
- Click an assignment's title for details, notes, the link to where it came from, and **Hide** (for calendar entries that aren't assignments, such as class meetings). Each card also has a small Hide button (an eye with a slash) next to ⏱: always shown on Overdue cards, on hover or focus elsewhere. The message after hiding has an **Undo**.
- **+ Add** adds your own assignment. One without a due date is listed under **List › No due date**.
- **Hide overdue** hides past-due items you're not going to do. They come back if the due date changes.
- **Hidden** lists everything hidden, in two groups: **Hidden overdue** (from Hide overdue) and **Hidden by you** (from Hide). Restore items one at a time, by group, or all at once; a message confirms what came back. **Show hidden** shows them in the views too, each with an **Unhide** button. Hidden items don't count toward **Overdue**.
- **Keyboard:** the first Tab stop is a **Skip to assignments** link that jumps past the toolbar. ↑ ↓ move between assignments (← → between days in the Week view), Home / End jump to the first or last, and Tab / Shift+Tab reach a focused card's checkbox, ⏱ and Hide; Escape goes back to the toolbar. The ⓘ buttons explain things like this without crowding the screen.
- **Dates:** on a date field, ↑ ↓ change the date by a day. Start typing and the field itself becomes a text box: it takes `Oct 13`, `October 13, 2026`, `13 Oct`, `10/13`, `10/13/26`, `2026-10-13`, a weekday (`mon`, `tuesday`), `today`, `yesterday`, or `tomorrow`. Enter, Tab, or clicking away applies it; if it can't be read, your text stays with a short message until you fix it (Escape cancels). Enter, Space, or a click opens the calendar.
- **Sync** checks Canvas and your calendar feeds now; hover over it to see when each last synced. The app also syncs on its own when you open it if the last sync is more than an hour old.

### Time tracking

- **Time on an assignment:** hover over a card and click its ⏱ button. Pick +15m, +30m, +1h, or +2h, or type hours and minutes, then press Enter. Check **Mark as done** to check the assignment off in the same step. Checking an assignment off by itself never asks about time.
- **Other study time:** open the **Time** tab and click **+ Log time**.
- The **Time** tab shows each course's average hours per week, this week's hours, and the total, plus a week-by-week table. Click a week to see and edit its entries.
- Averages count only finished Monday–Sunday weeks since your semester start; the current week counts once it ends.
- Empty weeks before a course's first logged week and after its last are skipped, so starting mid-semester or a term-only course doesn't pull the average down. Empty weeks in between count as zero.
- Each average shows how many weeks it covers. In the table, **0** means an empty week counts and **—** means it's skipped.
- Click a class's cell in the week-by-week table to type that week's new total. A higher total opens **Log time** with the difference filled in, as "Manually Entered Time" for the week; typing 0 into a skipped week makes it count. To lower a week, delete entries in its list (**View entries** jumps there). A small dot in a cell's corner marks weeks you set to count or skip by hand (here or in Edit weeks).
- **Edit weeks** lets you change many weeks at once: type hours into any cell (Enter, Tab, or clicking away applies it; typing into a skipped week makes it count), and switch 0 h weeks between **Counts** and **Skipped** (or use **Count all** / **Skip all** for a whole week). The table is a single Tab stop: arrow keys move between cells (a short key hint shows under the toolbar), Enter moves down, Tab goes to **Done**, and Ctrl+Enter (⌘+Enter on a Mac) reviews. Nothing is saved until you click **Done** and confirm the summary; **Cancel** throws the changes away.
- With many classes, the table scrolls sideways (‹ › buttons appear when more classes are off to a side); the Week column stays in place.
- **Log time** has an optional **Title** for study time that isn't tied to an assignment.
- **Copy report** copies each course's weekly average as plain text.

### Semesters

- A semester is just a name and dates. All your logged time stays in one log, and each semester shows the time logged in its weeks. Nothing is moved or deleted when a semester ends.
- Add the next semester whenever you like: from the semester menu at the top of the **Time** tab (**Add a semester…**), from Settings, or with the **Add next semester** button that appears once the current one is over. It becomes the current semester on its start date. Semesters can't share a week.
- Only the current semester's assignments (and upcoming ones') are shown. A past semester's assignments aren't kept, even if a calendar still sends them, but the names of the ones you logged time for are.
- Pick any semester from the menu, or page into its weeks with ‹ ›, to see its averages, week-by-week table, and entries. Every semester can be edited the same way: log time, edit or delete entries, and use **Edit weeks**. The pager names the semester each week belongs to.
- **Edit semester** renames a semester or changes its dates. Before you save, it shows what will change: weeks that leave the semester (their time stays in your log, it just stops counting toward that semester), weeks that join it (empty or with time already logged), and the new average per week, overall and for each class whose average changes. **Delete semester** removes only the name and dates; the time stays.
- Classes from past semesters are listed in Settings under **Past classes**, so you can still rename them or change their colors.
- **Compare semesters**, at the bottom of the Time tab, lists every semester with its weeks, classes, total hours, weekly average, and busiest week. Click a row to open that semester.

### Themes

Click 🎨 to switch themes: **System** (follows your computer's light or dark mode), **Light**, **Dark**, or **Navy**. **New theme** or **Duplicate** lets you pick your own six colors. The desktop shortcut's icon changes to match within a few seconds (macOS may need a moment longer to refresh it).

## Updating

```
cd ~/Documents/assignment-manager
git pull
```

Then close the app's tab, wait a minute, and open it again. Your settings and data are not touched by updates.

## Your data and privacy

- Everything is stored in the app's folder:
  - `config.json`: your Canvas URL, **API token**, feed links, semesters, course names and colors, and themes.
  - `data/`: your checkmarks, notes, hidden items, your own assignments, logged time, and a cache of what was synced.
- Both are in `.gitignore`, so Git never uploads them. **Don't share `config.json`**: the token gives access to your Canvas account, and feed links are usually private.
- The app only accepts connections from your own computer (`127.0.0.1`), so no one else on your network can open it.
- To back up your data, copy `config.json` and the `data` folder. To remove the app, delete the folder and the shortcut (Windows: the Desktop shortcut; macOS: **Assignment Manager** in your home folder's Applications and its Desktop link; Linux: `~/.local/share/applications/assignment-manager.desktop` and the Desktop launcher), and delete the token in Canvas (**Account → Settings → Approved Integrations**).

## Troubleshooting

- **No assignments show up.** Check your semesters in Settings: only assignments due in the current semester (or a later one) are shown. Then click **Sync**.
- **"Set your Canvas URL in Settings."** You added a token but no Canvas URL. Add your school's Canvas address.
- **"Canvas rejected the token (401)."** The token expired or was deleted. Make a new one in Canvas and paste it into Settings.
- **A red sync error under the toolbar.** That source couldn't be reached. The app keeps showing what it last synced, and you can try **Sync** again later.
- **"The app has stopped."** You closed the app's last tab, so it shut down. Open it again from the shortcut; the old tab reconnects by itself.
- **Port 3456 is already used by another program.** Start the app on another port: `PORT=3460 npm start` on macOS/Linux, or `set PORT=3460` and then `npm start` in a Windows Command Prompt.
- **The shortcut does nothing.** Run `npm start` from the `assignment-manager` folder: it shows what went wrong. If you moved the folder or reinstalled Node, run the setup again. Server errors are logged in `data/server-error.log`.

## How it works

- `server.js`: a Node server with no dependencies. It fetches Canvas (API or calendar feed) and your other calendar feeds, caches them in `data/cache.json`, and stores your changes in `data/state.json`.
- `public/`: the web page (plain HTML, CSS, and JavaScript; no build step). `theme-core.js` (theme colors) and `icon-core.js` (icon drawing) are shared with the server.
- `lib/icon-file.js`: writes the icon as PNG and Windows `.ico`.
- `tools/setup.js` (`npm run setup`, `setup.cmd`, `setup.command`): creates the shortcut for your OS, then opens the app.
- `tools/launch.js` (`npm start`, the macOS and Linux shortcuts): starts the server in the background if it isn't running, then opens the app in your browser. `npm run dev` runs the server in the foreground instead, for debugging.
- `tools/shortcut.js`: the macOS app bundle and Linux launchers, and their themed icons.
- `tools/launch.ps1` and `tools/update_shortcut.ps1`: the Windows equivalents. The Windows shortcut runs `launch.ps1` through `conhost.exe --headless`, so no window appears. `start.cmd` opens the app on Windows.
- The server redraws the shortcut's icon when you change themes.
- `tools/make_icon.js`: redraws the default icon in `public/` (`node tools/make_icon.js [themeId]`).
- `CLAUDE.md`: notes for working on the code with [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE)
