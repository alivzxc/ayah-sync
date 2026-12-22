# Ayah Sync

Follow any Quran recitation video word by word, with the translation underneath.

> **Ayah Sync is moving to the Chrome Web Store.** Installing by hand from GitHub
> is paused. The store link will be added here as soon as the listing is approved.
> If you have an older copy, remove it when you switch, so that two don't run at once.

![Each word lights up as it is recited](store/screens/01-every-word.png)

- Each Arabic word lights up as it is recited, even after pausing or jumping
- Previous, repeat and next ayah, or click the stripes to jump to any ayah
- Uthmani or IndoPak script
- Translations: English, Urdu, Indonesian, Bengali, Turkish and French
- Volume, speed and settings on the card
- A floating window that stays on top of other tabs and apps

## How it works

1. You press Sync. On YouTube, Ayah Sync checks whether the video has been synced
   before. If it has, the verses appear straight away.
2. If not, it listens on your own computer while the video plays.
3. [Tilawa](https://www.npmjs.com/package/@tilawa/core), a model made for Quran
   recitation, matches what it hears to the text of the Quran.
4. Every word gets a time, so the card stays in step when you pause or rewind.

The sound of your videos never leaves your computer. See [PRIVACY.md](PRIVACY.md).

## Known limits

- It can make mistakes, mostly when a reciter repeats part of an ayah. Please check
  with a mushaf.
- While a new video is being synced, keep it playing at normal speed.
- **Keep on top + Adblock Plus:** on YouTube, Adblock Plus closes the floating
  window as soon as it opens. Pause it on YouTube to use keep on top.
- IndoPak pause marks are not shown.

## Problems and ideas

[Open an issue](../../issues). It helps to include a link to the video.

## For developers

```bash
npm install
npm run build          # extension -> dist/
npm run build:store    # Chrome Web Store version -> dist-store/ and release/
```

`server/` is the older helper program and `cloud/` the server that keeps the library
of synced videos. `harness/` runs the built extension in an ordinary tab for testing.

## Credits

- Quran text and translations: [Al-Quran Cloud](https://alquran.cloud) and
  [quran.com](https://quran.com). Translators: Saheeh International (English),
  Fateh Muhammad Jalandhry (Urdu), Indonesian Ministry of Religious Affairs,
  Muhiuddin Khan (Bengali), Diyanet İşleri (Turkish), Muhammad Hamidullah
  (French). These texts belong to their publishers and are not covered by this
  project's licence.
- Recitation recognition: Tilawa (MIT licence).
- Fonts: Amiri Quran, Noto Naskh Arabic, Figtree, Gochi Hand, Gulzar and Atma
  (SIL Open Font License).

## Support

Ayah Sync is free. If it helps you, you can support the work at
[ko-fi.com/alivzxc](https://ko-fi.com/alivzxc).

## Licence

The code is released under the [MIT licence](LICENSE).
