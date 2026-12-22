# Nurpii Mobile — Standalone AI Voice Assistant (Android APK & PWA)

Asisten suara pribadi bergaya HUD presisi yang berjalan **100% langsung di HP tanpa perlu laptop nyala**.

## Fitur Utama

- **100% Offline Lokal (Gratis, Tanpa Internet):** 20 tool bawaan langsung di HP — catat pengeluaran (`25rb`, `1,5jt`), timer mundur, pengingat jadwal, catatan, memori pribadi, kalkulator (`15% dari 250000`), *Daily Briefing*, draft WhatsApp, dan pencarian web.
- **Direct Cloud AI (Tanpa Server Laptop):** Panggil **Google Gemini**, **Groq**, **OpenRouter**, atau **DeepSeek / OpenAI-Compatible** langsung dari HP via `CapacitorHttp` (bebas CORS di Android APK). Cukup masukkan API key di menu **Pengaturan** untuk obrolan bebas & analisis foto **Kamera Vision**.
- **Notifikasi & Alarm Native Android:** Timer, pengingat, dan *Morning Briefing* harian dijadwalkan langsung lewat Android `LocalNotifications` (`allowWhileIdle: true` + suara chime kustom `nurpii_chime.wav`) sehingga tetap berbunyi walau aplikasi ditutup.
- **Living Audio-Reactive Core:** Inti HUD Canvas 2D dengan 6 state animasi (*siaga, mendengarkan, berpikir, berbicara, mengeksekusi, kendala*) yang bereaksi terhadap suara mikrofon, plus dukungan kata panggilan (*wake word* **"Nurpii"**).

## Download APK Android

Unduh rilis terbaru **`Nurpii.apk`** langsung dari halaman [GitHub Releases](https://github.com/NurvyyMelon/nurpii-mobile/releases/latest) dan install di HP Android kamu.

## Build & Uji Lokal

```bash
npm run generate:assets
npm run prepare:www
npm test
```

Build APK otomatis dijalankan oleh GitHub Actions ([`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml)) setiap kali ada push ke branch `main`.
