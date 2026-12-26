import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/core/widgets/app_button.dart';
import 'package:dandoev_rider/features/wallet/data/wallet_api.dart';
import 'package:dandoev_rider/features/wallet/presentation/wallet_screen.dart';
import 'package:dandoev_rider/features/wallet/presentation/withdraw_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
  @override
  Future<void> save(String token) async {}
  @override
  Future<void> clear() async {}
}

ProviderContainer _container() {
  SharedPreferences.setMockInitialValues({});
  return ProviderContainer(overrides: [
    sessionStoreProvider.overrideWithValue(_Session()),
    apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
  ]);
}

/// The balance can change between reads, as when the daily run misses a payment.
class _ChangingWallet extends WalletApi {
  _ChangingWallet(super.api);
  num balance = 0;
  @override
  Future<WalletSummary> summary() async =>
      WalletSummary(balance: balance, bonus: 0, withdrawable: 0, heldForPlan: true, note: 'Your plan is in default.');
}

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 8; i++) {
    await t.pump(const Duration(milliseconds: 300));
  }
}

Widget _app(ProviderContainer c, Widget home) =>
    UncontrolledProviderScope(container: c, child: MaterialApp(theme: AppTheme.light(), home: home));

void main() {
  test('wallet API reads the same shapes as the DandoEv app', () async {
    final c = _container();
    addTearDown(c.dispose);
    final api = c.read(walletApiProvider);

    final w = await api.summary();
    expect(w.balance, 12500);
    expect(w.heldForPlan, isFalse);

    final txs = await api.transactions();
    expect(txs.first.kind, 'topup');
    expect(txs.any((t) => t.amount < 0), isTrue);

    expect((await api.fundingAccount())?.accountNumber, '7012345678');
    expect(await api.transferCharges(), isNotEmpty);

    final checkout = await api.startCardTopUp(5000);
    expect(checkout.total, greaterThan(5000)); // the card charge is added on top
    expect(await api.checkTopUp(checkout.reference), 'success');

    final info = await api.withdrawInfo();
    expect(info.savedBank?.accountLast4, '4821');
    expect(info.blocked, isNull);
    expect(await api.withdraw(2000), contains('on its way'));
    expect((await api.summary()).balance, 10500);

    expect(await api.banks(), isNotEmpty);
    expect(await api.accountName('058', '0123456789'), 'CHINEDU OKAFOR');
  });

  testWidgets('wallet screen shows the balance and the activity', (t) async {
    final c = _container();
    addTearDown(c.dispose);
    await t.pumpWidget(_app(c, const WalletScreen()));
    await _settle(t);
    expect(find.textContaining('12,500'), findsWidgets);
    expect(find.text('Add money'), findsOneWidget);
    expect(find.text('Withdraw'), findsOneWidget);
    expect(find.text('₦6,000'), findsOneWidget); // savings
    expect(find.textContaining('6 of 360 days saved · 7 missed'), findsOneWidget);
    await t.scrollUntilVisible(find.text('Repayment'), 200, scrollable: find.byType(Scrollable).first);
    expect(find.text('Repayment'), findsOneWidget);
  });

  testWidgets('opening the wallet reads the balance again and says a minus is owed', (t) async {
    SharedPreferences.setMockInitialValues({});
    late _ChangingWallet wallet;
    final c = ProviderContainer(overrides: [
      sessionStoreProvider.overrideWithValue(_Session()),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
      walletApiProvider.overrideWith((ref) => wallet = _ChangingWallet(ref.watch(apiClientProvider))),
    ]);
    addTearDown(c.dispose);
    // The Bike tab stays open under the wallet and holds on to the balance it read.
    c.listen(walletSummaryProvider, (_, _) {});
    expect((await c.read(walletSummaryProvider.future)).balance, 0);
    wallet.balance = -17574.41;

    await t.pumpWidget(_app(c, const WalletScreen()));
    await _settle(t);
    expect(find.text('−₦17,574'), findsOneWidget);
    expect(find.textContaining('This is what you owe'), findsOneWidget);
  });

  testWidgets('withdraw to the saved account after confirming', (t) async {
    final c = _container();
    addTearDown(c.dispose);
    await t.pumpWidget(_app(c, const WithdrawScreen()));
    await _settle(t);
    expect(find.textContaining('GTBank ••••4821'), findsOneWidget);

    await t.enterText(find.byType(TextField).first, '3000');
    await t.pump();
    final button = find.widgetWithText(AppButton, 'Withdraw');
    await t.ensureVisible(button);
    await t.tap(button);
    await _settle(t);
    expect(find.text('Send ₦3,000?'), findsOneWidget);
    await t.tap(find.text('Send'));
    await _settle(t);
    expect(find.text('Withdrawal sent'), findsOneWidget);
  });
}
