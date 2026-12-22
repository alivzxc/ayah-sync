# Chrome Web Store listing: copy and paste

## Store listing tab

**Name:** Ayah Sync (comes from the zip)

**Category:** Education · **Language:** English (UK)

**Description:**

Follow Quran recitation videos word by word, with the meaning in your language.

Open a recitation on YouTube, press Sync, and a small card shows the ayah being recited. Each Arabic word lights up as the reciter says it, with the translation underneath.

WHAT YOU GET
• Word-by-word highlighting that follows the video, even when you pause or rewind
• Translations in English, Urdu, Indonesian, Bengali, Turkish and French
• Uthmani or IndoPak script, in the size you like
• Previous, next and repeat ayah, plus volume and speed on the card
• A progress line you can click to jump to any ayah
• A floating window that stays on top of your other tabs and apps

PRIVATE
The recitation is recognised on your own computer. Audio is never recorded or sent anywhere. No account, no ads, no analytics.

GOOD TO KNOW
• Keep the video playing at normal speed while it syncs. Many popular recitations are already synced and start straight away.
• The recognition is automatic and can make mistakes, especially when a reciter repeats part of an ayah or the sound is unclear. Please use a mushaf for memorising and checking.
• It works best on YouTube. Some other sites don't allow it.

Ayah Sync is free. If it helps you, you can support it as Sadaqah Jariyah at ko-fi.com/alivzxc.

Credits: recitation recognition by Tilawa. Quran text from Tanzil (tanzil.net) and Al-Quran Cloud. Translations: Saheeh International, Fateh Muhammad Jalandhry, the Indonesian Ministry of Religious Affairs, Muhiuddin Khan, Diyanet İşleri and Muhammad Hamidullah.

**Pictures**
- Store icon: `icons/icon128.png`
- Screenshots, in order: `store/screens/01` to `04`
- Small promo tile: `store/promo/small-440x280.png`
- Marquee tile: `store/promo/marquee-1400x560.png`

**Homepage URL:** https://github.com/alivzxc/ayah-sync
**Support URL:** https://github.com/alivzxc/ayah-sync/issues

## Privacy tab

**Single purpose:**
Shows the Quran verse being recited in the video you are watching, highlighted word by word, with its translation.

**Why each permission is needed**
- **activeTab:** When the user presses Sync, reads the current tab's address and title to identify the video, and shows the verse card on that page.
- **scripting:** Adds the verse card to the current tab after the user presses Sync, on sites other than YouTube or on tabs opened before the extension was installed.
- **offscreen:** Runs the on-device speech recogniser (WebAssembly) in the background while the video plays. A service worker cannot do this.
- **storage:** Saves the user's settings, such as language, script and text size.
- **Host permission (alivzxc--ayah-sync-api.us-east.modal.run and youtube.com):** The modal.run address is the extension's own server. It receives a YouTube video ID and returns saved verse timings. The YouTube content script draws the verse card and reads the video's playback position and sound.

**Remote code:** No, I am not using remote code.
(The recogniser, its model and the WebAssembly runtime are all inside the zip.)

**Data usage:** tick **Web history** only. The extension sends the ID of the YouTube video when the user presses Sync. Then tick all three certifications.

**Privacy policy URL:** https://github.com/alivzxc/ayah-sync/blob/main/PRIVACY.md

## Test instructions tab

No login is needed.
1. Open any Quran recitation on YouTube and let it play at normal speed with sound on.
2. Click the Ayah Sync icon, then "Sync verses to this video". A card appears on the page. Popular videos start at once; others show the first verse after roughly 15 to 30 seconds.
3. Words light up as they are recited. The sliders button on the card opens Settings.

## Distribution tab

Free, Public, all regions.
