# VolunTrack for iPhone (personal build)

A small native app around the VolunTrack web app:

- Apple's own tab bar (Liquid Glass on iOS 26), which shrinks as you scroll.
- A Live Activity that counts down to your next booked shift on the Lock Screen and in the Dynamic Island.
- A reminder 2 hours before each shift. Tap it to start the countdown. It also starts by itself whenever you open the app within 2 hours of a shift.
- Home Screen widgets (small, medium) and Lock Screen widgets (rectangle, one line, circle) showing your next shift. They follow your theme, and tapping one opens My shifts.
- "Add to calendar" opens the iPhone's own New Event sheet.
- The home-screen icon follows your theme: Light, Dark or Departures.

New-shift alerts still come from the VolunTrack web app on your Home Screen. A free app can't receive server push, so keep the web app installed too.

## First install

1. Install **Xcode** from the Mac App Store and open it once.
2. In Terminal: `bash ~/Desktop/volunteer-app/ios/setup.sh`
   This installs XcodeGen (if needed), builds `VolunTrack.xcodeproj` and opens it.
3. In Xcode, click **VolunTrack** at the top of the file list → **Signing & Capabilities**.
   For **both** targets (`VolunTrack` and `VolunTrackWidget`), set **Team** to your Apple ID ("Personal Team").
   If Xcode says the bundle ID is taken, change `com.kapilesh` to something unique in `project.yml` and run `setup.sh` again.
   If Xcode complains about **App Groups**, tell Claude (there's a fallback for the widgets).
4. Plug in your iPhone. On the phone, turn on **Settings → Privacy & Security → Developer Mode** (it restarts).
5. In Xcode, pick your iPhone at the top and press **Run** (▶).
6. The first time, the phone says the developer isn't trusted: **Settings → General → VPN & Device Management → your Apple ID → Trust**. Then open VolunTrack.

## Adding the widgets

- Home Screen: press and hold an empty spot → **Edit** → **Add Widget** → VolunTrack.
- Lock Screen: press and hold the Lock Screen → **Customize** → Lock Screen → tap the widget area → VolunTrack.

Widgets show what the app last saw, so open VolunTrack after you book a shift. They move on to the next shift by themselves when one ends.

## Every 7 days

Apps signed with a free Apple ID stop opening after 7 days. Plug in your phone, open the project in Xcode and press Run again. Your sign-in and settings stay.

## If something breaks

Copy the red error from Xcode and send it to Claude.
