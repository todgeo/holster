# Holster privacy policy

Holster works without an account. It has no analytics, advertising, remote backup or developer-operated data service. Holster does not send your browsing records, cookies or settings to its maintainers. It does process browsing activity on your device.

## What stays in your browser

- **Time & Focus** tracks active browsing by default. Site identifiers, visit counts, time, focus sessions, categories and limits are stored locally. Rules can use page URLs. Turn tracking off in Time & Focus to stop new activity records. Pausing page tools on a site leaves tracking running.
- **Page tools** inspect and change pages, media or styles where enabled. Settings, site names, exclusions, custom CSS and video preferences can persist in extension storage.
- **Tab Cleaner** on Chrome can close or unload tabs once you switch it on. Before that it checks inside the page whether you typed text there; only yes or no leaves the page, and nothing is stored. The close option keeps up to 50 entries with titles, URLs and timestamps for reopening.
- **Redirect Tracer** can see full URLs, including query strings. Chains are held for the browser session and removed when their tab closes.
- **Cookie Editor** reads and changes cookies for the selected site when you use it. Changes affect the browser's real cookie store and can sign you out.
- **Diagnostics** keeps a limited list of recent errors in memory and redacts URLs. Review any information before sharing it.

## Why these permissions appear

| Access | What it enables | Editions |
| --- | --- | --- |
| HTTP and HTTPS sites, scripting | Apply site tools, measure time and show limit overlays across sites | All |
| Tabs and web navigation | Identify the active site, follow navigation and apply tools to open pages | All |
| Storage and alarms | Remember preferences, track time and schedule reminders or tab cleanup | All |
| Notifications | Show tracker reminders | Optional on all, availability varies in Safari |
| Tab groups | Use group information in Time & Focus | Optional on Chrome, Firefox and Zen |
| Favicons | Show site icons for recently closed tabs | Chrome |
| Cookies | Read and edit site cookies, including sign-in cookies | Optional on Chrome and Safari, required on Firefox and Zen |
| Web requests | Observe redirects | Optional on Chrome, required on Firefox and Zen |
| Content settings | Change JavaScript settings per site | Optional on Chrome |
| Declarative network requests with host access | Apply a JavaScript blocking rule to a site | Safari, Firefox and Zen |

You can restrict website access using your browser's extension controls. Some tools and time limits may stop working on restricted sites. Chrome asks for cookie, redirect and JavaScript permissions when you first use those tools.

## Private windows and network activity

Firefox and Zen disallow private windows. In Safari leave **Allow in Private Browsing** off. Safari may ignore the manifest restriction, and Holster does not support private use there. Chrome requires you to allow Incognito access. If enabled, page tools can run there and the cookie editor can access the private cookie store. Time & Focus, Tab Cleaner and Redirect Tracer skip private tabs. Popup settings are read-only there.

Holster blocks network connections from its extension pages with `connect-src 'none'`. Websites still make their own requests. Following a link, applying your own CSS or interacting with a consent banner can cause activity on the site. Your browser may contact its update provider independently.

## Export and removal

Settings backups can include site names and CSS. Tracker exports are separate and can reveal browsing activity. **Cookie exports can grant access to accounts.** Keep these files private and delete them when no longer needed. Clipboard copies and exported files live outside extension storage.

Use the tracker dashboard to manage records. Pausing tracking preserves earlier records. Remove Holster through the browser to clear extension storage, and remove any exported files separately. Removing the extension cannot undo cookie edits or actions taken on websites.

For a privacy question, open a GitHub issue without personal details. Use private security reporting for sensitive issues.
