# DandoEv Riders

The rider app for DandoEv bikes: charge and status, the map of swap stations,
battery swaps at the cabinet, lock and alarm, live speed, trips, service, road-hazard reports
and alerts. Flutter, iOS and Android.

The operations side (fleet, batteries, cabinets, road-report review, pricing) lives in the
existing admin dashboard (`../src`). This app only talks to the rider API, `/api/rider/*`.

## Run it

```bash
cd rider-app
flutter pub get
flutter run                       # sample data, no backend needed (USE_MOCK defaults to true)
```

Against a real backend:

```bash
flutter run --dart-define=USE_MOCK=false --dart-define=API_BASE_URL=https://api.dandoev.com
```

| `--dart-define` | Default | What it does |
|---|---|---|
| `API_BASE_URL` | `https://api.dandoev.com` | DandoEv backend |
| `USE_MOCK` | `true` | Serve sample data from `lib/core/network/mock_backend.dart` |
| `SUPPORT_PHONE` | placeholder | Number shown on help and error screens |

In sample mode any chassis number of 8+ characters works; the code `000000` shows the
"wrong code" error, anything else signs in.

## Keys and files you need to add

| What | Where |
|---|---|
| Google Maps key (Android) | `MAPS_API_KEY` env var, or `MAPS_API_KEY=…` in `android/local.properties` |
| Google Maps key (iOS) | `MAPS_API_KEY` build setting (Xcode → Runner → Build Settings → User-Defined) |
| Push notifications | Set up: rider alerts are pushed by the backend (`src/lib/ops/rider-push.ts`), FCM on Android and APNs on iPhone with the keys in Admin → Integrations → Push notifications. App side: `lib/core/push/` (settings from `google-services.json` / `GoogleService-Info.plist`). iOS App ID needs the Push Notifications capability. |

None of these go in git.

## Layout

```
lib/
  main.dart, app.dart          start-up, light/dark theme, router
  core/
    config/env.dart            --dart-define settings
    theme/                     DandoEv palette (light + dark), type scale, radii, motion
    network/                   Dio client (+ Idempotency-Key on writes), sample backend
    settings/                  this phone's choices: light/dark, hidden balance
    storage/                   session token (Keychain/Keystore), drafts (24 h)
    router/app_router.dart     go_router: sign-in redirects, Bike/Map/Trips/Alerts tabs
    utils/format.dart          ₦, Lagos time, "2 min ago"
    widgets/                   buttons, cards, status chip, battery meter, door grid, scanner
  features/
    auth/      1-3  chassis or phone number → phone code → "This is your bike"
    bike/      4    My bike (dashboard), bike information
    security/       lock/unlock, find, alarm, auto-lock, NFC cards, report stolen
    ride/           live speed, this ride, riding mode
    plan/           what to pay next, progress, every payment; pays from the wallet
    emergency/      call 112, send for help, emergency contact, "Are you OK?" after a fall
    service/        service due, condition, booking, history, the rider's own check
    map/       5    bike, stations, incidents
    stations/  6    station, doors, price by charge returned
    swap/      7    scan → return → collect → receipt (follows cabinet events), past swaps
    trips/     8    the week, each ride with its route and speed
    hazards/   9    report a road hazard
    alerts/    10
    profile/        account, support, sign out
  ble/omni/                    Bluetooth link to the Omni display (protocol v1.4.8)
test/
  ble/omni_frame_test.dart     protocol checks against the PDF's own worked examples
  auth_flow_test.dart          sign-in flow, formatting, first screen
  dashboard_test.dart          My bike and bike information
  telematics_test.dart         security, trips, service, phone sign-in, small phones with large text
```

Each feature is `data/` (API + models) → `application/` (Riverpod providers) → `presentation/` (screens).

## Rules the code keeps (from the BRD)

- **Riders control only their own bike, and the server decides.** (Relaxes BIKE-02, owner's decision,
  Dec 2026.) A lock is sent only after a fresh 0 km/h reading; a lock by DandoEv or a stolen report
  can't be undone from the app. All of it goes through the server: the Bluetooth module stays read-only.
- **The bike has the last word.** Lock, alarm and mode show as changed only once the bike confirms.
- **No battery tracking for riders.** Serials and custody never reach the app (BAT-01, BAT-07).
  Riders do see the health of the battery in their own bike, with the date it was measured.
- **Fresh or say so.** Every reading shows its age; unknown values show as "—" or "Unavailable", never 0.
- **Confirmed means confirmed.** A swap only moves on when the server reports cabinet evidence;
  each swap start carries one Idempotency-Key so a retry never creates a second swap (SWAP-04).
- **Price by charge returned.** Under 20% is ₦2,000; other bands come from the backend.

## Bluetooth: read before enabling

The Omni display authenticates with an 8-character device key, and that key also allows
lock and unlock over Bluetooth. A rider build must never contain or receive it. The
`OmniClient` is ready and tested but not used by any screen yet. Turn it on only once the
supplier provides a read-only key, or the backend issues short-lived per-command authorisations.

## Backend contract

`lib/core/network/mock_backend.dart` lists every endpoint with its request and response shape.
Build the real `/api/rider/*` routes to match it, then run with `USE_MOCK=false`.

## Tests

```bash
flutter test
flutter analyze
```
