/// Build-time settings, passed with --dart-define (see README):
///
///   flutter run --dart-define=API_BASE_URL=https://api.dandoev.com --dart-define=USE_MOCK=false
abstract final class Env {
  /// The DandoEv backend. Rider endpoints live under /api/rider.
  static const apiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'https://api.dandoev.com');

  /// Serve sample data instead of calling the backend (demos, UI work, tests).
  /// The real /api/rider endpoints are live, so this is off unless asked for.
  static const useMock = bool.fromEnvironment('USE_MOCK', defaultValue: false);

  /// Shown in support and crash reports.
  static const appName = 'DandoEv Riders';

  /// Fallback support line, used only until the admin's number has loaded once.
  /// Normally set in Admin → Loan Settings → Support contact (see core/support).
  static const supportPhone = String.fromEnvironment('SUPPORT_PHONE');
}
