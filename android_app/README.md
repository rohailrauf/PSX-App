# PSX Trading Console — Android App (v3.0)

Standalone Capacitor Android app wrapping the v3.0 Trading Console (**PSX Equities**, **Crypto**, and **Commodities**) with native HTTP (`CapacitorHttp`) so PSX (`dps.psx.com.pk`), Binance, CoinGecko, and Yahoo Finance work directly on your phone without CORS blocks or a backend server.

---

## Option A: Build the `.apk` in the Cloud (Fastest — No Android Studio Needed)

A GitHub Actions workflow is already included at `.github/workflows/build-android-apk.yml`.

1. Push this repository (`d:\Downloads\psx_trading_console`) to GitHub.
2. Open your repo on GitHub → **Actions** tab → **Build Android APK** → **Run workflow**.
3. Wait ~2 minutes, then download the **`PSX-Trading-Console-v3.0-debug-apk`** artifact (`app-debug.apk`).
4. Send `app-debug.apk` to your Android phone and tap to install (enable *Install unknown apps* if prompted).

---

## Option B: Build Locally with Android Studio

If you have Android Studio installed on Windows:

1. Open `d:\Downloads\psx_trading_console\android_app\android` in **Android Studio**.
2. Wait for Gradle Sync to finish.
3. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
4. Find the compiled APK at:
   `android_app/android/app/build/outputs/apk/debug/app-debug.apk`

### Updating Web Assets After Editing `psx_extension/`

```powershell
Set-Location d:\Downloads\psx_trading_console\android_app
npm.cmd run sync:web
npm.cmd run cap:sync
```
