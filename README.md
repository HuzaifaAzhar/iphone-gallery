# iOS Backup Gallery Viewer

Browse the photo library from an iPhone backup as a Windows app, or from a phone through a self-hosted web version. It reads Apple's own database, so albums, people, memories, places, edits and Live Photos come across. **The backup is never written to.**

![The library in the Windows app](docs/desktop.png)

![The web version on a phone](docs/phone.png)

*The pictures are drawn by the test suite. No real photos are in this repository.*

## What you need

A copy of the phone's `Media` folder, with `DCIM` and `PhotoData` (including `PhotoData/Photos.sqlite`) inside. The app reads that folder as it is; it does not extract or decrypt an iTunes or Finder backup for you.

It was built against an iOS 17 library. It looks up the database layout at run time to cope with other versions, but those are untested. Reports are welcome.

## Features

- Years, months, days and everything, with a timeline down the side that shows how busy each month was
- Search for scenes, words in photos, people, places, dates and apps, using the index the phone already made
- Albums, memories, people and pets, a map, on this day, media types, duplicates, hidden and recently deleted
- Viewer with zoom, Live Photos, original and edited versions, video speed, details and slideshows
- Favorites, albums and names of your own, kept apart from the backup
- Export as original, edited or JPEG

## Windows app

Download the installer from [Releases](https://github.com/HuzaifaAzhar/iphone-gallery/releases/latest). It isn't code-signed, so Windows SmartScreen may ask you to confirm. On first start the app looks for a `Media` folder near itself, then asks.

To build it yourself you need [Node.js](https://nodejs.org) 22.18 or later.

```bash
npm install
npm start         # build and run
npm run dist      # make an installer in release/
```

Pushing a tag such as `v1.0.1` that matches the version in `package.json` makes GitHub Actions test the code and publish a release.

## Web version

```bash
cp docker-compose.example.yml docker-compose.yml   # then set the path to your Media folder
docker compose up -d --build
```

Open the site, enter the code from `data/setup-code.txt` and choose a password. To reset a forgotten password, delete `data/auth.json` and restart the container.

| Mount | Purpose |
| --- | --- |
| `/library` | The `Media` folder, read-only |
| `/data` | Password hash and sign-in sessions |
| `/cache` | Thumbnails and converted videos; safe to delete |
| `/shared` | Favorites, albums and names. Point it at `%APPDATA%\iPhone Gallery\libraries\<id>\shared` to share them with the Windows app |

The container runs as uid 1000, so on Linux `data` and `shared` must be writable by that user. **Use HTTPS** for anything but localhost: the sign-in cookie isn't sent otherwise. If the site is reachable from the internet, a second login in your reverse proxy is a good idea.

## What works with which files

| Type | Windows app | Browser |
| --- | --- | --- |
| JPEG, PNG, GIF, WebP, AVIF | Shown as they are | Same |
| HEIC | Decoded by the app, full size, colour profile kept | Sent as JPEG |
| RAW (DNG) | The full-size preview inside the file | Same |
| TIFF | Converted | Same |
| MP4, MOV (H.264, HEVC) | Played directly | Played directly, or as an H.264 copy if the browser can't |

## How it works

- `src/main/library.worker.ts` reads `Photos.sqlite` with SQLite's `immutable` flag, so not even lock files appear beside it. If the backup has an unmerged write-ahead log, it works on a private copy.
- `src/main/ithmb.ts` decodes Apple's pre-made thumbnails (`3324.ithmb`: 124×124 ASTC, one record per photo), which is why the grid fills at once. Sharper thumbnails follow and are cached.
- `src/main/image.worker.ts` handles HEIC and RAW. Small HEIC thumbnails come from the preview embedded in the file.
- Search uses the phone's own index (`psi.sqlite`): scenes, words in photos, businesses, holidays.
- `src/main/core.ts` is shared by the Windows app (`main.ts`) and the web server (`src/server/server.ts`).
- The base map is drawn from bundled outlines. Street maps are off until switched on, and then load from openstreetmap.org.
- Hidden photos stay in the background process until unlocked, and every file request is checked.

## Tests

`npm run build && npm test`. They run on an invented library made by `test/fixture.mjs`, never on real photos. Set `GALLERY_LIBRARY` to pin the app to a test library and switch off the search for a nearby backup.

## License

MIT. Not affiliated with Apple. iPhone and Live Photos are trademarks of Apple Inc.
