# Daily problem

One Codeforces problem a day, chosen for the areas you most need to improve.

Problems come from the public [Codeforces API](https://codeforces.com/apiHelp). This project is not
affiliated with Codeforces.

**Use it online:** https://lunar5395.github.io/cp-practice/ runs entirely in your browser, with no
account. Or run it on your own computer, with accounts:

```
npm start        # then open http://localhost:4321
npm test
```

Needs Node 20.12 or later and has no dependencies. Settings can go in a `.env` file (see `.env.example`). Use `PORT=5000 npm start` for another port.

## How it works

1. **Setup.** Enter your Codeforces handle, or choose a level. With a handle, your public
   submissions set a starting rating for each area, and problems you have solved are never assigned.
2. **Each day** you get one problem. You solve and submit it on Codeforces, then log how it went.
   You can swap a problem you already know once a day.
3. **Your ratings** in 7 areas move with each result: dynamic programming, strings, graphs, math,
   geometry, data structures and misc. Each Codeforces tag counts towards one of them (see
   `src/skills.js`). In Settings you choose how often each area comes up.

### Ratings (`src/rating.js`)

Each area has a Glicko-style rating on the Codeforces difficulty scale, plus an uncertainty that
shrinks with results and grows with time away. A problem counts as a match against its difficulty:

| Result | Score |
|---|---|
| Solved on my own | 1 |
| Solved with a hint | 0.6 |
| Read the editorial | 0.2 |
| Could not solve it | 0 |
| Did not try | no effect |

"Did not try" closes a day you started but gave up on without trying. It moves no rating, does not
count towards the streak.

The focus area moves fully, other areas the problem touches move half as much. Time spent is
recorded but does not affect the rating. Ratings are recalculated from the log each time, so you can
edit any past result.

Progress saved by an older version is converted when it is first opened, and a copy of the original
is kept beside it (`state-v1.json`, or the `state-v1` entry on the website). Older backups import too.

### Choosing the problem (`src/picker.js`)

Each day's area is drawn at random, with chances in proportion to the numbers (0 to 10) set for each
area in Settings. By default every area is 4 and Misc is 3, because Misc tags are on most problems
anyway. The draw depends only on the date, so past problems never change the chances: an area can
come up several days running. If the drawn area has no unsolved problem near your level, another is
drawn. The difficulty is your rating in that area, shifted by the Challenge setting.

## The website version

The GitHub Pages site is the same app with no server: it talks to Codeforces from your browser and
keeps your progress in the browser's storage (IndexedDB).

- There are no accounts: each browser is its own user.
- Progress stays in that browser. Clearing the site's data erases it, and it does not sync between
  devices. Use **Export backup** and **Import backup** in Settings to keep a copy or move it.
- A backup exported from the version on your computer imports into the website, and the other way.

`npm run build-site` builds it into `_site/`. The `Website` workflow builds and publishes it on every
push to `main`, once **Settings → Pages → Source** is set to **GitHub Actions** in the repository.

## Accounts

These apply to the version you run with `npm start`.


Everyone logs in with a username and password, and each account has its own problems, ratings and
history. The first account created on a server takes over any progress saved before accounts existed.

- You stay logged in on a device until you go 30 days without using the app there.
- Changing your password in Settings logs out your other devices.
- After 10 wrong passwords for one username, logging in to it pauses for 15 minutes.
- Forgotten password: on the computer running the app, run `npm run reset-password -- <username>`.

### Logging in with Google

This is off until you give the app its own Google credentials:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project.
2. Set up its OAuth consent screen (in newer versions this sits under "Google Auth Platform"): choose
   **External**, give the app a name and your email. While it is in testing mode, only the Google
   accounts you add as test users can log in, so add yours. Publishing it is the way to let anyone in.
3. Create an **OAuth client ID** of type **Web application**, with this authorized redirect URI:
   `http://localhost:4321/auth/google/callback`
4. Copy `.env.example` to `.env` and paste in the client ID and secret, then restart the app.

The terminal then says "Google sign-in is on". Open the app at exactly `http://localhost:4321`:
Google only returns people to the address you registered.

- **Continue with Google** on the login page logs in, or creates an account for someone new.
- To log in to an existing account with Google, log in as usual and choose **Connect Google
  account** in Settings. Accounts are matched by their Google account, never by email address.
- An account made with Google can set a password in Settings. It must have one before it can
  disconnect Google, so it always has a way in.
- If a Google sign-in fails, the page says so, and the terminal says why.

Google does not accept a private network address such as `192.168.1.5` as a redirect URI. To use
Google from other devices, serve the app at a real domain over HTTPS, register that callback URL, and
set `PUBLIC_URL` in `.env`.

### Letting other people use it

By default the app only answers on this computer. To let other devices on your network reach it:

```
HOST=0.0.0.0 npm start                   # anyone who can reach it can create an account
HOST=0.0.0.0 SIGNUPS=closed npm start    # only existing accounts can log in
```

On WSL, other devices may also need Windows to forward the port. Do not expose it to the internet
directly: it serves plain HTTP, so passwords would travel unencrypted. Put it behind an HTTPS reverse
proxy that sets `X-Forwarded-Proto: https`, and the login cookie is then marked secure.

## Your data

Everything is in the `data` folder: `users.json` (usernames, password hashes but never the
passwords, and connected Google account ids), `sessions.json`, and one folder per account under `users/` with its progress. Copy the
whole folder to back up or move it. The app only contacts codeforces.com, and sends it nothing but
Codeforces handles, and Google only for Google sign-in.
